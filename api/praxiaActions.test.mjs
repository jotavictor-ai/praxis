/**
 * Fase 5 · unidade 3 (FROZEN 2.2 com 8.1, 8.2, 8.4 e 8.6 do Argos): política de ações da praxIA e confirmação.
 * - Mesmas ferramentas e esquemas do MCP, no escopo de dados de quem pediu.
 * - Leitura executa; criação da própria pessoa só direto com intenção de registro e no máximo 3 por pedido;
 *   o resto vira pendência (10 min, action_id de 128 bits) que SÓ a sessão web da pessoa confirma.
 * - Chave dos agentes nunca recebe pendência (blocked, confirmar no app) e o confirm dela é 403 needs_session.
 * - Cartão (label, summary, link) montado pelo servidor com o dado atual do banco; link sempre interno.
 * - Confirm: retirada síncrona antes de qualquer await (uso único sem corrida) e reconferência de sessão, conta,
 *   termos e plano; falhou → blocked, nada escrito.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSessionFromRequest } from './praxisAuth.js';
import { createPendingActions, createPraxiaActions, isInternalLink } from './lib/praxiaActions.js';
import { registerPraxiaChatRoutes } from './routes/praxiaChat.js';
import { TERMS_VERSION } from './lib/legal.js';
import { bootServer, copyApi, httpCall } from './test-support/praxiaServer.mjs';
import { buildPraxiaChatApp, CHAT_API_KEY, CHAT_TODAY } from './test-support/praxiaChatApp.mjs';

const MIN = 60 * 1000;

test('pendências: id de 128 bits, uso único, presa à conta e à sessão, validade de 10 min', () => {
  let now = 1_000_000;
  const pending = createPendingActions({ now: () => now });
  const a = pending.propose({ owner: 'u-a', sessionKey: 's1', tool: 'praxis.tasks.set_status', args: { id: 't1', status: 'completed' }, card: { label: 'x', summary: 'y' } });
  assert.match(a.action_id, /^[0-9a-f]{32}$/);
  assert.equal(a.expires_at, new Date(now + 10 * MIN).toISOString());
  const b = pending.propose({ owner: 'u-a', sessionKey: 's1', tool: 'praxis.tasks.set_status', args: { id: 't2', status: 'completed' }, card: {} });
  assert.notEqual(a.action_id, b.action_id);
  assert.equal(pending.take(a.action_id, { owner: 'u-b', sessionKey: 's1' }), null, 'outra conta não pega');
  assert.equal(pending.take(a.action_id, { owner: 'u-a', sessionKey: 's2' }), null, 'outra sessão não pega');
  const taken = pending.take(a.action_id, { owner: 'u-a', sessionKey: 's1' });
  assert.deepEqual(taken.args, { id: 't1', status: 'completed' });
  assert.equal(pending.take(a.action_id, { owner: 'u-a', sessionKey: 's1' }), null, 'uso único');
  now += 10 * MIN + 1;
  assert.equal(pending.take(b.action_id, { owner: 'u-a', sessionKey: 's1' }), null, 'vencida');
  assert.equal(pending.size(), 0, 'vencida sai do mapa');
});

test('pendências: teto de 20 por conta expulsa a mais antiga da mesma conta; teto de 200 nunca expulsa outra conta', () => {
  const pending = createPendingActions({ now: () => 5 });
  const first = pending.propose({ owner: 'u-a', sessionKey: 's', tool: 't', args: { n: 0 }, card: {} });
  for (let i = 1; i < 21; i += 1) pending.propose({ owner: 'u-a', sessionKey: 's', tool: 't', args: { n: i }, card: {} });
  assert.equal(pending.sizeFor('u-a'), 20);
  assert.equal(pending.take(first.action_id, { owner: 'u-a', sessionKey: 's' }), null, 'a mais antiga saiu');
  for (let owner = 1; owner < 10; owner += 1) {
    const count = owner === 9 ? 19 : 20;
    for (let i = 0; i < count; i += 1) pending.propose({ owner: `u-${owner}`, sessionKey: 's', tool: 't', args: { n: i }, card: {} });
  }
  assert.equal(pending.size(), 199);
  assert.ok(pending.propose({ owner: 'u-novo', sessionKey: 's', tool: 't', args: {}, card: {} }));
  assert.equal(pending.propose({ owner: 'u-outro', sessionKey: 's', tool: 't', args: {}, card: {} }), null, 'cheio: recusa em vez de expulsar outra conta');
  assert.equal(pending.size(), 200);
  for (let owner = 1; owner < 9; owner += 1) assert.equal(pending.sizeFor(`u-${owner}`), 20);
  assert.equal(pending.sizeFor('u-a'), 20);
  assert.ok(pending.propose({ owner: 'u-1', sessionKey: 's', tool: 't', args: { n: 99 }, card: {} }), 'a própria conta cheia ainda propõe (expulsa a sua)');
});

test('link do cartão: só caminho interno', () => {
  for (const ok of ['/tarefas', '/habitos', '/assinatura', '/negocios?aba=clientes']) assert.equal(isInternalLink(ok), true, ok);
  for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '/\\evil', '', null, '/a b', 'tarefas']) {
    assert.equal(isInternalLink(bad), false, String(bad));
  }
});

async function setup(t, { now } = {}) {
  let actions;
  const app = await buildPraxiaChatApp(t, {
    now,
    mount: (express, deps) => {
      const pending = createPendingActions({ now: deps.now });
      actions = createPraxiaActions({ ...deps, pending });
      // Só do teste: chama a política como a conversa chamaria, com o req real (auth e portão de verdade).
      express.post('/api/__teste/praxia-tool', async (req, res) => res.json(await actions.run(req, req.body)));
      registerPraxiaChatRoutes(express, { ...deps, actions, geminiApiKey: '' });
    },
  });
  staleReq.db = app.controlDb;
  const owner = app.cookieFor('u-owner');
  const bia = app.cookieFor('u-bia');
  const tool = (auth, name, args, extra = {}) => app.call('POST', '/api/__teste/praxia-tool', { ...auth, body: { name, args, ...extra } });
  const confirm = (auth, action_id, decision = 'confirm') => app.call('POST', '/api/praxia/chat', { ...auth, body: { confirm: { action_id, decision } } });
  const ownerTask = async (title, extra = {}) => app.as('u-owner', async () => (await app.services.tasks.create({ title, date: CHAT_TODAY, ...extra })).body);
  const taskStatus = (id) => app.as('u-owner', async () => (await app.services.tasks.get(id)).body.status);
  return { app, owner, bia, tool, confirm, ownerTask, taskStatus, actions: () => actions };
}

/** Pedido "parado no tempo": a auth de quando entrou, para a reconferência ler o banco de agora. */
async function staleReq(cookie, owner = 'legacy') {
  const db = staleReq.db;
  const session = getSessionFromRequest(db, { headers: { cookie } });
  return {
    praxisAuth: { type: 'session', session_id: session.session_id, user: { id: session.user_id, legacy_owner: Boolean(session.legacy_owner), is_demo: false } },
    praxisOwner: owner,
  };
}

