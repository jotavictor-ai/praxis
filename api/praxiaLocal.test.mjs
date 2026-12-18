/**
 * Fase 5 · unidade 2 (FROZEN 2.1, princípio 4): respostas locais da praxIA, montadas pelo servidor com as mesmas
 * leituras do MCP e do /ask (sem SQL novo), sem modelo e sem cota. Sem dado → frase honesta, nunca zero inventado.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { answerLocal } from './lib/praxiaLocal.js';
import { LOCAL_INTENTS } from './lib/praxiaRouter.js';
import { buildPraxiaChatApp, CHAT_TODAY } from './test-support/praxiaChatApp.mjs';

async function seedOwner(app) {
  await app.as('u-owner', async () => {
    await app.services.tasks.create({ title: 'Ligar pro banco', date: CHAT_TODAY, time: '09:00' });
    await app.services.tasks.create({ title: 'Revisar contrato', date: CHAT_TODAY });
    await app.services.tasks.create({ title: 'Pagar IPTU', date: '2026-12-10' });
    app.tenant.db.prepare("INSERT INTO habits (id, title, frequency, status, kind, tracking_mode) VALUES ('h-med', 'Meditar', 'daily', 'active', 'simple', 'check')").run();
    app.tenant.db.prepare("INSERT INTO goals (id, title, deadline, manual_progress, status) VALUES ('g-1', 'Correr 10 km', '2027-03-01', 40, 'active')").run();
  });
}

const ctx = (app) => ({ services: app.services, insights: app.insights, today: CHAT_TODAY });

test('hoje: tarefas do dia, atrasadas e hábitos em aberto da própria conta; outra conta não vê nada disso', async (t) => {
  const app = await buildPraxiaChatApp(t);
  await seedOwner(app);
  const owner = await app.as('u-owner', () => answerLocal('hoje', ctx(app)));
  assert.match(owner.reply, /2 tarefas/);
  assert.match(owner.reply, /Ligar pro banco/);
  assert.match(owner.reply, /Revisar contrato/);
  assert.match(owner.reply, /1 atrasada/);
  assert.match(owner.reply, /Meditar/);
  assert.deepEqual(owner.facts, { date: CHAT_TODAY, tasks_today: 2, tasks_open_today: 2, overdue: 1, habits_pending: 1 });

  const bia = await app.as('u-bia', () => answerLocal('hoje', ctx(app)));
  assert.deepEqual(bia.facts, { date: CHAT_TODAY, tasks_today: 0, tasks_open_today: 0, overdue: 0, habits_pending: 0 });
  assert.match(bia.reply, /Nada marcado para hoje/);
  for (const leak of ['Ligar pro banco', 'Pagar IPTU', 'Meditar']) assert.ok(!bia.reply.includes(leak), leak);
});

test('atrasadas: lista as que passaram da data; sem nenhuma, diz isso', async (t) => {
  const app = await buildPraxiaChatApp(t);
  await seedOwner(app);
  const late = await app.as('u-owner', () => answerLocal('atrasadas', ctx(app)));
  assert.match(late.reply, /Pagar IPTU/);
  assert.equal(late.facts.overdue, 1);
  const none = await app.as('u-bia', () => answerLocal('atrasadas', ctx(app)));
  assert.match(none.reply, /Nenhuma tarefa atrasada/);
});

test('hábitos, semana, foco e adiando reaproveitam as respostas do /ask (com a frase honesta sem dado)', async (t) => {
  const app = await buildPraxiaChatApp(t);
  await seedOwner(app);
  const habits = await app.as('u-owner', () => answerLocal('habitos', ctx(app)));
  assert.match(habits.reply, /Você fez 0 de 1 hábito previsto para hoje\./);
  assert.match(habits.reply, /Meditar/);
  const empty = await app.as('u-bia', () => answerLocal('habitos', ctx(app)));
  assert.equal(empty.reply, 'Ainda não tenho dado de hábitos para hoje.');
  const focus = await app.as('u-bia', () => answerLocal('foco', ctx(app)));
  assert.match(focus.reply, /Ainda não tenho dado de foco nesta semana\./);
  const week = await app.as('u-bia', () => answerLocal('semana', ctx(app)));
  assert.match(week.reply, /Ainda não tenho dado de hábitos nesta semana\./);
  const later = await app.as('u-owner', () => answerLocal('adiando', ctx(app)));
  assert.match(later.reply, /3 tarefas em aberto/);
  assert.ok(later.facts.tasks);
});

test('metas: título e andamento informado; sem meta, frase honesta', async (t) => {
  const app = await buildPraxiaChatApp(t);
  await seedOwner(app);
  const goals = await app.as('u-owner', () => answerLocal('metas', ctx(app)));
  assert.match(goals.reply, /Correr 10 km/);
  assert.match(goals.reply, /40%/);
  assert.equal(goals.facts.goals, 1);
  const none = await app.as('u-bia', () => answerLocal('metas', ctx(app)));
  assert.equal(none.reply, 'Ainda não tenho dado de metas.');
  assert.equal(none.facts.goals, null);
});

test('contas e quanto posso gastar: sem conta financeira, frase honesta; com dado, valor em reais', async (t) => {
  const app = await buildPraxiaChatApp(t);
  for (const intent of ['contas', 'gastar']) {
    const none = await app.as('u-bia', () => answerLocal(intent, ctx(app)));
    assert.equal(none.reply, 'Ainda não tenho dado de finanças.');
    assert.equal(none.facts.finance, null);
  }
  const fake = {
    ...app.services,
    financeReads: {
      getOverview: async () => ({
        accounts: [{ id: 'c1', status: 'active' }],
        safe_to_spend: 350.5,
        next_salary_date: '2026-12-20',
        bank_data_as_of: '2026-12-15T08:00:00.000Z',
        commitments_until_salary: [
          { name: 'Internet', amount: 99.9, due_date: '2026-12-17' },
          { name: 'Aluguel', amount: 1200, due_date: '2026-12-19' },
          { name: 'Academia', amount: 80, due_date: '2026-12-29' },
        ],
      }),
    },
  };
  const spend = await answerLocal('gastar', { ...ctx(app), services: fake });
  assert.match(spend.reply, /R\$\s350,50/);
  assert.match(spend.reply, /20\/12/);
  assert.equal(spend.facts.safe_to_spend, 350.5);
  const bills = await answerLocal('contas', { ...ctx(app), services: fake });
  assert.match(bills.reply, /Internet/);
  assert.match(bills.reply, /Aluguel/);
  assert.ok(!bills.reply.includes('Academia'), 'só os próximos 7 dias');
  assert.equal(bills.facts.bills_7d, 2);
  const noBills = await answerLocal('contas', { ...ctx(app), services: { ...fake, financeReads: { getOverview: async () => ({ accounts: [{ id: 'c1' }], commitments_until_salary: [] }) } } });
  assert.equal(noBills.reply, 'Nenhuma conta vence nos próximos 7 dias.');
});

test('toda intenção do roteador tem resposta local; intenção desconhecida é erro de programação', async (t) => {
  const app = await buildPraxiaChatApp(t);
  for (const intent of LOCAL_INTENTS) {
    const answer = await app.as('u-bia', () => answerLocal(intent, ctx(app)));
    assert.equal(typeof answer.reply, 'string', intent);
    assert.ok(answer.reply.length > 0, intent);
    assert.ok(!/\bundefined\b|\bNaN\b|\bnull\b/.test(answer.reply), `${intent}: ${answer.reply}`);
  }
  await assert.rejects(() => answerLocal('nao-existe', ctx(app)), /intenção local desconhecida/);
});
