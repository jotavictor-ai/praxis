/**
 * Mission Control, fase 4A: rotas de `/api/infra` no servidor de verdade (cópia isolada, banco novo,
 * agenda desligada) com duas contas: envio do Argos (tudo ou nada, idempotente, concorrência, limites,
 * falha no meio da transação) e as leituras da infra.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import Database from 'better-sqlite3';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { createTestDb } from './test-support/helpers.mjs';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { createBusinessService } from './services/business/index.js';
import { createInfraService } from './services/infra/index.js';
import { acceptTermsOver } from './test-support/terms.mjs';

const PASS_A = `a-${Math.random().toString(36).slice(2)}-senha`;
const PASS_B = `b-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;

let api; let apiDir; let base;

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
const argos = { key: API_KEY, actor: 'argos' };
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const ingest = (body, who = argos) => call('POST', '/api/infra/ingest/argos', { ...who, body });

/** Linhas das três tabelas da infra no banco do dono A (leitura direta, só para conferir). */
function tables() {
  const raw = new Database(path.join(apiDir, 'praxis.db'), { readonly: true });
  try {
    return {
      monitors: raw.prepare('SELECT * FROM ops_monitors ORDER BY key').all(),
      links: raw.prepare('SELECT * FROM ops_monitor_links ORDER BY id').all(),
      readings: raw.prepare('SELECT * FROM ops_readings ORDER BY id').all(),
    };
  } finally { raw.close(); }
}

test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: PASS_A, prefix: 'praxis-infra-' });
  ({ apiDir, base } = api);
});
test.after(() => api?.stop());