test('leitura executa sem cartão; criação com intenção de registro executa (done, link interno); sem registro vira pendência', async (t) => {
  const { app, owner, tool } = await setup(t);
  const read = await tool({ cookie: owner }, 'praxis.tasks.list', {});
  assert.equal(read.json.status, 'done');
  assert.equal(read.json.kind, 'read');
  assert.ok(read.json.result, 'o resultado volta para o modelo');

  const created = await tool({ cookie: owner }, 'praxis.tasks.create', { title: 'Comprar pão', date: CHAT_TODAY }, { register: true, directCount: 0 });
  assert.equal(created.json.status, 'done');
  assert.equal(created.json.link, '/tarefas');
  assert.equal(created.json.summary, 'Tarefa criada: “Comprar pão” (15/12).');
  assert.equal(created.json.action_id, undefined);
  const titles = await app.as('u-owner', async () => (await app.services.tasks.list({})).map((t2) => t2.title));
  assert.ok(titles.includes('Comprar pão'));

  const proposed = await tool({ cookie: owner }, 'praxis.tasks.create', { title: 'Sem registro' }, { register: false, directCount: 0 });
  assert.equal(proposed.json.status, 'pending');
  assert.match(proposed.json.action_id, /^[0-9a-f]{32}$/);
  assert.equal(proposed.json.summary, 'Criar a tarefa “Sem registro”.');
  const after = await app.as('u-owner', async () => (await app.services.tasks.list({})).map((t2) => t2.title));
  assert.ok(!after.includes('Sem registro'), 'nada escrito antes de confirmar');

  const fourth = await tool({ cookie: owner }, 'praxis.purchases.add', { title: 'Café' }, { register: true, directCount: 3 });
  assert.equal(fourth.json.status, 'pending', 'no máximo 3 escritas diretas por pedido (8.7)');
});

