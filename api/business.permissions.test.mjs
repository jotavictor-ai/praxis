/**
 * Mission Control, fase 5A: quem pode gravar o quê, célula por célula, pelo HTTP na API de teste
 * (cópia isolada, banco novo, agenda desligada).
 *
 * A tabela abaixo é escrita à mão a partir do contrato da fase (TASK 5A) e NÃO é importada da matriz
 * de produção (`services/business/permissions.js`): se alguém trocar uma célula lá, este teste falha.
 * Cada célula vira um caso: permitido grava (2xx); proibido devolve 403 e nada muda no banco.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

const PASS = `p-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;
const ACTORS = ['joao', 'ana', 'alfred', 'midas', 'argos', 'seneca', 'athena'];
const SIM = true, NAO = false;

/** Ação -> autor -> pode? (tabela do TASK, copiada à mão). */
const MATRIZ = {
  'criar cliente': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
  'editar cliente': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
  'criar negócio': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
  'editar negócio, campos gerais': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
  'editar negócio, campos de dinheiro': { joao: SIM, ana: SIM, alfred: SIM, midas: SIM, argos: NAO, seneca: NAO, athena: NAO },
  'editar negócio, só contract_ref': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: SIM, athena: NAO },
  'confirmar valores': { joao: SIM, ana: NAO, alfred: NAO, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
  'trocar estágio': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
  'envio em lote de dinheiro': { joao: SIM, ana: NAO, alfred: NAO, midas: SIM, argos: NAO, seneca: NAO, athena: NAO },
  'trocar rateio de custo': { joao: SIM, ana: NAO, alfred: NAO, midas: SIM, argos: NAO, seneca: NAO, athena: NAO },
  'envio em lote de infra': { joao: SIM, ana: NAO, alfred: NAO, midas: NAO, argos: SIM, seneca: NAO, athena: NAO },
  'ajustar monitor': { joao: SIM, ana: SIM, alfred: SIM, midas: NAO, argos: NAO, seneca: NAO, athena: NAO },
};

/** Registrar evento: autor -> tipo -> alvo -> pode? Alvos: cliente, negócio comum, negócio de conteúdo. */
const KINDS = ['entrega', 'decisao', 'nota', 'dinheiro', 'incidente'];
const TARGETS = ['cliente', 'negocio', 'conteudo'];
const tudo = () => Object.fromEntries(KINDS.map((kind) => [kind, { cliente: SIM, negocio: SIM, conteudo: SIM }]));
const so = (allowed, targets = TARGETS) => Object.fromEntries(KINDS.map((kind) => [kind,
  Object.fromEntries(TARGETS.map((target) => [target, allowed.includes(kind) && targets.includes(target)]))]));
const EVENTOS = {
  joao: tudo(),
  ana: tudo(),
  alfred: tudo(),
  midas: so(['dinheiro']),
  argos: so(['incidente']),
  seneca: so(['decisao', 'nota']),
  athena: so(['entrega', 'nota'], ['conteudo']),
};

let api; let base; let A; let raw;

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
/** João grava pela sessão; agente, pela chave com o cabeçalho de autor. */
const as = (actor) => (actor === 'joao' ? { cookie: A } : { key: API_KEY, actor });

const TABLES = ['biz_clients', 'biz_deals', 'biz_events', 'biz_receivables', 'biz_costs', 'biz_cost_allocations', 'ops_monitors', 'ops_monitor_links', 'ops_readings'];
const snapshot = () => JSON.stringify(TABLES.map((table) => raw.prepare(`SELECT * FROM ${table} ORDER BY id`).all()));

const deal = async (slug) => (await call('GET', `/api/business/deals/${slug}`, { cookie: A })).json.deal;
const clientRow = async (slug) => (await call('GET', `/api/business/clients/${slug}`, { cookie: A })).json.client;
let seq = 0;
const next = () => { seq += 1; return seq; };
const now = () => new Date().toISOString();

