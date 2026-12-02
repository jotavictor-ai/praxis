/**
 * Mission Control, fase 1: rotas de `/api/business` no servidor de verdade (cópia isolada, banco
 * novo, agenda desligada) com duas contas, e as regras do serviço com a data injetada.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { createTestDb } from './test-support/helpers.mjs';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { createBusinessService } from './services/business/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PASS_A = `a-${Math.random().toString(36).slice(2)}-senha`;
const PASS_B = `b-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;
const TZ = 'America/Fortaleza';

let sandbox; let apiDir; let server; let base; let log = '';

function localToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

async function call(method, url, { cookie, key, actor, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(actor !== undefined ? { 'x-praxis-actor': actor } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* corpo não é JSON */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
const login = (password, username) => call('POST', '/api/auth/login', { body: username ? { username, password } : { password } });

test.before(async () => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-negocios-'));
  apiDir = path.join(sandbox, 'api');
  fs.cpSync(here, apiDir, {
    recursive: true,
    filter: (src) => {
      const name = path.basename(src);
      return name !== 'node_modules' && name !== '.env' && name !== 'uploads' && name !== 'data' && !/\.db(-shm|-wal)?$/.test(name);
    },
  });
  fs.symlinkSync(fs.realpathSync(path.join(here, 'node_modules')), path.join(apiDir, 'node_modules'));
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      PRAXIS_WEB_AUTH: '1',
      PRAXIS_APP_PASSWORD: PASS_A,
      FORJA_APP_PASSWORD: PASS_A,
      PRAXIS_COOKIE_SECURE: '0',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
      FORJA_API_KEY: API_KEY,
      FORJA_TIME_ZONE: TZ,
      OPENAI_API_KEY: 'teste-sem-chave',
      PRAXIS_CAPTURE_WEBHOOK_SECRET: `gancho-${Math.random().toString(36).slice(2)}`,
      PRAXIS_API_VERSION: 'teste-negocios',
      FORJA_TRANSCRIBE_PYTHON: '/bin/false',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    },
  });
  server.stdout.on('data', (chunk) => { log += chunk; });
  server.stderr.on('data', (chunk) => { log += chunk; });
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* ainda subindo */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`API não subiu:\n${log.slice(-1500)}`);
});

test.after(() => {
  server?.kill('SIGTERM');
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
});