test('hábito: hoje com registro executa; outra data vira pendência com o nome do hábito lido do banco', async (t) => {
  const { app, owner, tool } = await setup(t);
  await app.as('u-owner', () => app.tenant.db.prepare("INSERT INTO habits (id, title, frequency, status, kind, tracking_mode) VALUES ('h-med', 'Meditar', 'daily', 'active', 'simple', 'check')").run());
  const today = await tool({ cookie: owner }, 'praxis.habits.log', { habit_id: 'h-med', date: CHAT_TODAY, outcome: 'done' }, { register: true, directCount: 0 });
  assert.equal(today.json.status, 'done');
  assert.equal(today.json.link, '/habitos');
  const past = await tool({ cookie: owner }, 'praxis.habits.log', { habit_id: 'h-med', date: '2026-12-12', outcome: 'skipped' }, { register: true, directCount: 0 });
  assert.equal(past.json.status, 'pending');
  assert.equal(past.json.summary, 'Marcar “Meditar” como não rolou em 12/12.');
});

test('8.2: conclusão vira pendência com o título lido do banco pelo id; id inexistente falha sem pendência', async (t) => {
  const { owner, tool, ownerTask, taskStatus } = await setup(t);
  const task = await ownerTask('Enviar relatório');
  const res = await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' }, { register: true });
  assert.equal(res.json.status, 'pending', JSON.stringify(res.json));
  assert.equal(res.json.label, 'Concluir tarefa');
  assert.equal(res.json.summary, 'Concluir a tarefa “Enviar relatório”.');
  assert.equal(res.json.link, '/tarefas');
  assert.equal(await taskStatus(task.id), 'pending');
  const missing = await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: 'nao-existe', status: 'completed' });
  assert.equal(missing.json.status, 'failed');
  assert.equal(missing.json.action_id, undefined);
});

test('8.1: pela chave dos agentes, a escrita que seria pendência volta blocked, sem action_id; confirm é 403 needs_session', async (t) => {
  const { owner, tool, confirm, ownerTask } = await setup(t);
  const task = await ownerTask('Tarefa da chave');
  const viaKey = await tool({ key: CHAT_API_KEY }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' });
  assert.equal(viaKey.json.status, 'blocked');
  assert.equal(viaKey.json.action_id, undefined);
  assert.match(viaKey.json.reason, /Confirme no app/);
  assert.equal(viaKey.json.link, '/tarefas');
  const denied = await confirm({ key: CHAT_API_KEY }, 'a'.repeat(32));
  assert.deepEqual([denied.status, denied.json.code], [403, 'needs_session']);
  // A mesma escrita pela sessão do titular fica pendente e confirma.
  const viaSession = await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' });
  assert.equal(viaSession.json.status, 'pending');
  const done = await confirm({ cookie: owner }, viaSession.json.action_id);
  assert.equal(done.status, 200);
  assert.equal(done.json.actions[0].status, 'done');
});

test('confirmar executa exatamente os argumentos guardados, uma vez; segunda vez 404; cancelar descarta', async (t) => {
  const { owner, tool, confirm, ownerTask, taskStatus } = await setup(t);
  const task = await ownerTask('Pagar boleto');
  const p = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' })).json;
  const ok = await confirm({ cookie: owner }, p.action_id);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.route, 'confirm');
  assert.equal(ok.json.actions[0].status, 'done');
  assert.equal(ok.json.actions[0].summary, 'Concluir a tarefa “Pagar boleto”.');
  assert.equal(ok.json.actions[0].action_id, undefined, 'resposta do confirm não traz action_id');
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.ok(ok.json.usage && 'used_today' in ok.json.usage);
  assert.equal(await taskStatus(task.id), 'completed');
  const again = await confirm({ cookie: owner }, p.action_id);
  assert.deepEqual([again.status, again.json.code], [404, 'action_not_found']);

  const other = await ownerTask('Ler capítulo');
  const q = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: other.id, status: 'completed' })).json;
  const canceled = await confirm({ cookie: owner }, q.action_id, 'cancel');
  assert.equal(canceled.json.actions[0].status, 'canceled');
  assert.equal((await confirm({ cookie: owner }, q.action_id)).status, 404);
  assert.equal(await taskStatus(other.id), 'pending', 'cancelada não escreve');
});

