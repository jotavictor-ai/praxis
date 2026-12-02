/**
 * Mission Control, fase 4A: rotas de `/api/infra` no servidor de verdade (cópia isolada, banco novo,
 * agenda desligada) com duas contas: envio do Argos (tudo ou nada, idempotente, concorrência, limites,
 * falha no meio da transação) e as leituras da infra.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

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

  await t.test('segunda conta não alcança os monitores da primeira', async () => {
    const res = await ingest({ generated_at: ago(0), readings: [{ monitor_key: 'servidor:hermes', status: 'falha', summary: 'invasão', checked_at: ago(1) }] }, { cookie: B });
    assert.equal(res.status, 400, 'o monitor da outra conta não existe aqui');
    assert.equal(res.json.problems[0].list, 'readings');
    assert.equal(tables().readings.some((r) => r.summary === 'invasão'), false);
  });
});
