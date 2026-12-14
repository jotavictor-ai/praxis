/**
 * Mission Control, fase 5A: GET /api/business/activity no servidor de verdade (cópia isolada, banco
 * novo, agenda desligada): ordem, formato, filtros, limite, cursor estável com evento novo chegando,
 * empate de instante (lote do Midas), evento órfão e segunda conta.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';

const PASS_A = `a-${Math.random().toString(36).slice(2)}-senha`;
const PASS_B = `b-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;

let api; let base; let A; let B;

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
const agent = (actor) => ({ key: API_KEY, actor });
const activity = (query = '', who = { cookie: A }) => call('GET', `/api/business/activity${query}`, who);
const note = (actor, entityId, summary, kind = 'nota', entityType = 'deal') => call('POST', '/api/business/events', {
  ...(actor === 'joao' ? { cookie: A } : agent(actor)), body: { entity_type: entityType, entity_id: entityId, kind, summary },
});

/** Mais recente primeiro: created_at nunca sobe ao longo da lista. */
function assertNewestFirst(items) {
  for (let i = 1; i < items.length; i += 1) assert.ok(items[i - 1].created_at >= items[i].created_at, `ordem em ${i}`);
}

test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: PASS_A, prefix: 'praxis-atividade-' });
  ({ base } = api);
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'bia.teste', 'Bia'], {
    cwd: api.apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: PASS_B }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  A = (await call('POST', '/api/auth/login', { body: { password: PASS_A } })).cookie;
  B = (await call('POST', '/api/auth/login', { body: { username: 'bia.teste', password: PASS_B } })).cookie;
  // Conta criada pelo CLI nasce sem o aceite dos termos (FROZEN 12.10): aceita pela rota real.
  await acceptTermsOver(base, B);
  assert.ok(A && B);
});
test.after(() => api?.stop());