test('negócios pela API: autor, cadastro, estágio, revisão, dinheiro, visão geral e duas contas', async (t) => {
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'bia.teste', 'Bia'], {
    cwd: apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: PASS_B }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  const A = (await login(PASS_A)).cookie;
  const B = (await login(PASS_B, 'bia.teste')).cookie;
  assert.ok(A && B);
  const agent = (actor = 'ana') => ({ key: API_KEY, actor });
  const today = localToday();

  await t.test('anônimo recebe 401 em leitura e gravação', async () => {
    assert.equal((await call('GET', '/api/business/overview')).status, 401);
    assert.equal((await call('POST', '/api/business/clients', { body: { name: 'X', kind: 'empresa' } })).status, 401);
  });

  await t.test('chave de agente: gravação sem autor ou com autor inválido é 400 ACTOR_REQUIRED; leitura não exige', async () => {
    const body = { name: 'Sem Autor', kind: 'empresa' };
    for (const actor of [undefined, '', 'hacker', 'joao', 'ana,argos']) {
      const res = await call('POST', '/api/business/clients', { key: API_KEY, actor, body });
      assert.equal(res.status, 400, `autor ${actor}`);
      assert.equal(res.json.error, 'ACTOR_REQUIRED');
      assert.equal(typeof res.json.message, 'string');
    }
    assert.equal((await call('PATCH', '/api/business/clients/qualquer', { key: API_KEY, body: { name: 'x', expected_revision: 0 } })).json.error, 'ACTOR_REQUIRED');
    assert.equal((await call('POST', '/api/business/deals/qualquer/stage', { key: API_KEY, actor: 'ninguem', body: { stage: 'piloto', expected_revision: 0 } })).json.error, 'ACTOR_REQUIRED');
    assert.equal((await call('POST', '/api/business/events', { key: API_KEY, body: {} })).json.error, 'ACTOR_REQUIRED');
    const read = await call('GET', '/api/business/clients', { key: API_KEY });
    assert.equal(read.status, 200);
    assert.deepEqual(read.json, [], 'nada foi gravado pelas tentativas sem autor');
  });

  await t.test('outras rotas não mudam: tarefa pela chave sem autor continua gravando', async () => {
    const res = await call('POST', '/api/tasks', { key: API_KEY, body: { title: 'Tarefa de agente sem autor' } });
    assert.ok(res.status < 300, res.text.slice(0, 200));
  });

  let rede; let site; let jota;
  await t.test('criar cliente: slug gerado do nome, evento criado com o autor; repetido é SLUG_TAKEN', async () => {
    const res = await call('POST', '/api/business/clients', { ...agent('Ana'), body: { name: 'Rede Exemplo Saúde', kind: 'empresa', contact_name: 'Fulano', notes: '' } });
    assert.equal(res.status, 201, res.text);
    rede = res.json;
    assert.equal(rede.slug, 'rede-exemplo-saude');
    assert.equal(rede.status, 'prospect');
    assert.equal(rede.revision, 0);
    assert.equal(rede.notes, null, 'texto vazio vira null');
    const again = await call('POST', '/api/business/clients', { ...agent(), body: { name: 'Rede Exemplo Saúde', kind: 'empresa' } });
    assert.equal(again.status, 409);
    assert.equal(again.json.error, 'SLUG_TAKEN');
    const badSlug = await call('POST', '/api/business/clients', { ...agent(), body: { slug: 'Com Espaco', name: 'X', kind: 'empresa' } });
    assert.equal(badSlug.status, 400);
    assert.equal(badSlug.json.error, 'invalid_slug');
    assert.equal((await call('POST', '/api/business/clients', { ...agent(), body: { name: 'X', kind: 'governo' } })).json.error, 'invalid_kind');
    assert.equal((await call('POST', '/api/business/clients', { ...agent(), body: { name: '  ', kind: 'empresa' } })).json.error, 'name_required');
    assert.equal((await call('POST', '/api/business/clients', { ...agent(), body: { name: 'X', kind: 'empresa', dono: 'bob' } })).json.error, 'unknown_field');
    const detail = await call('GET', `/api/business/clients/${rede.slug}`, { cookie: A });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.client.id, rede.id);
    assert.deepEqual(detail.json.events.map((e) => [e.kind, e.actor, e.entity_id]), [['criado', 'ana', rede.id]]);
    assert.equal((await call('GET', `/api/business/clients/${rede.id}`, { cookie: A })).json.client.slug, rede.slug, 'id ou slug');
    assert.equal((await call('GET', '/api/business/clients/nao-existe', { cookie: A })).status, 404);
  });

  await t.test('sessão grava como joao mesmo mandando outro autor', async () => {
    const res = await call('POST', '/api/business/clients', { cookie: A, actor: 'midas', body: { slug: 'cliente-sessao', name: 'Cliente da Sessão', kind: 'pessoa', status: 'ativo' } });
    assert.equal(res.status, 201, res.text);
    const events = (await call('GET', '/api/business/events?entity_type=client&entity_id=cliente-sessao', { cookie: A })).json;
    assert.deepEqual(events.map((e) => [e.kind, e.actor]), [['criado', 'joao']]);
  });

  await t.test('criar negócio: cliente por slug, frente validada, produto próprio sem cliente', async () => {
    const res = await call('POST', '/api/business/deals', {
      ...agent(), body: { client_id: rede.slug, title: 'Site institucional', type: 'projeto', category: 'site', frente_slug: 'praxis', next_step: 'Mandar proposta', est_value_cents: 450000 },
    });
    assert.equal(res.status, 201, res.text);
    site = res.json;
    assert.equal(site.slug, 'site-institucional');
    assert.equal(site.client_id, rede.id);
    assert.equal(site.stage, 'potencial');
    assert.equal(site.money_confirmed, 0);
    assert.equal(site.money_source, 'ana');
    assert.equal(site.setup_total_cents, null);
    const detail = (await call('GET', `/api/business/deals/${site.slug}`, { key: API_KEY })).json;
    assert.deepEqual(detail.client, { id: rede.id, slug: rede.slug, name: rede.name, status: 'prospect' });
    assert.equal(detail.frente.slug, 'praxis');
    assert.deepEqual(Object.keys(detail.frente).sort(), ['column', 'name', 'next_step', 'slug']);
    assert.deepEqual(detail.events.map((e) => e.kind), ['criado']);

    const own = await call('POST', '/api/business/deals', { cookie: A, body: { slug: 'jota-produto', title: 'Produto Jota', type: 'produto_proprio', category: 'software', stage: 'operacao', frente_slug: 'praxis' } });
    assert.equal(own.status, 201, own.text);
    jota = own.json;
    assert.equal(jota.client_id, null);
    assert.equal(jota.started_on, today, 'criado já em operação marca o início');

    const ownWithClient = await call('POST', '/api/business/deals', { ...agent(), body: { title: 'Outro', type: 'produto_proprio', category: 'software', client_id: rede.id } });
    assert.equal(ownWithClient.status, 400);
    assert.equal(ownWithClient.json.error, 'client_must_be_null');
    const noClient = await call('POST', '/api/business/deals', { ...agent(), body: { title: 'Sem cliente', type: 'projeto', category: 'site' } });
    assert.equal(noClient.status, 400);
    assert.equal(noClient.json.error, 'client_not_found');
    const ghostClient = await call('POST', '/api/business/deals', { ...agent(), body: { title: 'Fantasma', type: 'projeto', category: 'site', client_id: 'nao-existe' } });
    assert.equal(ghostClient.json.error, 'client_not_found');
    const frente = await call('POST', '/api/business/deals', { ...agent(), body: { title: 'Frente errada', type: 'produto_proprio', category: 'software', frente_slug: 'nao-existe' } });
    assert.equal(frente.status, 400);
    assert.equal(frente.json.error, 'frente_not_found');
    assert.equal(typeof frente.json.message, 'string');
    const dup = await call('POST', '/api/business/deals', { ...agent(), body: { title: 'Site institucional', type: 'produto_proprio', category: 'site' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error, 'SLUG_TAKEN');
  });

  await t.test('centavos e horas: fração, texto e negativo recusados; nada gravado', async () => {
    for (const [field, value, code] of [['est_value_cents', 10.5, 'invalid_cents'], ['monthly_cents', '100', 'invalid_cents'], ['setup_total_cents', -1, 'invalid_cents'],
      ['contract_months', 1.5, 'invalid_cents'], ['hours_setup', -2, 'invalid_hours'], ['hours_support_month', '3', 'invalid_hours'], ['next_step_due', '2026-02-30', 'invalid_date']]) {
      const res = await call('POST', '/api/business/deals', { ...agent(), body: { slug: `invalido-${field}`, title: 'Inválido', type: 'produto_proprio', category: 'outro', [field]: value } });
      assert.equal(res.status, 400, `${field}=${value}`);
      assert.equal(res.json.error, code, `${field}=${value}`);
      assert.equal((await call('GET', `/api/business/deals/invalido-${field}`, { cookie: A })).status, 404);
    }
    const ok = await call('PATCH', `/api/business/deals/${jota.slug}`, { cookie: A, body: { hours_setup: 12.5, contract_months: 0, expected_revision: 0 } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.hours_setup, 12.5);
    assert.equal(ok.json.contract_months, 0, 'zero é zero, não null');
    jota = ok.json;
  });

  await t.test('troca de estágio: evento estagio com from/to e nota; revisão soma 1; conflito é 409 sem gravar', async () => {
    const res = await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent('seneca'), body: { stage: 'piloto', note: 'Cliente topou o piloto', expected_revision: 0 } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.deal.stage, 'piloto');
    assert.equal(res.json.deal.revision, 1);
    assert.equal(res.json.deal.started_on, today);
    assert.equal(res.json.event.kind, 'estagio');
    assert.equal(res.json.event.summary, 'Cliente topou o piloto');
    assert.equal(res.json.event.actor, 'seneca');
    assert.deepEqual(JSON.parse(res.json.event.payload_json), { from: 'potencial', to: 'piloto' });
    site = res.json.deal;
    const stale = await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent(), body: { stage: 'operacao', expected_revision: 0 } });
    assert.equal(stale.status, 409);
    assert.deepEqual({ error: stale.json.error, current_revision: stale.json.current_revision }, { error: 'REVISION_CHANGED', current_revision: 1 });
    const stalePatch = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent(), body: { next_step: 'x', expected_revision: 0 } });
    assert.equal(stalePatch.status, 409);
    assert.equal(stalePatch.json.current_revision, 1);
    assert.equal((await call('GET', `/api/business/deals/${site.slug}`, { cookie: A })).json.deal.next_step, 'Mandar proposta', 'conflito não gravou');
    assert.equal((await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent(), body: { stage: 'fechado', expected_revision: 1 } })).json.error, 'invalid_stage');
    assert.equal((await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent(), body: { stage: 'operacao' } })).json.error, 'expected_revision_required');
    const events = (await call('GET', `/api/business/events?entity_type=deal&entity_id=${site.id}`, { cookie: A })).json;
    assert.deepEqual(events.map((e) => e.kind), ['estagio', 'criado']);
  });

  await t.test('perdido exige motivo; sair do arquivo limpa fechamento e motivo; início fica', async () => {
    const noReason = await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent(), body: { stage: 'perdido', lost_reason: '  ', expected_revision: 1 } });
    assert.equal(noReason.status, 400);
    assert.equal(noReason.json.error, 'lost_reason_required');
    const lost = await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent(), body: { stage: 'perdido', lost_reason: 'Sem verba', expected_revision: 1 } });
    assert.equal(lost.status, 200, lost.text);
    assert.equal(lost.json.deal.closed_on, today);
    assert.equal(lost.json.deal.lost_reason, 'Sem verba');
    const back = await call('POST', `/api/business/deals/${site.slug}/stage`, { ...agent(), body: { stage: 'negociacao', expected_revision: 2 } });
    assert.equal(back.status, 200, back.text);
    assert.equal(back.json.deal.closed_on, null);
    assert.equal(back.json.deal.lost_reason, null);
    assert.equal(back.json.deal.started_on, today);
    assert.equal(back.json.deal.revision, 3);
    site = back.json.deal;
  });

  await t.test('PATCH: estágio não muda por PATCH; revisão obrigatória; null explícito limpa, ausente mantém', async () => {
    const withStage = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent(), body: { stage: 'operacao', expected_revision: 3 } });
    assert.equal(withStage.status, 400);
    assert.equal(withStage.json.error, 'stage_not_patchable');
    assert.equal((await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent(), body: { next_step: 'y' } })).json.error, 'expected_revision_required');
    assert.equal((await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent(), body: { slug: 'outro', expected_revision: 3 } })).json.error, 'slug_immutable');
    const cleared = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent(), body: { next_step: null, next_step_due: '2000-01-01', expected_revision: 3 } });
    assert.equal(cleared.status, 200, cleared.text);
    assert.equal(cleared.json.next_step, null);
    assert.equal(cleared.json.next_step_due, '2000-01-01');
    assert.equal(cleared.json.frente_slug, 'praxis', 'ausente mantém');
    assert.equal(cleared.json.est_value_cents, 450000);
    assert.equal(cleared.json.revision, 4);
    site = cleared.json;
    const clientPatch = await call('PATCH', `/api/business/clients/${rede.slug}`, { ...agent(), body: { status: 'ativo', contact_name: null, expected_revision: 0 } });
    assert.equal(clientPatch.status, 200, clientPatch.text);
    assert.equal(clientPatch.json.status, 'ativo');
    assert.equal(clientPatch.json.contact_name, null);
    assert.equal(clientPatch.json.revision, 1);
    assert.equal((await call('PATCH', `/api/business/clients/${rede.slug}`, { ...agent(), body: { name: 'x', expected_revision: 0 } })).json.error, 'REVISION_CHANGED');
    assert.equal((await call('PATCH', '/api/business/clients/nao-existe', { ...agent(), body: { name: 'x', expected_revision: 0 } })).status, 404);
  });

  await t.test('dinheiro: agente desconfirma e vira fonte; valor confirmado diferente é MONEY_CONFIRMED; só a sessão confirma', async () => {
    const agentChange = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent('midas'), body: { est_value_cents: 500000, setup_total_cents: null, expected_revision: 4 } });
    assert.equal(agentChange.status, 200, agentChange.text);
    assert.equal(agentChange.json.money_source, 'midas');
    assert.equal(agentChange.json.money_confirmed, 0);
    let events = (await call('GET', `/api/business/events?entity_type=deal&entity_id=${site.slug}&limit=1`, { cookie: A })).json;
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'dinheiro');
    assert.equal(events[0].actor, 'midas');
    assert.deepEqual(JSON.parse(events[0].payload_json), { fields: ['est_value_cents'] }, 'só o campo que mudou, sem valores');
    assert.equal(events[0].payload_json.includes('500000'), false);
    assert.equal(events[0].summary.includes('500000'), false);

    const agentConfirm = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent(), body: { money_confirmed: 1, expected_revision: 5 } });
    assert.equal(agentConfirm.status, 403);
    assert.equal(agentConfirm.json.error, 'money_confirm_forbidden');
    const confirm = await call('PATCH', `/api/business/deals/${site.slug}`, { cookie: A, body: { money_confirmed: 1, expected_revision: 5 } });
    assert.equal(confirm.status, 200, confirm.text);
    assert.equal(confirm.json.money_confirmed, 1);

    const blocked = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent('midas'), body: { est_value_cents: 999, next_step: 'não grava', expected_revision: 6 } });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.error, 'MONEY_CONFIRMED');
    const still = (await call('GET', `/api/business/deals/${site.slug}`, { cookie: A })).json.deal;
    assert.deepEqual([still.est_value_cents, still.next_step, still.revision, still.money_confirmed], [500000, null, 6, 1]);

    const same = await call('PATCH', `/api/business/deals/${site.slug}`, { ...agent('midas'), body: { est_value_cents: 500000, next_step: 'Ligar', expected_revision: 6 } });
    assert.equal(same.status, 200, same.text);
    assert.equal(same.json.money_confirmed, 1, 'valor igual ao confirmado não desconfirma');
    assert.equal(same.json.money_source, 'midas');
    events = (await call('GET', `/api/business/events?entity_type=deal&entity_id=${site.slug}`, { cookie: A })).json;
    assert.equal(events.filter((e) => e.kind === 'dinheiro').length, 2, 'mudança do agente e confirmação do João; o valor igual não gera evento');
    site = same.json;
  });

  await t.test('eventos manuais: nota entra; tipo automático e entidade inexistente são recusados', async () => {
    const note = await call('POST', '/api/business/events', { ...agent('athena'), body: { entity_type: 'deal', entity_id: site.slug, kind: 'entrega', summary: 'Entregou a primeira versão', date: '2026-11-30' } });
    assert.equal(note.status, 201, note.text);
    assert.equal(note.json.entity_id, site.id);
    assert.equal(note.json.actor, 'athena');
    assert.equal(note.json.date, '2026-11-30');
    assert.equal((await call('POST', '/api/business/events', { ...agent(), body: { entity_type: 'deal', entity_id: site.id, kind: 'estagio', summary: 'x' } })).json.error, 'invalid_event_kind');
    assert.equal((await call('POST', '/api/business/events', { ...agent(), body: { entity_type: 'deal', entity_id: 'nao-existe', kind: 'nota', summary: 'x' } })).json.error, 'entity_not_found');
    assert.equal((await call('POST', '/api/business/events', { ...agent(), body: { entity_type: 'deal', entity_id: site.id, kind: 'nota', summary: '' } })).json.error, 'summary_required');
    assert.equal((await call('GET', '/api/business/events?limit=0', { cookie: A })).json.error, 'invalid_limit');
    assert.equal((await call('PATCH', `/api/business/events/${note.json.id}`, { ...agent(), body: { summary: 'x' } })).status, 404, 'evento não se edita');
    assert.equal((await call('DELETE', `/api/business/events/${note.json.id}`, { ...agent() })).status, 404, 'evento não se apaga');
  });

  await t.test('visão geral: portfólio por cliente, próprios à parte, oportunidades por estágio e follow-up vencido', async () => {
    const future = await call('POST', '/api/business/deals', { ...agent(), body: { client_id: rede.id, slug: 'agente-futuro', title: 'Agente', type: 'servico_recorrente', category: 'agente_ia', next_step_due: '2999-01-01' } });
    assert.equal(future.status, 201, future.text);
    const piloto = await call('POST', '/api/business/deals', { ...agent(), body: { client_id: 'cliente-sessao', slug: 'rise-piloto', title: 'Rise', type: 'servico_recorrente', category: 'agente_ia', stage: 'piloto', next_step_due: '2000-01-01', monthly_cents: 150000 } });
    assert.equal(piloto.status, 201, piloto.text);
    const res = await call('GET', '/api/business/overview', { key: API_KEY });
    assert.equal(res.status, 200);
    const o = res.json;
    assert.ok(!Number.isNaN(Date.parse(o.generated_at)));
    assert.deepEqual(o.money, { available: false });
    assert.deepEqual(o.infra, { available: false });
    assert.deepEqual(o.portfolio.clients.map((g) => [g.client.slug, g.deals.map((d) => d.slug)]), [['cliente-sessao', ['rise-piloto']]]);
    assert.deepEqual(Object.keys(o.portfolio.clients[0].client).sort(), ['id', 'name', 'slug', 'status']);
    assert.deepEqual(o.portfolio.own.map((d) => d.slug), ['jota-produto']);
    assert.deepEqual(o.portfolio.own[0].frente, { slug: 'praxis', name: o.portfolio.own[0].frente.name, column: o.portfolio.own[0].frente.column, next_step: o.portfolio.own[0].frente.next_step });
    assert.deepEqual(o.opportunities.potencial.map((d) => d.slug), ['agente-futuro']);
    assert.deepEqual(o.opportunities.prospeccao, []);
    assert.deepEqual(o.opportunities.negociacao.map((d) => d.slug), ['site-institucional']);
    const card = o.opportunities.negociacao[0];
    assert.deepEqual(Object.keys(card).sort(), ['category', 'client', 'est_value_cents', 'followup_overdue', 'frente', 'id', 'money_confirmed', 'monthly_cents',
      'next_step', 'next_step_due', 'setup_total_cents', 'slug', 'stage', 'title', 'type', 'updated_date'].sort());
    assert.equal(card.followup_overdue, true, 'comercial com prazo vencido');
    assert.deepEqual(card.client, { id: rede.id, slug: rede.slug, name: rede.name });
    assert.equal(o.opportunities.potencial[0].followup_overdue, false, 'prazo no futuro');
    assert.equal(o.portfolio.clients[0].deals[0].followup_overdue, false, 'fora do comercial não tem follow-up vencido');
    assert.equal(o.portfolio.clients[0].deals[0].monthly_cents, 150000);
    assert.deepEqual(o.counts, { clients_active: 2, deals_portfolio: 2, deals_opportunities: 2, followups_overdue: 1, archived: 0 });
  });

  await t.test('falha no meio da transação: sem registro e sem evento (gatilho do SQLite criado pelo teste)', async () => {
    const raw = new Database(path.join(apiDir, 'praxis.db'));
    t.after(() => { if (raw.open) raw.close(); });
    raw.exec("CREATE TRIGGER teste_falha_evento BEFORE INSERT ON biz_events BEGIN SELECT RAISE(ABORT, 'falha de teste no evento'); END;");
    const before = raw.prepare('SELECT COUNT(*) FROM biz_events').pluck().get();
    try {
      const create = await call('POST', '/api/business/clients', { ...agent(), body: { slug: 'cai-no-meio', name: 'Cai no meio', kind: 'empresa' } });
      assert.equal(create.status, 500);
      assert.equal(create.text.includes('falha de teste'), false, 'mensagem interna não vaza');
      assert.equal(raw.prepare("SELECT COUNT(*) FROM biz_clients WHERE slug = 'cai-no-meio'").pluck().get(), 0);
      const deal = await call('POST', '/api/business/deals', { ...agent(), body: { slug: 'cai-no-meio', title: 'Cai', type: 'produto_proprio', category: 'outro' } });
      assert.equal(deal.status, 500);
      assert.equal(raw.prepare("SELECT COUNT(*) FROM biz_deals WHERE slug = 'cai-no-meio'").pluck().get(), 0);
      const stage = await call('POST', `/api/business/deals/${jota.slug}/stage`, { ...agent(), body: { stage: 'pausado', expected_revision: jota.revision } });
      assert.equal(stage.status, 500);
      const row = raw.prepare('SELECT stage, revision FROM biz_deals WHERE id = ?').get(jota.id);
      assert.deepEqual(row, { stage: 'operacao', revision: jota.revision });
      assert.equal(raw.prepare('SELECT COUNT(*) FROM biz_events').pluck().get(), before);
    } finally {
      raw.exec('DROP TRIGGER teste_falha_evento');
      raw.close();
    }
    const retry = await call('POST', '/api/business/clients', { ...agent(), body: { slug: 'cai-no-meio', name: 'Cai no meio', kind: 'empresa' } });
    assert.equal(retry.status, 201, 'o slug não ficou preso');
  });

  await t.test('segunda conta enxerga tudo vazio e não alcança a primeira', async () => {
    assert.deepEqual((await call('GET', '/api/business/clients', { cookie: B })).json, []);
    assert.deepEqual((await call('GET', '/api/business/deals', { cookie: B })).json, []);
    assert.deepEqual((await call('GET', '/api/business/events', { cookie: B })).json, []);
    const o = (await call('GET', '/api/business/overview', { cookie: B })).json;
    assert.deepEqual([o.portfolio, o.opportunities, o.counts], [
      { clients: [], own: [] }, { potencial: [], prospeccao: [], negociacao: [] },
      { clients_active: 0, deals_portfolio: 0, deals_opportunities: 0, followups_overdue: 0, archived: 0 },
    ]);
    assert.equal((await call('GET', `/api/business/deals/${site.id}`, { cookie: B })).status, 404);
    assert.equal((await call('PATCH', `/api/business/deals/${site.id}`, { cookie: B, body: { title: 'invadido', expected_revision: site.revision } })).status, 404);
    assert.equal((await call('POST', `/api/business/deals/${site.id}/stage`, { cookie: B, body: { stage: 'perdido', lost_reason: 'x', expected_revision: site.revision } })).status, 404);
    const mine = await call('POST', '/api/business/clients', { cookie: B, body: { name: 'Rede Exemplo Saúde', kind: 'empresa' } });
    assert.equal(mine.status, 201, 'o mesmo slug em outra conta é livre');
    assert.equal((await call('POST', '/api/business/deals', { cookie: B, body: { title: 'Sem frente', type: 'produto_proprio', category: 'outro', frente_slug: 'praxis' } })).json.error, 'frente_not_found', 'frentes também são de cada conta');
    assert.equal((await call('GET', `/api/business/deals/${site.id}`, { cookie: A })).json.deal.title, site.title);
  });
});