/** Uma chamada por ação, sempre válida: o único motivo de recusa possível é o autor. */
const ACOES = {
  'criar cliente': (actor) => call('POST', '/api/business/clients', { ...as(actor), body: { slug: `cli-${actor}-${next()}`, name: `Cliente ${actor}`, kind: 'empresa' } }),
  'editar cliente': async (actor) => call('PATCH', '/api/business/clients/base-cli', { ...as(actor), body: { notes: `nota ${actor} ${next()}`, expected_revision: (await clientRow('base-cli')).revision } }),
  'criar negócio': (actor) => call('POST', '/api/business/deals', { ...as(actor), body: { slug: `neg-${actor}-${next()}`, title: `Negócio ${actor}`, type: 'produto_proprio', category: 'outro' } }),
  'editar negócio, campos gerais': async (actor) => call('PATCH', '/api/business/deals/base', { ...as(actor), body: { next_step: `passo ${actor} ${next()}`, expected_revision: (await deal('base')).revision } }),
  'editar negócio, campos de dinheiro': async (actor) => call('PATCH', '/api/business/deals/base', { ...as(actor), body: { monthly_cents: 1000 + next(), terms_note: `termos ${actor}`, expected_revision: (await deal('base')).revision } }),
  'editar negócio, só contract_ref': async (actor) => call('PATCH', '/api/business/deals/base', { ...as(actor), body: { contract_ref: `contrato-${actor}-${next()}`, expected_revision: (await deal('base')).revision } }),
  'confirmar valores': async (actor) => {
    const res = await call('PATCH', '/api/business/deals/base', { ...as(actor), body: { money_confirmed: 1, expected_revision: (await deal('base')).revision } });
    if (res.status === 200) {
      // Volta a "a confirmar" para as células seguintes de dinheiro não esbarrarem no valor confirmado.
      const back = await call('PATCH', '/api/business/deals/base', { cookie: A, body: { money_confirmed: 0, expected_revision: res.json.revision } });
      assert.equal(back.status, 200, back.text);
    }
    return res;
  },
  'trocar estágio': async (actor) => {
    const current = await deal('base');
    return call('POST', '/api/business/deals/base/stage', { ...as(actor), body: { stage: current.stage === 'potencial' ? 'prospeccao' : 'potencial', expected_revision: current.revision } });
  },
  'envio em lote de dinheiro': (actor) => call('POST', '/api/business/money/ingest/midas', {
    ...as(actor), body: { generated_at: now(), costs: [{ key: `custo-${actor}-${next()}`, name: `Custo ${actor}`, amount_cents: 1000, cadence: 'mensal', category: 'outro' }] },
  }),
  'trocar rateio de custo': (actor) => call('PUT', '/api/business/money/costs/custo-base/allocations', {
    ...as(actor), body: { allocations: [{ deal: 'base', share_bps: 100 + next() }] },
  }),
  'envio em lote de infra': (actor) => call('POST', '/api/infra/ingest/argos', {
    ...as(actor), body: { generated_at: now(), monitors: [{ key: `servidor:teste-${actor}-${next()}`, kind: 'servidor', name: `Servidor ${actor}`, expected_every_minutes: 60 }] },
  }),
  'ajustar monitor': (actor) => call('PATCH', '/api/infra/monitors/servidor:base', { ...as(actor), body: { sort_order: next() } }),
};

/** Proibido: 403 com código e mensagem em português, e o banco igual ao de antes. */
async function expectForbidden(run, label, code = 'actor_forbidden') {
  const before = snapshot();
  const res = await run();
  assert.equal(res.status, 403, `${label}: ${res.text.slice(0, 300)}`);
  assert.equal(res.json.error, code, label);
  assert.equal(typeof res.json.message, 'string', label);
  assert.ok(res.json.message.length > 20, `${label}: mensagem diz o que o autor pode`);
  assert.equal(snapshot(), before, `${label}: nada gravado`);
  return res;
}

test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: PASS, prefix: 'praxis-permissoes-' });
  ({ base } = api);
  A = (await call('POST', '/api/auth/login', { body: { password: PASS } })).cookie;
  assert.ok(A);
  raw = new Database(path.join(api.apiDir, 'praxis.db'), { readonly: true });
  // Cadastro base pela sessão: cliente, negócio comum, negócio de conteúdo, um custo e um monitor.
  const setup = [
    ['POST', '/api/business/clients', { slug: 'base-cli', name: 'Cliente Base', kind: 'empresa', status: 'ativo' }],
    ['POST', '/api/business/deals', { slug: 'base', client_id: 'base-cli', title: 'Negócio Base', type: 'projeto', category: 'outro' }],
    ['POST', '/api/business/deals', { slug: 'conteudo', client_id: 'base-cli', title: 'Conteúdo Base', type: 'servico_recorrente', category: 'conteudo', stage: 'operacao' }],
    ['POST', '/api/business/money/ingest/midas', { generated_at: now(), costs: [{ key: 'custo-base', name: 'Custo Base', amount_cents: 5000, cadence: 'mensal', category: 'infra' }] }],
    ['POST', '/api/infra/ingest/argos', { generated_at: now(), monitors: [{ key: 'servidor:base', kind: 'servidor', name: 'Servidor Base', expected_every_minutes: 60 }] }],
  ];
  for (const [method, url, body] of setup) {
    const res = await call(method, url, { cookie: A, body });
    assert.ok(res.status < 300, `${url}: ${res.text}`);
  }
});
test.after(() => { raw?.close(); api?.stop(); });