test('infra pela API: envio do Argos, autor, tudo ou nada, limites, concorrência e duas contas', async (t) => {
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'bia.teste', 'Bia'], {
    cwd: apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: PASS_B }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  const A = (await login(PASS_A)).cookie;
  const B = (await login(PASS_B, 'bia.teste')).cookie;
  // Conta criada pelo CLI nasce sem o aceite dos termos (FROZEN 12.10): aceita pela rota real.
  await acceptTermsOver(base, B);
  assert.ok(A && B);

  // Cliente e negócio para os vínculos.
  const client = await call('POST', '/api/business/clients', { cookie: A, body: { slug: 'rede-vidal', name: 'Rede Vidal', kind: 'empresa', status: 'ativo' } });
  assert.equal(client.status, 201, client.text);
  const deal = await call('POST', '/api/business/deals', { cookie: A, body: { slug: 'rise', client_id: 'rede-vidal', title: 'Agente Rise', type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao' } });
  assert.equal(deal.status, 201, deal.text);
  const site = await call('POST', '/api/business/deals', { cookie: A, body: { slug: 'site-cdl', client_id: 'rede-vidal', title: 'Site CDL', type: 'projeto', category: 'site', stage: 'operacao' } });
  assert.equal(site.status, 201, site.text);

  const t1 = ago(30), t2 = ago(20);
  const batch = () => ({
    generated_at: ago(0),
    monitors: [
      { key: 'servidor:hermes', kind: 'servidor', name: 'VPS Hermes', host_label: 'hostinger', expected_every_minutes: 360 },
      { key: 'agente:rise', kind: 'agente', name: 'Rise', parent_key: 'servidor:hermes', expected_every_minutes: 60, deal_slugs: ['rise'] },
      { key: 'site:cdl-balsas', kind: 'site', name: 'CDL Balsas', expected_every_minutes: 360, active: 1, deal_slugs: ['site-cdl', 'rise'] },
    ],
    readings: [
      { monitor_key: 'servidor:hermes', status: 'ok', summary: 'disco 40%', metrics: { disk: 0.4, load: [0.1, 0.2] }, checked_at: t1 },
      { monitor_key: 'servidor:hermes', status: 'atencao', summary: 'disco 85%', checked_at: t2 },
      { monitor_key: 'agente:rise', status: 'falha', summary: 'gateway fora', checked_at: t2 },
    ],
  });

  await t.test('anônimo recebe 401', async () => {
    assert.equal((await ingest(batch(), {})).status, 401);
  });

  await t.test('autor: sem autor é 400 ACTOR_REQUIRED; agente que não é o Argos é 403; nada gravado', async () => {
    for (const actor of [undefined, '', 'hacker']) {
      const res = await ingest(batch(), { key: API_KEY, actor });
      assert.equal(res.status, 400, `autor ${actor}`);
      assert.equal(res.json.error, 'ACTOR_REQUIRED');
    }
    for (const actor of ['midas', 'ana', 'alfred', 'seneca']) {
      const res = await ingest(batch(), { key: API_KEY, actor });
      assert.equal(res.status, 403, `autor ${actor}`);
      assert.equal(res.json.error, 'actor_forbidden');
      assert.equal(typeof res.json.message, 'string');
    }
    assert.deepEqual(tables(), { monitors: [], links: [], readings: [] });
  });

  let first;
  await t.test('envio feliz: cria monitores, vínculos e leituras; métricas viram JSON; resposta com as contagens', async () => {
    const res = await ingest(batch());
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { monitors: { created: 3, updated: 0, unchanged: 0 }, readings: { created: 3, duplicated: 0, pruned: 0 } });
    first = tables();
    assert.deepEqual(first.monitors.map((m) => [m.key, m.kind, m.parent_key, m.expected_every_minutes, m.active, m.sort_order]), [
      ['agente:rise', 'agente', 'servidor:hermes', 60, 1, null],
      ['servidor:hermes', 'servidor', null, 360, 1, null],
      ['site:cdl-balsas', 'site', null, 360, 1, null],
    ]);
    assert.equal(first.monitors.find((m) => m.key === 'servidor:hermes').host_label, 'hostinger');
    assert.deepEqual(first.links.map((l) => [l.monitor_id, l.deal_id]).sort(), [
      ['agente:rise', deal.json.id], ['site:cdl-balsas', deal.json.id], ['site:cdl-balsas', site.json.id],
    ].sort());
    const hermes = first.readings.filter((r) => r.monitor_id === 'servidor:hermes');
    assert.equal(hermes.length, 2);
    const withMetrics = hermes.find((r) => r.checked_at === t1);
    assert.deepEqual(JSON.parse(withMetrics.metrics_json), { disk: 0.4, load: [0.1, 0.2] });
    assert.equal(withMetrics.source, 'argos');
    assert.ok(!Number.isNaN(Date.parse(withMetrics.received_at)));
    assert.equal(hermes.find((r) => r.checked_at === t2).metrics_json, null);
  });

  await t.test('reenvio igual não cria nem altera nada', async () => {
    const res = await ingest(batch());
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { monitors: { created: 0, updated: 0, unchanged: 3 }, readings: { created: 0, duplicated: 3, pruned: 0 } });
    assert.deepEqual(tables(), first);
  });

  await t.test('checked_at no mesmo instante em outro formato é a mesma leitura', async () => {
    const sameInstant = new Date(t1).toISOString().replace(/\.\d{3}Z$/, (ms) => `${ms.slice(0, 4)}000+00:00`);
    const res = await ingest({ generated_at: ago(0), readings: [{ monitor_key: 'servidor:hermes', status: 'falha', summary: 'outra', checked_at: sameInstant }] });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.readings, { created: 0, duplicated: 1, pruned: 0 });
    assert.deepEqual(tables(), first);
  });

  await t.test('monitor muda pelo envio; deal_slugs ausente mantém os vínculos, presente substitui', async () => {
    const changed = batch();
    changed.monitors[0].name = 'VPS Hermes (nova)';
    delete changed.monitors[0].host_label;
    delete changed.monitors[2].deal_slugs;
    changed.monitors[1].deal_slugs = ['site-cdl'];
    const res = await ingest(changed);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.monitors, { created: 0, updated: 2, unchanged: 1 });
    const now = tables();
    const hermes = now.monitors.find((m) => m.key === 'servidor:hermes');
    assert.equal(hermes.name, 'VPS Hermes (nova)');
    assert.equal(hermes.host_label, null, 'campo do Argos ausente no lote fica sem valor');
    assert.notEqual(hermes.updated_at, first.monitors.find((m) => m.key === 'servidor:hermes').updated_at);
    assert.equal(hermes.created_at, first.monitors.find((m) => m.key === 'servidor:hermes').created_at);
    assert.equal(now.monitors.find((m) => m.key === 'site:cdl-balsas').updated_at, first.monitors.find((m) => m.key === 'site:cdl-balsas').updated_at);
    assert.deepEqual(now.links.filter((l) => l.monitor_id === 'agente:rise').map((l) => l.deal_id), [site.json.id]);
    assert.equal(now.links.filter((l) => l.monitor_id === 'site:cdl-balsas').length, 2, 'ausente mantém');
  });

  await t.test('lote com um inválido no ÚLTIMO item não grava nada e lista os problemas com índice e motivo', async () => {
    const before = tables();
    const bad = batch();
    bad.monitors.push({ key: 'agente:novo', kind: 'agente', name: 'Novo', expected_every_minutes: 30 });
    bad.readings.push({ monitor_key: 'agente:novo', status: 'ok', summary: 'novo', checked_at: ago(1) });
    bad.readings.push({ monitor_key: 'servidor:hermes', status: 'ok', summary: 'nova leitura', checked_at: ago(2) });
    bad.readings.push({ monitor_key: 'agente:rise', status: 'quebrado', summary: 'status desconhecido', checked_at: ago(3) });
    const res = await ingest(bad);
    assert.equal(res.status, 400, res.text);
    assert.equal(res.json.error, 'invalid_batch');
    assert.equal(typeof res.json.message, 'string');
    assert.deepEqual(res.json.problems.map((p) => [p.list, p.index]), [['readings', 5]]);
    assert.equal(typeof res.json.problems[0].reason, 'string');
    assert.deepEqual(tables(), before);
  });

  await t.test('cada regra do lote recusa com o índice certo, todas de uma vez', async () => {
    const before = tables();
    const twice = ago(3);
    const res = await ingest({
      generated_at: ago(0),
      monitors: [
        { key: 'Servidor:Hermes', kind: 'servidor', name: 'Maiúscula', expected_every_minutes: 60 }, // 0 chave fora do formato
        { key: 'servidor', kind: 'servidor', name: 'Sem tipo', expected_every_minutes: 60 }, // 1 sem dois pontos
        { key: 'fila:x', kind: 'fila', name: 'Tipo', expected_every_minutes: 60 }, // 2 tipo desconhecido
        { key: 'agente:zero', kind: 'agente', name: 'Zero', expected_every_minutes: 0 }, // 3 intervalo não positivo
        { key: 'agente:orfao', kind: 'agente', name: 'Órfão', parent_key: 'servidor:nao-existe', expected_every_minutes: 60 }, // 4 pai inexistente
        { key: 'agente:eu', kind: 'agente', name: 'Eu', parent_key: 'agente:eu', expected_every_minutes: 60 }, // 5 aponta para si
        { key: 'agente:a', kind: 'agente', name: 'A', parent_key: 'agente:b', expected_every_minutes: 60 }, // 6 ciclo
        { key: 'agente:b', kind: 'agente', name: 'B', parent_key: 'agente:a', expected_every_minutes: 60 }, // 7 ciclo
        { key: 'agente:fundo', kind: 'agente', name: 'Fundo', parent_key: 'agente:rise', expected_every_minutes: 60 }, // 8 nível 3: ok
        { key: 'agente:fundo-demais', kind: 'agente', name: 'Fundo demais', parent_key: 'agente:fundo', expected_every_minutes: 60 }, // 9 nível 4
        { key: 'site:x', kind: 'site', name: 'X', expected_every_minutes: 60, deal_slugs: ['nao-existe'] }, // 10 negócio inexistente
        { key: 'agente:rise', kind: 'agente', name: 'Rise', parent_key: 'servidor:hermes', expected_every_minutes: 60 }, // 11 ok
        { key: 'agente:rise', kind: 'agente', name: 'Rise de novo', expected_every_minutes: 60 }, // 12 chave repetida
        { key: 'site:y', kind: 'site', name: '', expected_every_minutes: 60, active: 2 }, // 13 nome vazio e active fora de 0|1
      ],
      readings: [
        { monitor_key: 'agente:desconhecido', status: 'ok', summary: 's', checked_at: ago(1) }, // 0 monitor desconhecido
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', checked_at: '2026-02-30T10:00:00Z' }, // 1 data inválida
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', checked_at: ago(-10) }, // 2 10 min no futuro
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', checked_at: ago(-4) }, // 3 4 min no futuro: ok
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', metrics: [1, 2], checked_at: ago(5) }, // 4 métricas não é objeto
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', metrics: { log: 'x'.repeat(4100) }, checked_at: ago(6) }, // 5 métricas > 4 KB
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', checked_at: ago(7), extra: 1 }, // 6 campo desconhecido
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', checked_at: twice }, // 7 ok
        { monitor_key: 'agente:rise', status: 'ok', summary: 'repetida', checked_at: twice }, // 8 leitura repetida no lote
        { monitor_key: 'agente:rise', status: 'ok', summary: 's', checked_at: 'ontem' }, // 9 checked_at inválido
      ],
    });
    assert.equal(res.status, 400, res.text);
    const where = (list) => [...new Set(res.json.problems.filter((p) => p.list === list).map((p) => p.index))].sort((a, b) => a - b);
    assert.deepEqual(where('monitors'), [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 13]);
    assert.deepEqual(where('readings'), [0, 1, 2, 4, 5, 6, 8, 9]);
    assert.ok(res.json.problems.every((p) => typeof p.reason === 'string' && p.reason.length > 0));
    assert.deepEqual(tables(), before);
  });

  await t.test('ciclo com monitor já gravado e mais de 3 níveis abaixo de um gravado também são recusados', async () => {
    const cycle = await ingest({ generated_at: ago(0), monitors: [{ key: 'servidor:hermes', kind: 'servidor', name: 'VPS', parent_key: 'agente:rise', expected_every_minutes: 60 }] });
    assert.equal(cycle.status, 400, cycle.text);
    assert.deepEqual(cycle.json.problems.map((p) => [p.list, p.index]), [['monitors', 0]]);
    // servidor:hermes <- agente:rise já existem; um pai novo acima do servidor deixa um quarto nível abaixo dele.
    const ok = await ingest({ generated_at: ago(0), monitors: [
      { key: 'agente:folha', kind: 'agente', name: 'Folha', parent_key: 'agente:rise', expected_every_minutes: 60 },
    ] });
    assert.equal(ok.status, 200, ok.text);
    const deep = await ingest({ generated_at: ago(0), monitors: [
      { key: 'banco:raiz', kind: 'banco', name: 'Raiz', expected_every_minutes: 60 },
      { key: 'servidor:hermes', kind: 'servidor', name: 'VPS Hermes (nova)', parent_key: 'banco:raiz', expected_every_minutes: 360 },
    ] });
    assert.equal(deep.status, 400, deep.text);
    assert.deepEqual(deep.json.problems.map((p) => [p.list, p.index]), [['monitors', 1]]);
    assert.equal(tables().monitors.some((m) => m.key === 'banco:raiz'), false);
  });

  await t.test('limite: 300 leituras passam, 301 são recusadas; 101 monitores também', async () => {
    const many = (n, offset) => Array.from({ length: n }, (_, i) => ({ monitor_key: 'site:cdl-balsas', status: 'ok', summary: `leitura ${i}`, checked_at: ago(1000 + offset + i) }));
    const over = await ingest({ generated_at: ago(0), readings: many(301, 0) });
    assert.equal(over.status, 400, over.text);
    assert.equal(over.json.error, 'batch_too_large');
    const monitors = Array.from({ length: 101 }, (_, i) => ({ key: `site:s${i}`, kind: 'site', name: `S${i}`, expected_every_minutes: 60 }));
    assert.equal((await ingest({ generated_at: ago(0), monitors })).json.error, 'batch_too_large');
    assert.equal(tables().readings.filter((r) => r.monitor_id === 'site:cdl-balsas').length, 0);
    const exact = await ingest({ generated_at: ago(0), readings: many(300, 0) });
    assert.equal(exact.status, 200, exact.text);
    assert.deepEqual(exact.json.readings, { created: 200, duplicated: 0, pruned: 100 }, 'só as 200 mais recentes ficam');
    const kept = tables().readings.filter((r) => r.monitor_id === 'site:cdl-balsas').map((r) => r.summary);
    assert.equal(kept.length, 200);
    assert.ok(kept.includes('leitura 0') && kept.includes('leitura 199') && !kept.includes('leitura 200'));
  });

  await t.test('DOIS envios iguais em paralelo deixam uma leitura por (monitor, checked_at)', async () => {
    const at = [ago(9), ago(8), ago(7)];
    const body = {
      generated_at: ago(0),
      monitors: [{ key: 'backup:praxis', kind: 'backup', name: 'Backup', expected_every_minutes: 1440, deal_slugs: ['rise'] }],
      readings: at.map((checkedAt) => ({ monitor_key: 'backup:praxis', status: 'ok', summary: 'backup feito', checked_at: checkedAt })),
    };
    const [one, two] = await Promise.all([ingest(body), ingest(body)]);
    assert.equal(one.status, 200, one.text);
    assert.equal(two.status, 200, two.text);
    assert.equal(one.json.readings.created + two.json.readings.created, 3);
    assert.equal(one.json.readings.duplicated + two.json.readings.duplicated, 3);
    assert.equal(one.json.monitors.created + two.json.monitors.created, 1);
    const now = tables();
    assert.equal(now.readings.filter((r) => r.monitor_id === 'backup:praxis').length, 3);
    assert.equal(now.monitors.filter((m) => m.key === 'backup:praxis').length, 1);
    assert.equal(now.links.filter((l) => l.monitor_id === 'backup:praxis').length, 1);
  });

  await t.test('sessão envia como joao; leitura grava a origem', async () => {
    const res = await ingest({ generated_at: ago(0), readings: [{ monitor_key: 'backup:praxis', status: 'ok', summary: 'manual', checked_at: ago(4) }] }, { cookie: A, actor: 'midas' });
    assert.equal(res.status, 200, res.text);
    assert.equal(tables().readings.find((r) => r.summary === 'manual').source, 'joao');
  });

  await t.test('falha no meio da transação: nada fica gravado (gatilho do SQLite criado pelo teste)', async () => {
    const raw = new Database(path.join(apiDir, 'praxis.db'));
    t.after(() => { if (raw.open) raw.close(); });
    raw.exec("CREATE TRIGGER teste_falha_leitura BEFORE INSERT ON ops_readings WHEN NEW.summary = 'cai' BEGIN SELECT RAISE(ABORT, 'falha de teste na leitura'); END;");
    const before = tables();
    try {
      const res = await ingest({
        generated_at: ago(0),
        monitors: [
          { key: 'automacao:nova', kind: 'automacao', name: 'Nova', expected_every_minutes: 60, deal_slugs: ['rise'] },
          { key: 'servidor:hermes', kind: 'servidor', name: 'Mudou e volta', expected_every_minutes: 360 },
        ],
        readings: [
          { monitor_key: 'automacao:nova', status: 'ok', summary: 'passa', checked_at: ago(2) },
          { monitor_key: 'servidor:hermes', status: 'ok', summary: 'cai', checked_at: ago(1) },
        ],
      });
      assert.equal(res.status, 500);
      assert.equal(res.text.includes('falha de teste'), false, 'mensagem interna não vaza');
      assert.deepEqual(tables(), before);
    } finally {
      raw.exec('DROP TRIGGER teste_falha_leitura');
      raw.close();
    }
  });

  await t.test('visão de infra: estado, idade, impacto e pior item pela API', async () => {
    assert.equal((await call('GET', '/api/infra/overview')).status, 401, 'anônimo');
    const res = await call('GET', '/api/infra/overview', { key: API_KEY });
    assert.equal(res.status, 200, res.text);
    const o = res.json;
    assert.equal(o.available, true);
    assert.ok(!Number.isNaN(Date.parse(o.generated_at)));
    assert.deepEqual(o.groups.map((g) => g.kind), ['servidor', 'agente', 'site', 'backup']);
    const card = (key) => o.groups.flatMap((g) => g.monitors).find((m) => m.key === key);
    assert.equal(card('agente:rise').state, 'falha');
    assert.equal(card('agente:rise').summary, 'gateway fora');
    assert.equal(card('agente:folha').state, 'sem_leitura');
    assert.equal(card('agente:folha').stale, false);
    assert.equal(card('servidor:hermes').state, 'atencao');
    assert.deepEqual(card('agente:rise').deals.map((d) => [d.slug, d.client?.slug]), [['site-cdl', 'rede-vidal']]);
    assert.deepEqual(card('agente:rise').impact.monitors.map((m) => m.key), ['agente:folha']);
    assert.deepEqual(card('agente:rise').impact.clients.map((c) => c.slug), ['rede-vidal']);
    assert.equal(o.worst.key, 'agente:rise');
    assert.equal(o.counts.falha, 1);
  });

  await t.test('lista de monitores: todos com o estado, filtro por negócio (id ou slug)', async () => {
    const all = await call('GET', '/api/infra/monitors', { cookie: A });
    assert.equal(all.status, 200, all.text);
    assert.deepEqual(all.json.map((m) => m.key), ['servidor:hermes', 'agente:folha', 'agente:rise', 'site:cdl-balsas', 'backup:praxis']);
    assert.ok(all.json.every((m) => m.active === 1 && m.sort_order === null && typeof m.state === 'string'));
    const byDeal = await call('GET', '/api/infra/monitors?deal=rise', { cookie: A });
    assert.deepEqual(byDeal.json.map((m) => m.key), ['site:cdl-balsas', 'backup:praxis']);
    assert.deepEqual((await call('GET', `/api/infra/monitors?deal=${site.json.id}`, { cookie: A })).json.map((m) => m.key), ['agente:rise', 'site:cdl-balsas']);
    assert.deepEqual((await call('GET', '/api/infra/monitors?deal=nao-existe', { cookie: A })).json, []);
  });

  await t.test('histórico de um monitor: padrão 30, máximo 200, mais recentes primeiro', async () => {
    const res = await call('GET', '/api/infra/monitors/site:cdl-balsas/readings', { key: API_KEY });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.length, 30);
    assert.equal(res.json[0].summary, 'leitura 0');
    assert.ok(res.json.every((r, i) => i === 0 || r.checked_at < res.json[i - 1].checked_at));
    assert.deepEqual(Object.keys(res.json[0]).sort(), ['checked_at', 'metrics', 'received_at', 'source', 'status', 'summary']);
    assert.equal((await call('GET', '/api/infra/monitors/site:cdl-balsas/readings?limit=200', { cookie: A })).json.length, 200);
    const metrics = (await call('GET', '/api/infra/monitors/servidor:hermes/readings?limit=5', { cookie: A })).json;
    assert.deepEqual(metrics.find((r) => r.checked_at === t1).metrics, { disk: 0.4, load: [0.1, 0.2] });
    for (const limit of ['0', '201', 'abc', '1.5']) {
      const bad = await call('GET', `/api/infra/monitors/site:cdl-balsas/readings?limit=${limit}`, { cookie: A });
      assert.equal(bad.status, 400, limit);
      assert.equal(bad.json.error, 'invalid_limit');
    }
    assert.equal((await call('GET', '/api/infra/monitors/site:nao-existe/readings', { cookie: A })).status, 404);
  });

  await t.test('PATCH do monitor: sessão, ana e alfred mudam active, sort_order e negócios; campo do Argos é 400', async () => {
    const res = await call('PATCH', '/api/infra/monitors/site:cdl-balsas', { cookie: A, body: { sort_order: 1, deals: ['site-cdl'] } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.sort_order, 1);
    assert.deepEqual(res.json.deals.map((d) => d.slug), ['site-cdl']);
    assert.deepEqual(tables().links.filter((l) => l.monitor_id === 'site:cdl-balsas').map((l) => l.deal_id), [site.json.id]);
    const off = await call('PATCH', '/api/infra/monitors/backup:praxis', { key: API_KEY, actor: 'alfred', body: { active: 0 } });
    assert.equal(off.status, 200, off.text);
    assert.equal(off.json.active, 0);
    const ana = await call('PATCH', '/api/infra/monitors/backup:praxis', { key: API_KEY, actor: 'ana', body: { deals: [] } });
    assert.equal(ana.status, 200, ana.text);
    assert.deepEqual(ana.json.deals, []);
    for (const actor of ['argos', 'midas', 'seneca']) {
      const forbidden = await call('PATCH', '/api/infra/monitors/backup:praxis', { key: API_KEY, actor, body: { active: 1 } });
      assert.equal(forbidden.status, 403, actor);
      assert.equal(forbidden.json.error, 'actor_forbidden');
    }
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { key: API_KEY, body: { active: 1 } })).json.error, 'ACTOR_REQUIRED');
    for (const field of ['name', 'kind', 'host_label', 'parent_key', 'expected_every_minutes', 'key']) {
      const argosField = await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: { [field]: 'x' } });
      assert.equal(argosField.status, 400, field);
      assert.equal(argosField.json.error, 'argos_field', field);
    }
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: { dono: 'x' } })).json.error, 'unknown_field');
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: {} })).json.error, 'empty_patch');
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: { active: 2 } })).json.error, 'invalid_active');
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: { sort_order: 1.5 } })).json.error, 'invalid_sort_order');
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: { deals: ['nao-existe'] } })).json.error, 'deal_not_found');
    assert.equal((await call('PATCH', '/api/infra/monitors/backup:praxis', { cookie: A, body: { deals: 'rise' } })).json.error, 'invalid_deals');
    assert.equal((await call('PATCH', '/api/infra/monitors/site:nao-existe', { cookie: A, body: { active: 0 } })).status, 404);
    const after = tables().monitors.find((m) => m.key === 'backup:praxis');
    assert.deepEqual([after.active, after.name], [0, 'Backup'], 'recusas não gravaram');
    const o = (await call('GET', '/api/infra/overview', { cookie: A })).json;
    assert.equal(o.groups.some((g) => g.kind === 'backup'), false, 'monitor inativo sai da visão');
    // O Argos não desfaz a escolha do João: active ausente no lote mantém o valor gravado.
    await ingest({ generated_at: ago(0), monitors: [{ key: 'backup:praxis', kind: 'backup', name: 'Backup', expected_every_minutes: 1440 }] });
    assert.equal(tables().monitors.find((m) => m.key === 'backup:praxis').active, 0);
    assert.equal(tables().monitors.find((m) => m.key === 'site:cdl-balsas').sort_order, 1, 'o envio não toca sort_order');
  });

  await t.test('segunda conta não alcança os monitores da primeira e vê tudo vazio', async () => {
    const res = await ingest({ generated_at: ago(0), readings: [{ monitor_key: 'servidor:hermes', status: 'falha', summary: 'invasão', checked_at: ago(1) }] }, { cookie: B });
    assert.equal(res.status, 400, 'o monitor da outra conta não existe aqui');
    assert.equal(res.json.problems[0].list, 'readings');
    assert.equal(tables().readings.some((r) => r.summary === 'invasão'), false);
    const o = (await call('GET', '/api/infra/overview', { cookie: B })).json;
    assert.deepEqual([o.available, o.counts, o.worst, o.groups], [false, { ok: 0, atencao: 0, falha: 0, sem_leitura: 0 }, null, []]);
    assert.deepEqual((await call('GET', '/api/infra/monitors', { cookie: B })).json, []);
    assert.equal((await call('GET', '/api/infra/monitors/servidor:hermes/readings', { cookie: B })).status, 404);
    assert.equal((await call('PATCH', '/api/infra/monitors/servidor:hermes', { cookie: B, body: { active: 0 } })).status, 404);
    assert.equal(tables().monitors.find((m) => m.key === 'servidor:hermes').active, 1);
  });
});

