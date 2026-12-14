/**
 * Mission Control, fase 3A: rotas de `/api/business/money` no servidor de verdade (cópia isolada, banco
 * novo, agenda desligada) com duas contas. Envio do Midas (autor, tudo ou nada, idempotência, paralelo,
 * limite, valor confirmado, falha no meio da transação) e as leituras do dinheiro.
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
const INGEST = '/api/business/money/ingest/midas';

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

test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: PASS_A, prefix: 'praxis-dinheiro-' });
  ({ apiDir, base } = api);
});
test.after(() => api?.stop());

const batch = () => ({
  generated_at: '2026-12-10T12:00:00Z',
  deals: [{ slug: 'agente', monthly_cents: 150000, setup_total_cents: 500000, hours_support_month: 4 }],
  receivables: [
    { deal_slug: 'agente', kind: 'implantacao', description: 'Implantação 1/2', amount_cents: 250000, due_on: '2026-11-05', status: 'recebida', received_on: '2026-11-06', method: 'pix', external_ref: 'pay_1' },
    { deal_slug: 'agente', kind: 'mensalidade', amount_cents: 150000, due_on: '2026-12-05', status: 'cobrada', external_ref: 'pay_2' },
    { deal_slug: 'site', kind: 'avulso', amount_cents: 80000, due_on: '2026-12-20', status: 'prevista' },
  ],
  costs: [
    { key: 'vps', name: 'VPS', amount_cents: 10000, cadence: 'mensal', category: 'infra', allocations: [{ deal_slug: 'agente', share_bps: 4000 }, { deal_slug: 'site', share_bps: 3000 }] },
    { key: 'dominio', name: 'Domínio', amount_cents: 120000, cadence: 'anual', category: 'ferramenta' },
  ],
});

test('dinheiro do negócio pela API: envio do Midas, autor, leituras e duas contas', async (t) => {
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'bia.teste', 'Bia'], {
    cwd: apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: PASS_B }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  const A = (await login(PASS_A)).cookie;
  const B = (await login(PASS_B, 'bia.teste')).cookie;
  // Conta criada pelo CLI nasce sem o aceite dos termos (FROZEN 12.10): aceita pela rota real.
  await acceptTermsOver(base, B);
  assert.ok(A && B);
  const midas = { key: API_KEY, actor: 'midas' };
  const raw = new Database(path.join(apiDir, 'praxis.db'), { readonly: true });
  t.after(() => raw.close());
  const rows = () => JSON.stringify(['biz_receivables', 'biz_costs', 'biz_cost_allocations', 'biz_deals', 'biz_events']
    .map((table) => raw.prepare(`SELECT * FROM ${table} ORDER BY id`).all()));
  const count = (table) => raw.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();

  // Cadastro mínimo pela sessão: um cliente e três negócios.
  const client = await call('POST', '/api/business/clients', { cookie: A, body: { slug: 'rede', name: 'Rede Teste', kind: 'empresa', status: 'ativo' } });
  assert.equal(client.status, 201, client.text);
  for (const deal of [
    { slug: 'agente', title: 'Agente', type: 'servico_recorrente', category: 'agente_ia', stage: 'piloto', client_id: 'rede' },
    { slug: 'site', title: 'Site', type: 'projeto', category: 'site', stage: 'operacao', client_id: 'rede' },
    { slug: 'app', title: 'App próprio', type: 'produto_proprio', category: 'software', stage: 'negociacao' },
  ]) assert.equal((await call('POST', '/api/business/deals', { cookie: A, body: deal })).status, 201);

  await t.test('anônimo recebe 401', async () => {
    assert.equal((await call('POST', INGEST, { body: batch() })).status, 401);
  });

  await t.test('autor: sem autor 400 ACTOR_REQUIRED; agente que não é o Midas 403; nada gravado', async () => {
    const before = rows();
    for (const actor of [undefined, '', 'hacker', 'joao']) {
      const res = await call('POST', INGEST, { key: API_KEY, actor, body: batch() });
      assert.equal(res.status, 400, `autor ${actor}`);
      assert.equal(res.json.error, 'ACTOR_REQUIRED');
    }
    for (const actor of ['ana', 'argos', 'alfred']) {
      const res = await call('POST', INGEST, { key: API_KEY, actor, body: batch() });
      assert.equal(res.status, 403, `autor ${actor}`);
      assert.equal(res.json.error, 'actor_forbidden');
      assert.equal(typeof res.json.message, 'string');
    }
    assert.equal(rows(), before);
  });

  await t.test('fração de centavo e rateio acima de 100% recusam o lote com a lista de problemas', async () => {
    const before = rows();
    const fraction = batch();
    fraction.receivables[1].amount_cents = 1500.5;
    const res = await call('POST', INGEST, { ...midas, body: fraction });
    assert.equal(res.status, 400);
    assert.equal(res.json.error, 'invalid_batch');
    assert.deepEqual(res.json.problems.map((p) => [p.list, p.index]), [['receivables', 1]]);
    const over = batch();
    over.costs[0].allocations[1].share_bps = 6001;
    const res2 = await call('POST', INGEST, { ...midas, body: over });
    assert.equal(res2.status, 400);
    assert.deepEqual(res2.json.problems.map((p) => [p.list, p.index]), [['costs', 0]]);
    assert.match(res2.json.problems[0].reason, /100%/);
    assert.equal(rows(), before, 'nada gravado');
  });

  await t.test('lote com um item inválido no ÚLTIMO lugar não grava nada', async () => {
    const before = rows();
    const body = batch();
    body.costs.at(-1).allocations = [{ deal_slug: 'nao-existe', share_bps: 100 }];
    const res = await call('POST', INGEST, { ...midas, body });
    assert.equal(res.status, 400, res.text);
    assert.deepEqual(res.json.problems.map((p) => [p.list, p.index]), [['costs', 1]]);
    assert.equal(rows(), before);
  });

  await t.test('envio feliz e reenvio igual não muda nada', async () => {
    const res = await call('POST', INGEST, { ...midas, body: batch() });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, {
      deals: { updated: 1, unchanged: 0, held: 0 },
      receivables: { created: 3, updated: 0, unchanged: 0 },
      costs: { created: 2, updated: 0, unchanged: 0 },
      held: [],
    });
    const deal = raw.prepare("SELECT monthly_cents, money_source, money_confirmed, revision FROM biz_deals WHERE slug = 'agente'").get();
    assert.deepEqual(deal, { monthly_cents: 150000, money_source: 'midas', money_confirmed: 0, revision: 1 });
    const before = rows();
    const again = await call('POST', INGEST, { ...midas, body: batch() });
    assert.equal(again.status, 200);
    assert.deepEqual([again.json.receivables, again.json.costs, again.json.deals], [
      { created: 0, updated: 0, unchanged: 3 }, { created: 0, updated: 0, unchanged: 2 }, { updated: 0, unchanged: 1, held: 0 },
    ]);
    assert.equal(rows(), before, 'nem updated_at muda');
  });

  await t.test('dois envios iguais em paralelo deixam uma linha por parcela e por custo', async () => {
    const body = { generated_at: '2026-12-10T13:00:00Z', receivables: [], costs: [] };
    for (let i = 0; i < 30; i += 1) body.receivables.push({ deal_slug: 'site', kind: 'mensalidade', amount_cents: 9000, due_on: `2027-${String((i % 12) + 1).padStart(2, '0')}-${String(1 + Math.floor(i / 12)).padStart(2, '0')}`, status: 'prevista' });
    for (let i = 0; i < 5; i += 1) body.costs.push({ key: `paralelo-${i}`, name: `Paralelo ${i}`, amount_cents: 100, cadence: 'mensal', category: 'outro', allocations: [{ deal_slug: 'site', share_bps: 1000 }] });
    const [r1, r2] = await Promise.all([call('POST', INGEST, { ...midas, body }), call('POST', INGEST, { ...midas, body })]);
    assert.equal(r1.status, 200, r1.text);
    assert.equal(r2.status, 200, r2.text);
    assert.equal(r1.json.receivables.created + r2.json.receivables.created, 30);
    assert.equal(r1.json.costs.created + r2.json.costs.created, 5);
    assert.equal(raw.prepare("SELECT COUNT(*) FROM biz_receivables WHERE kind = 'mensalidade' AND amount_cents = 9000").pluck().get(), 30);
    assert.equal(raw.prepare("SELECT COUNT(*) FROM biz_costs WHERE key LIKE 'paralelo-%'").pluck().get(), 5);
    assert.equal(raw.prepare("SELECT COUNT(*) FROM biz_cost_allocations WHERE cost_id IN (SELECT id FROM biz_costs WHERE key LIKE 'paralelo-%')").pluck().get(), 5);
  });

  await t.test('limite exato: 500 parcelas passa; 501 é recusado', async () => {
    const item = (i) => ({ deal_slug: 'app', kind: 'avulso', amount_cents: 100, due_on: '2027-06-01', status: 'prevista', external_ref: `limite-${i}` });
    const before = count('biz_receivables');
    const over = await call('POST', INGEST, { ...midas, body: { generated_at: '2026-12-10T14:00:00Z', receivables: Array.from({ length: 501 }, (_, i) => item(i)) } });
    assert.equal(over.status, 400);
    assert.equal(over.json.error, 'batch_too_large');
    assert.equal(count('biz_receivables'), before);
    const exact = await call('POST', INGEST, { ...midas, body: { generated_at: '2026-12-10T14:00:00Z', receivables: Array.from({ length: 500 }, (_, i) => item(i)) } });
    assert.equal(exact.status, 200, exact.text.slice(0, 300));
    assert.equal(exact.json.receivables.created, 500);
    assert.equal(count('biz_receivables'), before + 500);
  });

  await t.test('valor confirmado pelo João é retido e gera um evento só', async () => {
    const site = (await call('GET', '/api/business/deals/site', { cookie: A })).json.deal;
    const confirm = await call('PATCH', '/api/business/deals/site', { cookie: A, body: { monthly_cents: 90000, money_confirmed: 1, expected_revision: site.revision } });
    assert.equal(confirm.status, 200, confirm.text);
    const body = { generated_at: '2026-12-10T15:00:00Z', deals: [{ slug: 'site', monthly_cents: 95000 }] };
    const res = await call('POST', INGEST, { ...midas, body });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.held, [{ slug: 'site', fields: ['monthly_cents'] }]);
    assert.deepEqual(res.json.deals, { updated: 0, unchanged: 0, held: 1 });
    assert.equal(raw.prepare("SELECT monthly_cents FROM biz_deals WHERE slug = 'site'").pluck().get(), 90000);
    const heldEvents = () => raw.prepare("SELECT payload_json FROM biz_events WHERE entity_id = ? AND kind = 'dinheiro' AND summary LIKE '%diferente do confirmado%'").pluck().all(site.id);
    assert.equal(heldEvents().length, 1);
    assert.deepEqual(JSON.parse(heldEvents()[0]), { held: true, fields: ['monthly_cents'], proposed: { monthly_cents: 95000 } });
    assert.equal((await call('POST', INGEST, { ...midas, body })).status, 200);
    assert.equal(heldEvents().length, 1, 'reenvio da mesma proposta não repete o evento');
  });

  await t.test('a sessão do João também envia (autor joao)', async () => {
    const res = await call('POST', INGEST, { cookie: A, actor: 'argos', body: { generated_at: '2026-12-10T16:00:00Z', costs: [{ key: 'sessao', name: 'Pela sessão', amount_cents: null, cadence: 'mensal', category: 'outro' }] } });
    assert.equal(res.status, 200, res.text);
    assert.equal(raw.prepare("SELECT source FROM biz_costs WHERE key = 'sessao'").pluck().get(), 'joao');
  });

  await t.test('falha no meio da transação: nada fica gravado (gatilho do SQLite criado pelo teste)', async () => {
    const rw = new Database(path.join(apiDir, 'praxis.db'));
    t.after(() => { if (rw.open) rw.close(); });
    rw.exec("CREATE TRIGGER teste_falha_rateio BEFORE INSERT ON biz_cost_allocations BEGIN SELECT RAISE(ABORT, 'falha de teste no rateio'); END;");
    const before = rows();
    try {
      const body = {
        generated_at: '2026-12-10T17:00:00Z',
        deals: [{ slug: 'agente', monthly_cents: 160000 }],
        receivables: [{ deal_slug: 'agente', kind: 'mensalidade', amount_cents: 160000, due_on: '2027-02-05', status: 'prevista', external_ref: 'pay_gatilho' }],
        costs: [{ key: 'gatilho', name: 'Gatilho', amount_cents: 500, cadence: 'mensal', category: 'ia', allocations: [{ deal_slug: 'agente', share_bps: 10000 }] }],
      };
      const res = await call('POST', INGEST, { ...midas, body });
      assert.equal(res.status, 500);
      assert.equal(res.json.error, 'internal_error');
      assert.equal(res.text.includes('falha de teste'), false, 'mensagem interna não vaza');
      assert.equal(rows(), before, 'parcela, custo, negócio e evento desfeitos juntos');
    } finally {
      rw.exec('DROP TRIGGER teste_falha_rateio');
      rw.close();
    }
  });

  await t.test('leituras: anônimo 401; chave de agente lê sem autor', async () => {
    for (const url of ['/api/business/money/summary', '/api/business/money/receivables', '/api/business/money/costs']) {
      assert.equal((await call('GET', url)).status, 401, url);
      assert.equal((await call('GET', url, { key: API_KEY })).status, 200, url);
    }
    assert.equal((await call('PUT', '/api/business/money/costs/vps/allocations', { body: { allocations: [] } })).status, 401);
  });

  await t.test('resumo do mês: centavos inteiros, mês inválido é 400', async () => {
    const res = await call('GET', '/api/business/money/summary?month=2026-11', { cookie: A });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.month, '2026-11');
    assert.equal(res.json.received_cents, 250000, 'implantação recebida em 06/11');
    assert.equal(res.json.costs_missing, 1, 'o custo sem valor gravado pela sessão');
    assert.equal(res.json.result_cents, null, 'custo sem dado deixa o resultado sem dado');
    for (const [key, value] of Object.entries(res.json)) {
      if (key.endsWith('_cents')) assert.ok(value === null || Number.isSafeInteger(value), `${key}: ${value}`);
    }
    const margin = res.json.margins.find((m) => m.deal.slug === 'agente');
    assert.deepEqual([margin.monthly_cents, margin.allocated_cost_cents, margin.margin_cents], [150000, 4000, 146000]);
    const bad = await call('GET', '/api/business/money/summary?month=11-2026', { cookie: A });
    assert.equal(bad.status, 400);
    assert.deepEqual(Object.keys(bad.json).sort(), ['error', 'message']);
    assert.equal(bad.json.error, 'invalid_month');
  });

  await t.test('parcelas: filtros, atraso calculado e negócio e cliente resumidos', async () => {
    const agente = await call('GET', '/api/business/money/receivables?deal=agente', { cookie: A });
    assert.equal(agente.status, 200, agente.text);
    assert.ok(agente.json.length >= 2);
    assert.ok(agente.json.every((r) => r.deal.slug === 'agente' && r.client.slug === 'rede' && typeof r.overdue === 'boolean'));
    const recebidas = (await call('GET', '/api/business/money/receivables?status=recebida&from=2026-11-01&to=2026-11-30', { cookie: A })).json;
    assert.deepEqual(recebidas.map((r) => r.external_ref), ['pay_1']);
    assert.deepEqual((await call('GET', '/api/business/money/receivables?deal=nao-existe', { cookie: A })).json, []);
    assert.equal((await call('GET', '/api/business/money/receivables?status=paga', { cookie: A })).json.error, 'invalid_status');
  });

  await t.test('custos e troca do rateio: sessão e Midas trocam; outro agente 403; acima de 100% recusado', async () => {
    const costs = (await call('GET', '/api/business/money/costs', { cookie: A })).json;
    const vps = costs.find((c) => c.key === 'vps');
    assert.deepEqual([vps.month_cents, vps.allocated_cents, vps.unallocated_cents], [10000, 7000, 3000]);
    assert.deepEqual(vps.allocations.map((a) => [a.deal.slug, a.share_bps]), [['agente', 4000], ['site', 3000]]);
    const url = '/api/business/money/costs/vps/allocations';
    const body = { allocations: [{ deal: 'site', share_bps: 5000 }] };
    assert.equal((await call('PUT', url, { key: API_KEY, body })).json.error, 'ACTOR_REQUIRED');
    assert.equal((await call('PUT', url, { key: API_KEY, actor: 'ana', body })).status, 403);
    const over = await call('PUT', url, { cookie: A, body: { allocations: [{ deal: 'site', share_bps: 6000 }, { deal: 'agente', share_bps: 4001 }] } });
    assert.equal(over.status, 400);
    assert.equal(over.json.error, 'allocation_over_full');
    assert.equal((await call('PUT', '/api/business/money/costs/nao-existe/allocations', { cookie: A, body })).status, 404);
    const bySession = await call('PUT', url, { cookie: A, body });
    assert.equal(bySession.status, 200, bySession.text);
    assert.deepEqual(bySession.json.allocations.map((a) => [a.deal.slug, a.share_bps]), [['site', 5000]]);
    assert.equal(bySession.json.unallocated_cents, 5000);
    const byMidas = await call('PUT', `/api/business/money/costs/${vps.id}/allocations`, { ...midas, body: { allocations: [] } });
    assert.equal(byMidas.status, 200, byMidas.text);
    assert.deepEqual(byMidas.json.allocations, []);
    assert.equal(raw.prepare('SELECT COUNT(*) FROM biz_cost_allocations WHERE cost_id = ?').pluck().get(vps.id), 0);
  });

  await t.test('segunda conta vê tudo vazio e não alcança a primeira', async () => {
    const summary = (await call('GET', '/api/business/money/summary?month=2026-12', { cookie: B })).json;
    assert.deepEqual([summary.received_cents, summary.receivable_cents, summary.costs_count, summary.result_cents, summary.margins, summary.concentration],
      [0, 0, 0, null, [], []]);
    assert.deepEqual((await call('GET', '/api/business/money/receivables', { cookie: B })).json, []);
    assert.deepEqual((await call('GET', '/api/business/money/costs', { cookie: B })).json, []);
    assert.equal((await call('PUT', '/api/business/money/costs/vps/allocations', { cookie: B, body: { allocations: [] } })).status, 404);
    const res = await call('POST', INGEST, { cookie: B, body: batch() });
    assert.equal(res.status, 400, 'os negócios da primeira conta não existem na segunda');
    assert.ok(res.json.problems.some((p) => p.reason.includes('agente')));
  });

  await t.test('receita recorrente: produto próprio sem mensalidade não falta; negócio de cliente sem mensalidade falta', async () => {
    const mrr = async () => {
      const res = await call('GET', '/api/business/money/summary?month=2026-12', { cookie: B });
      assert.equal(res.status, 200, res.text);
      return [res.json.mrr_cents, res.json.mrr_missing];
    };
    const deal = async (body) => {
      const res = await call('POST', '/api/business/deals', { cookie: B, body });
      assert.equal(res.status, 201, res.text);
      return res.json;
    };
    const own = await deal({ slug: 'catalogo-b', title: 'Catálogo', type: 'produto_proprio', category: 'software', stage: 'operacao' });
    await deal({ slug: 'encarte-b', title: 'Encarte', type: 'produto_proprio', category: 'software', stage: 'operacao' });
    assert.deepEqual(await mrr(), [0, 0], 'só produto próprio sem mensalidade: zero de verdade, nunca null');

    const withFee = await call('PATCH', `/api/business/deals/${own.id}`, { cookie: B, body: { monthly_cents: 4900, expected_revision: own.revision } });
    assert.equal(withFee.status, 200, withFee.text);
    assert.deepEqual(await mrr(), [4900, 0], 'produto próprio com mensalidade soma');

    const cliente = await call('POST', '/api/business/clients', { cookie: B, body: { slug: 'cliente-b', name: 'Cliente B', kind: 'empresa', status: 'ativo' } });
    assert.equal(cliente.status, 201, cliente.text);
    await deal({ slug: 'servico-b', title: 'Serviço', type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao', client_id: 'cliente-b' });
    assert.deepEqual(await mrr(), [null, 1], 'negócio de cliente sem mensalidade: sem dado com o contador');
  });
});