test('a tabela do teste cobre todos os autores em todas as ações', () => {
  for (const [action, row] of Object.entries(MATRIZ)) assert.deepEqual(Object.keys(row).sort(), [...ACTORS].sort(), action);
  assert.deepEqual(Object.keys(EVENTOS).sort(), [...ACTORS].sort());
  assert.deepEqual(Object.keys(ACOES).sort(), Object.keys(MATRIZ).sort());
});

for (const [action, row] of Object.entries(MATRIZ)) {
  for (const actor of ACTORS) {
    const allowed = row[actor];
    test(`${action}: ${actor} ${allowed ? 'pode' : 'não pode'}`, async () => {
      if (allowed) {
        const res = await ACOES[action](actor);
        assert.ok(res.status >= 200 && res.status < 300, `${action} por ${actor}: ${res.status} ${res.text.slice(0, 300)}`);
        return;
      }
      // Valor confirmado tem código próprio desde a fase 1 (nome antigo mantido).
      await expectForbidden(() => ACOES[action](actor), `${action} por ${actor}`, action === 'confirmar valores' ? 'money_confirm_forbidden' : 'actor_forbidden');
    });
  }
}

const EVENT_TARGET = { cliente: ['client', 'base-cli'], negocio: ['deal', 'base'], conteudo: ['deal', 'conteudo'] };
for (const actor of ACTORS) {
  for (const kind of KINDS) {
    for (const target of TARGETS) {
      const allowed = EVENTOS[actor][kind][target];
      test(`registrar evento ${kind} em ${target}: ${actor} ${allowed ? 'pode' : 'não pode'}`, async () => {
        const [entityType, entityId] = EVENT_TARGET[target];
        const run = () => call('POST', '/api/business/events', { ...as(actor), body: { entity_type: entityType, entity_id: entityId, kind, summary: `${kind} por ${actor}` } });
        if (!allowed) return expectForbidden(run, `evento ${kind} em ${target} por ${actor}`);
        const res = await run();
        assert.equal(res.status, 201, `${kind} em ${target} por ${actor}: ${res.text.slice(0, 300)}`);
        assert.equal(res.json.actor, actor);
        return undefined;
      });
    }
  }
}