test('ação de outra conta ou de outra sessão: 404 e a pendência segue de quem propôs', async (t) => {
  const { app, owner, bia, tool, confirm, ownerTask, taskStatus } = await setup(t);
  const task = await ownerTask('Só do titular');
  const p = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' })).json;
  assert.equal((await confirm({ cookie: bia }, p.action_id)).status, 404);
  const otherSession = app.cookieFor('u-owner');
  assert.equal((await confirm({ cookie: otherSession }, p.action_id)).status, 404);
  assert.equal(await taskStatus(task.id), 'pending');
  assert.equal((await confirm({ cookie: owner }, p.action_id)).json.actions[0].status, 'done');
});

test('pendência vencida (mais de 10 min): 404 e nada escrito', async (t) => {
  let now = Date.parse('2026-12-15T12:00:00Z');
  const { owner, tool, confirm, ownerTask, taskStatus } = await setup(t, { now: () => now });
  const task = await ownerTask('Vence logo');
  const p = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' })).json;
  assert.equal(p.expires_at, new Date(now + 10 * MIN).toISOString());
  now += 10 * MIN + 1000;
  assert.equal((await confirm({ cookie: owner }, p.action_id)).status, 404);
  assert.equal(await taskStatus(task.id), 'pending');
});

test('8.4: dois confirm em paralelo dão um done e um 404 (retirada síncrona)', async (t) => {
  const { owner, tool, confirm, ownerTask, taskStatus, actions } = await setup(t);
  const task = await ownerTask('Corrida');
  const p = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' })).json;
  const results = await Promise.all([confirm({ cookie: owner }, p.action_id), confirm({ cookie: owner }, p.action_id), confirm({ cookie: owner }, p.action_id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 404, 404]);
  assert.equal(await taskStatus(task.id), 'completed');
  // No mesmo tique, sem rede no meio: a segunda chamada já não acha a pendência.
  const other = await ownerTask('Corrida 2');
  const q = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: other.id, status: 'completed' })).json;
  const req = await staleReq(owner);
  const [first, second] = await Promise.all([actions().confirm(req, { action_id: q.action_id, decision: 'confirm' }), actions().confirm(req, { action_id: q.action_id, decision: 'confirm' })]);
  assert.deepEqual([first?.status, second], ['done', null]);
});

test('8.4: conta rebaixada entre propor e confirmar → blocked e nada escrito; com o plano, confirma', async (t) => {
  const { app, bia, tool, confirm } = await setup(t);
  app.setEnforcement(true);
  app.setPlan('u-bia', 'business');
  await app.as('u-bia', () => {
    app.tenant.db.prepare("INSERT INTO biz_clients (id, slug, name, kind, status, created_date, updated_date) VALUES ('cli-1', 'rede-alfa', 'Rede Alfa', 'empresa', 'ativo', '2026-12-01', '2026-12-11')").run();
  });
  const events = () => app.as('u-bia', () => app.tenant.db.prepare('SELECT count(*) FROM biz_events').pluck().get());
  const args = { entity_type: 'client', entity_id: 'cli-1', kind: 'nota', summary: 'Ligou pedindo proposta' };
  const p = (await tool({ cookie: bia }, 'praxis.business.events.create', args)).json;
  assert.equal(p.status, 'pending');
  assert.equal(p.summary, 'Registrar nota em “Rede Alfa”: “Ligou pedindo proposta”.');
  app.setPlan('u-bia', 'free');
  const blocked = await confirm({ cookie: bia }, p.action_id);
  assert.equal(blocked.status, 200);
  assert.equal(blocked.json.actions[0].status, 'blocked');
  assert.equal(blocked.json.actions[0].link, '/assinatura');
  assert.equal(await events(), 0);
  assert.equal((await confirm({ cookie: bia }, p.action_id)).status, 404, 'a pendência foi gasta');

  app.setPlan('u-bia', 'business');
  const q = (await tool({ cookie: bia }, 'praxis.business.events.create', args)).json;
  assert.equal((await confirm({ cookie: bia }, q.action_id)).json.actions[0].status, 'done');
  assert.equal(await events(), 1);
});