test('serviço: estado com relógio injetado, impacto e pior item', async (t) => {
  const scope = new AsyncLocalStorage();
  const db = createTestDb({ withProjects: true });
  initBusinessSchema(db);
  initInfraSchema(db);
  t.after(() => db.close());
  const storage = createStorage({ driver: createSqliteDriver({ open: () => db }), currentOwner: () => scope.getStore() });
  const T0 = Date.parse('2026-12-02T12:00:00.000Z');
  let clock = new Date(T0);
  const minutes = (n) => new Date(T0 + n * 60000);
  const infra = createInfraService({ storage, now: () => clock });
  const business = createBusinessService({ storage, today: () => '2026-12-02', now: () => clock });
  const cards = (o) => Object.fromEntries(o.groups.flatMap((g) => g.monitors).map((m) => [m.key, m]));

  await scope.run('dono', async () => {
    await t.test('sem monitor ativo: available false', async () => {
      assert.deepEqual(await infra.overview(), {
        generated_at: clock.toISOString(), available: false,
        counts: { ok: 0, atencao: 0, falha: 0, sem_leitura: 0 }, worst: null, groups: [],
      });
    });

    const rede = await business.createClient({ slug: 'rede', name: 'Rede Vidal', kind: 'empresa' }, 'ana');
    const outro = await business.createClient({ slug: 'outro', name: 'Outro Cliente', kind: 'empresa' }, 'ana');
    const rise = await business.createDeal({ slug: 'rise', title: 'Rise', type: 'servico_recorrente', category: 'agente_ia', client_id: 'rede' }, 'ana');
    const painel = await business.createDeal({ slug: 'painel', title: 'Painel', type: 'projeto', category: 'software', client_id: 'outro' }, 'ana');
    await business.createDeal({ slug: 'proprio', title: 'Próprio', type: 'produto_proprio', category: 'software' }, 'ana');
    await infra.ingestArgos({
      generated_at: clock.toISOString(),
      monitors: [
        { key: 'servidor:hermes', kind: 'servidor', name: 'VPS Hermes', expected_every_minutes: 60 },
        { key: 'agente:rise', kind: 'agente', name: 'Rise', parent_key: 'servidor:hermes', expected_every_minutes: 60, deal_slugs: ['rise'] },
        { key: 'automacao:relatorio', kind: 'automacao', name: 'Relatório', parent_key: 'agente:rise', expected_every_minutes: 60, deal_slugs: ['painel', 'rise', 'proprio'] },
        { key: 'agente:zeta', kind: 'agente', name: 'Zeta', expected_every_minutes: 60 },
        { key: 'agente:alfa', kind: 'agente', name: 'Alfa', expected_every_minutes: 60 },
        { key: 'site:sem', kind: 'site', name: 'Sem leitura', expected_every_minutes: 60 },
        { key: 'backup:off', kind: 'backup', name: 'Desligado', expected_every_minutes: 60, active: 0 },
        { key: 'banco:velho', kind: 'banco', name: 'Banco', expected_every_minutes: 30 },
      ],
      readings: [
        { monitor_key: 'servidor:hermes', status: 'falha', summary: 'sem resposta', checked_at: minutes(0).toISOString() },
        { monitor_key: 'agente:rise', status: 'ok', summary: 'respondendo', checked_at: minutes(0).toISOString() },
        { monitor_key: 'agente:rise', status: 'falha', summary: 'antiga', checked_at: minutes(-5).toISOString() },
        { monitor_key: 'automacao:relatorio', status: 'ok', summary: 'rodou', checked_at: minutes(0).toISOString() },
        { monitor_key: 'agente:zeta', status: 'atencao', summary: 'lento', checked_at: minutes(0).toISOString() },
        { monitor_key: 'agente:alfa', status: 'ok', summary: 'ok', checked_at: minutes(0).toISOString() },
        { monitor_key: 'backup:off', status: 'falha', summary: 'não conta', checked_at: minutes(0).toISOString() },
        { monitor_key: 'banco:velho', status: 'ok', summary: 'ok antigo', checked_at: minutes(-100).toISOString() },
      ],
    }, 'argos');
    await infra.patchMonitor('agente:zeta', { sort_order: 1 }, 'joao');

    await t.test('dentro do intervalo aparece o status enviado; leitura velha nunca é ok; sem leitura é sem_leitura', async () => {
      clock = minutes(30);
      const o = await infra.overview();
      assert.equal(o.generated_at, clock.toISOString());
      assert.equal(o.available, true);
      const c = cards(o);
      assert.deepEqual(Object.keys(c['agente:rise']).sort(), ['age_minutes', 'checked_at', 'deals', 'expected_every_minutes', 'host_label', 'impact', 'key',
        'kind', 'name', 'parent_key', 'reported_status', 'stale', 'state', 'summary'].sort());
      assert.deepEqual([c['agente:rise'].state, c['agente:rise'].reported_status, c['agente:rise'].summary, c['agente:rise'].age_minutes, c['agente:rise'].stale],
        ['ok', 'ok', 'respondendo', 30, false], 'a última leitura vale, não a mais grave');
      assert.equal(c['agente:rise'].checked_at, minutes(0).toISOString());
      assert.deepEqual([c['site:sem'].state, c['site:sem'].reported_status, c['site:sem'].age_minutes, c['site:sem'].stale, c['site:sem'].checked_at, c['site:sem'].summary],
        ['sem_leitura', null, null, false, null, null]);
      assert.deepEqual([c['banco:velho'].state, c['banco:velho'].reported_status, c['banco:velho'].stale, c['banco:velho'].age_minutes], ['sem_leitura', 'ok', true, 130]);
      assert.equal(c['backup:off'], undefined, 'inativo fora dos grupos');
      assert.deepEqual(o.counts, { ok: 3, atencao: 1, falha: 1, sem_leitura: 2 }, 'inativo fora das contagens');
      assert.deepEqual(o.groups.map((g) => [g.kind, g.monitors.map((m) => m.key)]), [
        ['servidor', ['servidor:hermes']],
        ['agente', ['agente:zeta', 'agente:alfa', 'agente:rise']],
        ['site', ['site:sem']],
        ['banco', ['banco:velho']],
        ['automacao', ['automacao:relatorio']],
      ]);
    });

    await t.test('fronteira: exatamente 2 vezes o intervalo ainda vale; um minuto depois vira sem_leitura com stale', async () => {
      clock = minutes(120);
      let c = cards(await infra.overview());
      assert.deepEqual([c['agente:rise'].state, c['agente:rise'].stale, c['agente:rise'].age_minutes], ['ok', false, 120]);
      clock = minutes(121);
      c = cards(await infra.overview());
      assert.deepEqual([c['agente:rise'].state, c['agente:rise'].stale, c['agente:rise'].reported_status, c['agente:rise'].age_minutes], ['sem_leitura', true, 'ok', 121]);
      assert.deepEqual([c['servidor:hermes'].state, c['servidor:hermes'].reported_status], ['sem_leitura', 'falha'], 'falha velha também vira sem leitura');
    });

    await t.test('impacto: servidor em falha lista dependentes em cadeia, negócios e clientes sem repetir; ok tem impacto vazio', async () => {
      clock = minutes(30);
      const o = await infra.overview();
      const c = cards(o);
      const hermes = c['servidor:hermes'];
      assert.equal(hermes.state, 'falha');
      assert.deepEqual(hermes.impact.monitors, [
        { key: 'agente:rise', kind: 'agente', name: 'Rise' },
        { key: 'automacao:relatorio', kind: 'automacao', name: 'Relatório' },
      ]);
      assert.deepEqual(hermes.impact.deals.map((d) => d.slug), ['painel', 'proprio', 'rise'], 'por título, sem repetir');
      assert.deepEqual(hermes.impact.deals.find((d) => d.slug === 'rise'), { id: rise.id, slug: 'rise', title: 'Rise' });
      assert.deepEqual(hermes.impact.clients, [{ id: outro.id, slug: 'outro', name: 'Outro Cliente' }, { id: rede.id, slug: 'rede', name: 'Rede Vidal' }]);
      assert.deepEqual(c['agente:rise'].impact, { monitors: [], deals: [], clients: [] });
      assert.deepEqual(c['agente:rise'].deals, [{ id: rise.id, slug: 'rise', title: 'Rise', client: { id: rede.id, slug: 'rede', name: 'Rede Vidal' } }]);
      assert.deepEqual(c['automacao:relatorio'].deals.map((d) => [d.slug, d.client?.slug ?? null]), [['painel', 'outro'], ['proprio', null], ['rise', 'rede']]);
      assert.deepEqual(c['agente:zeta'].impact, { monitors: [], deals: [], clients: [] }, 'atenção sem dependente nem negócio');
      assert.deepEqual(c['site:sem'].impact, { monitors: [], deals: [], clients: [] });
      assert.equal(painel.slug, 'painel');
    });

    await t.test('pior item: falha antes de atenção e sem leitura; desempate por impacto e depois pelo mais antigo', async () => {
      clock = minutes(30);
      assert.equal((await infra.overview()).worst.key, 'servidor:hermes');
      // Outra falha sem impacto e mais antiga: o servidor continua o pior por ter impacto maior.
      await infra.ingestArgos({ generated_at: clock.toISOString(), readings: [{ monitor_key: 'agente:alfa', status: 'falha', summary: 'caiu', checked_at: minutes(10).toISOString() }] }, 'argos');
      await infra.ingestArgos({ generated_at: clock.toISOString(), readings: [{ monitor_key: 'agente:zeta', status: 'falha', summary: 'caiu', checked_at: minutes(5).toISOString() }] }, 'argos');
      let o = await infra.overview();
      assert.equal(o.worst.key, 'servidor:hermes');
      // Sem impacto dos dois lados: vence a leitura mais antiga.
      await infra.ingestArgos({ generated_at: clock.toISOString(), readings: [{ monitor_key: 'servidor:hermes', status: 'ok', summary: 'voltou', checked_at: minutes(1).toISOString() }] }, 'argos');
      o = await infra.overview();
      assert.equal(o.worst.key, 'agente:zeta');
      assert.equal(o.worst.age_minutes, 25);
      assert.deepEqual(o.counts, { ok: 3, atencao: 0, falha: 2, sem_leitura: 2 });
      // Só sem leitura e ok: o pior é sem leitura.
      clock = minutes(1000);
      assert.equal((await infra.overview()).worst.state, 'sem_leitura');
    });
  });
});