test('serviço: follow-up vencido e datas de estágio seguem a data injetada', async (t) => {
  const scope = new AsyncLocalStorage();
  const db = createTestDb({ withProjects: true });
  initBusinessSchema(db);
  t.after(() => db.close());
  const storage = createStorage({ driver: createSqliteDriver({ open: () => db }), currentOwner: () => scope.getStore() });
  const business = createBusinessService({ storage, today: () => '2026-12-10', now: () => new Date('2026-12-10T15:00:00.000Z') });
  await scope.run('dono', async () => {
    const actor = 'ana';
    const ontem = await business.createDeal({ slug: 'ontem', title: 'Ontem', type: 'produto_proprio', category: 'outro', stage: 'prospeccao', next_step_due: '2026-12-09' }, actor);
    await business.createDeal({ slug: 'hoje', title: 'Hoje', type: 'produto_proprio', category: 'outro', stage: 'negociacao', next_step_due: '2026-12-10' }, actor);
    await business.createDeal({ slug: 'pausado', title: 'Pausado', type: 'produto_proprio', category: 'outro', stage: 'pausado', next_step_due: '2026-01-01' }, actor);
    await business.createDeal({ slug: 'sem-prazo', title: 'Sem prazo', type: 'produto_proprio', category: 'outro', stage: 'potencial' }, actor);
    const o = await business.overview();
    const flags = Object.fromEntries(o.portfolio.own.map((d) => [d.slug, d.followup_overdue]));
    assert.deepEqual(flags, { ontem: true, hoje: false, pausado: false, 'sem-prazo': false });
    assert.equal(o.counts.followups_overdue, 1);
    assert.equal(o.generated_at, '2026-12-10T15:00:00.000Z');
    const closed = await business.changeStage('ontem', { stage: 'encerrado', expected_revision: ontem.revision }, actor);
    assert.equal(closed.deal.closed_on, '2026-12-10');
    assert.equal(closed.event.date, '2026-12-10');
    const lost = await business.changeStage('ontem', { stage: 'perdido', lost_reason: 'Desistiu', expected_revision: closed.deal.revision }, actor);
    assert.equal(lost.deal.closed_on, '2026-12-10', 'entre estágios de arquivo o fechamento fica');
    assert.equal((await business.overview()).counts.archived, 1);
  });
});