test('8.4: depois da retirada, reconfere sessão, conta em exclusão, termos e plano; falhou → blocked e nada escrito', async (t) => {
  const { app, owner, bia, tool, ownerTask, taskStatus, actions } = await setup(t);
  const propose = async (cookie, title, who) => {
    const task = await app.as(who, async () => (await app.services.tasks.create({ title, date: CHAT_TODAY })).body);
    const p = (await tool({ cookie }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' })).json;
    return { task, p, req: await staleReq(cookie, who === 'u-owner' ? 'legacy' : who) };
  };
  const statusOf = (who, id) => app.as(who, async () => (await app.services.tasks.get(id)).body.status);

  // Sessão revogada entre o pedido entrar e a execução.
  const a = await propose(owner, 'Sessão some', 'u-owner');
  app.controlDb.prepare('DELETE FROM praxis_sessions WHERE id = ?').run(a.req.praxisAuth.session_id);
  assert.equal((await actions().confirm(a.req, { action_id: a.p.action_id, decision: 'confirm' })).status, 'blocked');
  assert.equal(await statusOf('u-owner', a.task.id), 'pending');

  // Conta entrando em exclusão.
  const b = await propose(bia, 'Conta saindo', 'u-bia');
  app.accountActivity.markDeleting('u-bia');
  assert.equal((await actions().confirm(b.req, { action_id: b.p.action_id, decision: 'confirm' })).status, 'blocked');
  app.accountActivity.unmark('u-bia');
  assert.equal(await statusOf('u-bia', b.task.id), 'pending');

  // Termos novos ainda não aceitos.
  const c = await propose(bia, 'Termos mudaram', 'u-bia');
  app.controlDb.prepare("UPDATE praxis_users SET terms_version = 'antiga' WHERE id = 'u-bia'").run();
  assert.equal((await actions().confirm(c.req, { action_id: c.p.action_id, decision: 'confirm' })).status, 'blocked');
  app.controlDb.prepare('UPDATE praxis_users SET terms_version = ? WHERE id = ?').run(TERMS_VERSION, 'u-bia');
  assert.equal(await statusOf('u-bia', c.task.id), 'pending');

  // Plano: o pedido entrou com o direito (praxisAccess antigo), o banco já diz plano menor.
  app.setEnforcement(true);
  app.setPlan('u-bia', 'business');
  await app.as('u-bia', () => app.tenant.db.prepare("INSERT INTO biz_clients (id, slug, name, kind, status, created_date, updated_date) VALUES ('cli-9', 'rede-beta', 'Rede Beta', 'empresa', 'ativo', '2026-12-01', '2026-12-11')").run());
  const d = (await tool({ cookie: bia }, 'praxis.business.events.create', { entity_type: 'client', entity_id: 'cli-9', kind: 'nota', summary: 'x' })).json;
  assert.equal(d.status, 'pending');
  const dReq = await staleReq(bia, 'u-bia');
  dReq.praxisAccess = { entitlements: ['business'], read_only: [] };
  app.setPlan('u-bia', 'free');
  const blocked = await actions().confirm(dReq, { action_id: d.action_id, decision: 'confirm' });
  assert.deepEqual([blocked.status, blocked.link], ['blocked', '/assinatura']);
  assert.equal(await app.as('u-bia', () => app.tenant.db.prepare('SELECT count(*) FROM biz_events').pluck().get()), 0);
  void ownerTask; void taskStatus;
});

test('invioláveis e ferramenta desconhecida ou com argumento inválido: nada executa', async (t) => {
  const { app, owner, tool } = await setup(t);
  const never = await tool({ cookie: owner }, 'content.review', { id: 'x' });
  assert.equal(never.json.status, 'blocked');
  assert.equal(never.json.link, '/conteudo');
  for (const [name, path] of [['crm.dispatch.real', '/crm'], ['business.deal.confirm', '/negocios'], ['ops.export', '/configuracoes'], ['finance.budgets.remove', '/financas']]) {
    assert.equal((await tool({ cookie: owner }, name, {})).json.link, path, name);
  }
  assert.equal((await tool({ cookie: owner }, 'praxis.confirm', { action_id: 'x' })).json.status, 'failed', 'não existe ferramenta de confirmar (8.6)');
  const invalid = await tool({ cookie: owner }, 'praxis.tasks.create', { title: '' }, { register: true });
  assert.equal(invalid.json.status, 'failed');
  const extra = await tool({ cookie: owner }, 'praxis.tasks.create', { title: 'x', owner: 'u-bia' }, { register: true });
  assert.equal(extra.json.status, 'failed', 'esquema estrito do MCP');
  const count = await app.as('u-owner', async () => (await app.services.tasks.list({})).length);
  assert.equal(count, 0);
});

test('direito do plano: ferramenta de negócios blocked com /assinatura quando enforced; liberada sem; governança só do titular', async (t) => {
  const { app, bia, owner, tool } = await setup(t);
  await app.as('u-bia', () => app.tenant.db.prepare("INSERT INTO biz_clients (id, slug, name, kind, status, created_date, updated_date) VALUES ('cli-1', 'rede-alfa', 'Rede Alfa', 'empresa', 'ativo', '2026-12-01', '2026-12-11')").run());
  const args = { entity_type: 'client', entity_id: 'cli-1', kind: 'nota', summary: 'x' };
  assert.equal((await tool({ cookie: bia }, 'praxis.business.events.create', args)).json.status, 'pending', 'sem enforcement, libera');
  app.setEnforcement(true);
  app.setPlan('u-bia', 'free');
  const blocked = await tool({ cookie: bia }, 'praxis.business.events.create', args);
  assert.equal(blocked.json.status, 'blocked');
  assert.equal(blocked.json.link, '/assinatura');
  assert.equal((await tool({ cookie: bia }, 'praxis.business.overview', {})).json.status, 'blocked', 'leitura também precisa do direito');
  assert.equal((await tool({ cookie: owner }, 'praxis.business.overview', {})).json.status, 'done', 'titular nunca barrado pelo plano');
  assert.equal((await tool({ cookie: bia }, 'praxis.governance.status', {})).json.status, 'blocked', 'governança só do titular');
});

test('8.6: o que volta para o modelo nunca leva action_id', async (t) => {
  const { owner, tool, ownerTask, actions } = await setup(t);
  const task = await ownerTask('Ver modelo');
  const p = (await tool({ cookie: owner }, 'praxis.tasks.set_status', { id: task.id, status: 'completed' })).json;
  const forModel = actions().forModel(p);
  assert.equal(JSON.stringify(forModel).includes(p.action_id), false);
  assert.equal(forModel.status, 'pending');
  assert.ok(forModel.summary);
});

test('pedido inválido: 400 invalid_message', async (t) => {
  const { owner, app } = await setup(t);
  for (const body of [{}, { message: '' }, { message: 'x'.repeat(1001) }, { message: 1 }, { confirm: { action_id: 'x', decision: 'talvez' } },
    { confirm: 'x' }, { message: 'oi', history: 'x' }, { message: 'oi', history: Array(9).fill({ role: 'user', text: 'a' }) },
    { message: 'oi', history: [{ role: 'system', text: 'a' }] }, { message: 'oi', history: [{ role: 'user', text: 'x'.repeat(2001) }] }]) {
    const res = await app.call('POST', '/api/praxia/chat', { cookie: owner, body });
    assert.deepEqual([res.status, res.json?.code], [400, 'invalid_message'], JSON.stringify(body).slice(0, 80));
  }
});

test('server.js de verdade: rota montada; chave → confirm 403 needs_session; local sem chave do modelo; conversa → 503 ai_unavailable', async (t) => {
  const copy = copyApi('praxis-f5-acoes-');
  t.after(() => copy.remove());
  const password = 'senha-do-teste-f5';
  const apiKey = 'chave-teste-f5-acoes';
  const server = await bootServer(copy.apiDir, { password, apiKey });
  try {
    const login = await httpCall(server.base, 'POST', '/api/auth/login', { body: { password } });
    assert.equal(login.status, 200, login.text);
    const viaKey = await httpCall(server.base, 'POST', '/api/praxia/chat', { key: apiKey, body: { confirm: { action_id: 'f'.repeat(32), decision: 'confirm' } } });
    assert.deepEqual([viaKey.status, viaKey.json.code], [403, 'needs_session']);
    const unknown = await httpCall(server.base, 'POST', '/api/praxia/chat', { cookie: login.cookie, body: { confirm: { action_id: 'f'.repeat(32), decision: 'confirm' } } });
    assert.deepEqual([unknown.status, unknown.json.code], [404, 'action_not_found']);
    const local = await httpCall(server.base, 'POST', '/api/praxia/chat', { cookie: login.cookie, body: { message: 'o que tenho hoje?' } });
    assert.equal(local.status, 200, local.text);
    assert.equal(local.json.route, 'local');
    const chat = await httpCall(server.base, 'POST', '/api/praxia/chat', { cookie: login.cookie, body: { message: 'me conta uma ideia para o fim de semana' } });
    assert.deepEqual([chat.status, chat.json.code], [503, 'ai_unavailable']);
  } finally {
    await server.stop();
  }
});