test('borda: PATCH com campos de mais de uma linha exige poder todos; senão 403 e nada gravado', async () => {
  const rev = async () => (await deal('base')).revision;
  const cases = [
    ['midas', { title: 'Midas renomeando', monthly_cents: 777 }],
    ['midas', { monthly_cents: 777, contract_ref: 'contrato-midas' }],
    ['midas', { next_step: 'passo do midas' }],
    ['seneca', { contract_ref: 'contrato-x', monthly_cents: 888 }],
    ['seneca', { contract_ref: 'contrato-x', next_step: 'passo do seneca' }],
    ['seneca', { title: 'Sêneca renomeando' }],
    ['athena', { contract_ref: 'contrato-athena' }],
    ['argos', { monthly_cents: 1 }],
  ];
  for (const [actor, fields] of cases) {
    await expectForbidden(async () => call('PATCH', '/api/business/deals/base', { ...as(actor), body: { ...fields, expected_revision: await rev() } }), `${actor} ${Object.keys(fields).join('+')}`);
  }
  // Midas manda dinheiro junto com money_confirmed: o código antigo da confirmação continua.
  await expectForbidden(async () => call('PATCH', '/api/business/deals/base', { ...as('midas'), body: { monthly_cents: 999, money_confirmed: 1, expected_revision: await rev() } }), 'midas confirma', 'money_confirm_forbidden');
  // Dinheiro inclui as horas (os mesmos campos do lote do Midas); juntos com valores, passa.
  const ok = await call('PATCH', '/api/business/deals/base', { ...as('midas'), body: { monthly_cents: 4321, hours_support_month: 3, setup_total_cents: null, expected_revision: await rev() } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.money_source, 'midas');
});

test('borda: a permissão vem antes do valor confirmado (403 antes do 409 MONEY_CONFIRMED)', async () => {
  let current = await deal('base');
  const confirm = await call('PATCH', '/api/business/deals/base', { cookie: A, body: { money_confirmed: 1, expected_revision: current.revision } });
  assert.equal(confirm.status, 200, confirm.text);
  current = confirm.json;
  await expectForbidden(() => call('PATCH', '/api/business/deals/base', { ...as('seneca'), body: { monthly_cents: current.monthly_cents + 1, expected_revision: current.revision } }), 'seneca em valor confirmado');
  for (const actor of ['ana', 'alfred', 'midas']) {
    const before = snapshot();
    const res = await call('PATCH', '/api/business/deals/base', { ...as(actor), body: { monthly_cents: current.monthly_cents + 1, expected_revision: current.revision } });
    assert.equal(res.status, 409, `${actor}: ${res.text}`);
    assert.equal(res.json.error, 'MONEY_CONFIRMED');
    assert.equal(snapshot(), before);
  }
  const same = await call('PATCH', '/api/business/deals/base', { ...as('midas'), body: { monthly_cents: current.monthly_cents, expected_revision: current.revision } });
  assert.equal(same.status, 200, same.text);
  assert.equal(same.json.money_confirmed, 1, 'valor igual ao confirmado continua confirmado');
  const back = await call('PATCH', '/api/business/deals/base', { cookie: A, body: { money_confirmed: 0, expected_revision: same.json.revision } });
  assert.equal(back.status, 200, back.text);
});

test('403 diz em português o que aquele autor pode fazer ali', async () => {
  const stage = await expectForbidden(async () => {
    const current = await deal('base');
    return call('POST', '/api/business/deals/base/stage', { ...as('seneca'), body: { stage: current.stage === 'potencial' ? 'prospeccao' : 'potencial', expected_revision: current.revision } });
  }, 'seneca troca estágio');
  assert.match(stage.json.message, /Sêneca/);
  assert.match(stage.json.message, /contract_ref/);
  assert.match(stage.json.message, /decisao/);
  const athena = await expectForbidden(() => call('POST', '/api/business/events', { ...as('athena'), body: { entity_type: 'deal', entity_id: 'base', kind: 'entrega', summary: 'x' } }), 'athena fora de conteúdo');
  assert.match(athena.json.message, /Athena/);
  assert.match(athena.json.message, /conteudo/);
  const argos = await expectForbidden(() => ACOES['envio em lote de dinheiro']('argos'), 'argos no dinheiro');
  assert.match(argos.json.message, /Argos/);
  assert.match(argos.json.message, /infra/);
  const midas = await expectForbidden(() => ACOES['ajustar monitor']('midas'), 'midas na infra');
  assert.match(midas.json.message, /Midas/);
  assert.match(midas.json.message, /dinheiro/);
});

test('leitura continua livre para qualquer autor (e sem autor) pela chave', async () => {
  const reads = ['/api/business/overview', '/api/business/deals', '/api/business/events', '/api/business/activity',
    '/api/business/money/summary', '/api/business/money/costs', '/api/infra/overview', '/api/infra/monitors'];
  for (const actor of [...ACTORS.filter((a) => a !== 'joao'), undefined]) {
    for (const url of reads) assert.equal((await call('GET', url, { key: API_KEY, actor })).status, 200, `${url} por ${actor}`);
  }
});

test('gravação de agente sem autor continua 400 ACTOR_REQUIRED nos três prefixos', async () => {
  for (const [method, url] of [['POST', '/api/business/clients'], ['POST', '/api/business/money/ingest/midas'], ['POST', '/api/infra/ingest/argos'], ['PATCH', '/api/infra/monitors/servidor:base']]) {
    const res = await call(method, url, { key: API_KEY, body: {} });
    assert.equal(res.status, 400, url);
    assert.equal(res.json.error, 'ACTOR_REQUIRED', url);
  }
});

test('rotas fora dos três prefixos não mudam: agente sem papel no Mission Control grava tarefa', async () => {
  const res = await call('POST', '/api/tasks', { key: API_KEY, actor: 'argos', body: { title: 'Tarefa do Argos' } });
  assert.ok(res.status < 300, res.text.slice(0, 200));
});