test('atividade pela API', async (t) => {
  const setup = [
    ['POST', '/api/business/clients', { slug: 'rede', name: 'Rede Teste', kind: 'empresa', status: 'ativo' }],
    ['POST', '/api/business/deals', { slug: 'agente', client_id: 'rede', title: 'Agente da Rede', type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao' }],
    ['POST', '/api/business/deals', { slug: 'videos', client_id: 'rede', title: 'Vídeos', type: 'servico_recorrente', category: 'conteudo', stage: 'operacao' }],
    ['POST', '/api/business/deals', { slug: 'app', title: 'App próprio', type: 'produto_proprio', category: 'software' }],
  ];
  for (const [method, url, body] of setup) assert.equal((await call(method, url, { cookie: A, body })).status, 201);
  assert.equal((await note('ana', 'rede', 'Reunião com a Rede', 'nota', 'client')).status, 201);
  assert.equal((await note('athena', 'videos', 'Vídeo de dezembro entregue', 'entrega')).status, 201);
  assert.equal((await note('argos', 'agente', 'Gateway caiu 5 min', 'incidente')).status, 201);
  assert.equal((await note('seneca', 'app', 'Seguir com o app', 'decisao')).status, 201);
  const deal = (await call('GET', '/api/business/deals/agente', { cookie: A })).json.deal;
  assert.equal((await call('PATCH', '/api/business/deals/agente', { ...agent('midas'), body: { monthly_cents: 150000, expected_revision: deal.revision } })).status, 200);

  await t.test('anônimo recebe 401; qualquer autor lê', async () => {
    assert.equal((await call('GET', '/api/business/activity')).status, 401);
    for (const actor of ['ana', 'alfred', 'midas', 'argos', 'seneca', 'athena', undefined]) {
      assert.equal((await activity('', { key: API_KEY, actor })).status, 200, `${actor}`);
    }
  });

  await t.test('ordem e formato: mais recente primeiro, de todos os clientes e negócios', async () => {
    const res = await activity();
    assert.equal(res.status, 200, res.text);
    const items = res.json;
    assert.ok(Array.isArray(items));
    assert.deepEqual(items.map((i) => [i.kind, i.actor]), [
      ['dinheiro', 'midas'], ['decisao', 'seneca'], ['incidente', 'argos'], ['entrega', 'athena'], ['nota', 'ana'],
      ['criado', 'joao'], ['criado', 'joao'], ['criado', 'joao'], ['criado', 'joao'],
    ]);
    assertNewestFirst(items);
    for (const item of items) assert.deepEqual(Object.keys(item).sort(), ['actor', 'created_at', 'date', 'entity', 'id', 'kind', 'summary']);
    const dinheiro = items[0];
    assert.deepEqual(dinheiro.entity, {
      type: 'deal', id: deal.id, slug: 'agente', title: 'Agente da Rede',
      client: { id: deal.client_id, slug: 'rede', name: 'Rede Teste' },
    });
    const app = items.find((i) => i.kind === 'decisao');
    assert.equal(app.entity.title, 'App próprio');
    assert.equal(app.entity.client, null, 'produto próprio não tem cliente');
    const cliente = items.find((i) => i.kind === 'nota');
    assert.equal(cliente.entity.type, 'client');
    assert.equal(cliente.entity.slug, 'rede');
    assert.equal(cliente.entity.title, 'Rede Teste', 'título do cliente é o nome');
    assert.deepEqual(cliente.entity.client, { id: cliente.entity.id, slug: 'rede', name: 'Rede Teste' });
    assert.equal(typeof cliente.summary, 'string');
    assert.match(cliente.date, /^\d{4}-\d{2}-\d{2}$/);
  });

  await t.test('filtros: autor, tipo de registro e tipo de evento, sozinhos e juntos', async () => {
    assert.deepEqual((await activity('?actor=midas')).json.map((i) => i.kind), ['dinheiro']);
    assert.deepEqual((await activity('?actor=joao')).json.map((i) => i.kind), ['criado', 'criado', 'criado', 'criado']);
    assert.deepEqual((await activity('?entity_type=client')).json.map((i) => [i.kind, i.actor]), [['nota', 'ana'], ['criado', 'joao']]);
    assert.deepEqual((await activity('?kind=entrega')).json.map((i) => i.actor), ['athena']);
    assert.deepEqual((await activity('?actor=joao&entity_type=deal&kind=criado')).json.length, 3);
    assert.deepEqual((await activity('?actor=alfred')).json, []);
    // A IA conectada pelo MCP grava como "ia": o filtro aceita o autor (lista vazia aqui, sem 400)
    assert.deepEqual((await activity('?actor=ia')).json, []);
  });

  await t.test('filtro, limite ou cursor inválido: 400 com código e mensagem', async () => {
    for (const [query, code] of [
      ['?actor=hacker', 'invalid_actor'], ['?actor=', 'invalid_actor'], ['?actor=ana&actor=midas', 'invalid_actor'],
      ['?entity_type=monitor', 'invalid_entity_type'], ['?kind=festa', 'invalid_event_kind'],
      ['?limit=0', 'invalid_limit'], ['?limit=101', 'invalid_limit'], ['?limit=abc', 'invalid_limit'], ['?limit=2.5', 'invalid_limit'],
      ['?before=ontem', 'invalid_before'], ['?before=2026-12-02', 'invalid_before'], ['?before=2026-13-02T10:00:00.000Z', 'invalid_before'],
    ]) {
      const res = await activity(query);
      assert.equal(res.status, 400, query);
      assert.equal(res.json.error, code, query);
      assert.equal(typeof res.json.message, 'string', query);
    }
  });

  await t.test('limite: padrão 30, máximo 100', async () => {
    for (let i = 0; i < 32; i += 1) assert.equal((await note('alfred', 'app', `Nota ${i}`)).status, 201);
    const all = (await activity('?limit=100')).json;
    assert.equal(all.length, 9 + 32);
    assertNewestFirst(all);
    // A página leva os irmãos de mesmo instante do último item: o tamanho é 30 mais esses irmãos.
    const expected = (limit) => limit + all.slice(limit).filter((item) => item.created_at === all[limit - 1].created_at).length;
    const page = (await activity()).json;
    assert.equal(page.length, expected(30));
    assert.deepEqual(page.map((i) => i.id), all.slice(0, page.length).map((i) => i.id));
    assert.equal((await activity('?limit=3')).json.length, expected(3));
  });

  await t.test('cursor: evento novo no meio da leitura não pula nem repete item', async () => {
    const snapshot = (await activity('?limit=100')).json;
    const first = (await activity('?limit=7')).json;
    assert.equal((await note('ana', 'agente', 'Chegou no meio da paginação')).status, 201);
    const seen = [...first];
    let cursor = first.at(-1).created_at;
    for (let guard = 0; guard < 20; guard += 1) {
      const page = (await activity(`?limit=7&before=${encodeURIComponent(cursor)}`)).json;
      if (!page.length) break;
      seen.push(...page);
      cursor = page.at(-1).created_at;
    }
    assert.deepEqual(seen.map((i) => i.id), snapshot.map((i) => i.id), 'mesmos itens, na mesma ordem, sem o que chegou depois');
    assert.equal(new Set(seen.map((i) => i.id)).size, seen.length, 'sem repetição');
    assert.equal((await activity('?limit=1')).json[0].summary, 'Chegou no meio da paginação', 'o novo aparece na primeira página');
  });

  await t.test('lote do Midas: eventos do mesmo instante vêm juntos na página e o cursor segue depois deles', async () => {
    const res = await call('POST', '/api/business/money/ingest/midas', {
      ...agent('midas'), body: { generated_at: new Date().toISOString(), deals: [{ slug: 'videos', monthly_cents: 90000 }, { slug: 'app', est_value_cents: 500000 }, { slug: 'agente', monthly_cents: 160000 }] },
    });
    assert.equal(res.status, 200, res.text);
    const page = (await activity('?actor=midas&limit=1')).json;
    assert.deepEqual(page.map((i) => i.entity.slug).sort(), ['agente', 'app', 'videos'], 'o lote inteiro, mesmo com limit=1');
    assert.equal(new Set(page.map((i) => i.created_at)).size, 1);
    const after = (await activity(`?actor=midas&limit=1&before=${encodeURIComponent(page[0].created_at)}`)).json;
    assert.deepEqual(after.map((i) => i.summary), ['Dinheiro alterado por midas: mensalidade']);
  });

  await t.test('evento cujo registro não existe mais não quebra a lista: entity null', async () => {
    const raw = new Database(path.join(api.apiDir, 'praxis.db'));
    try {
      raw.prepare(`INSERT INTO biz_events (id, entity_type, entity_id, kind, summary, actor, payload_json, date, created_at)
        VALUES ('orfao', 'deal', 'negocio-apagado', 'nota', 'Registro que sumiu', 'ana', NULL, '2026-12-02', ?)`).run(new Date(Date.now() + 60000).toISOString());
    } finally { raw.close(); }
    const res = await activity('?limit=2');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json[0].id, 'orfao');
    assert.equal(res.json[0].entity, null);
    assert.ok(res.json[1].entity, 'os outros seguem com registro');
  });

  await t.test('segunda conta vê a atividade vazia', async () => {
    const res = await activity('', { cookie: B });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, []);
  });
});
