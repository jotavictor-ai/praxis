import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testEngines } from './test-support/insightsParity.fase4.mjs';
import { reviewHttp } from './test-support/reviewSummary.mjs';

testEngines('revisão compara sessões de foco na semana entre meses e no mês civil de Fortaleza', async (t, engine) => {
  const get = await reviewHttp(t, engine, { focus_sessions: [
    { id: 'out', date: '2026-10-31', duration_seconds: 720 },
    { id: 'seg', date: '2026-11-23', duration_seconds: 600 },
    { id: 'dom', date: '2026-11-29', duration_seconds: 60 },
    { id: 'fim', date: '2026-11-30', duration_seconds: 2100 },
    { id: 'dez', date: '2026-12-01', duration_seconds: 900 },
  ] });
  const week = await get({ period: 'week', date: '2026-12-02' });
  assert.deepEqual(week.current, { start: '2026-11-30', end: '2026-12-06' });
  assert.deepEqual(week.previous, { start: '2026-11-23', end: '2026-11-29' });
  assert.deepEqual(week.blocks.focus.current, { sessions: 2, seconds: 3000, minutes: 50 });
  assert.deepEqual(week.blocks.focus.previous, { sessions: 2, seconds: 660, minutes: 11 });
  const month = await get({ period: 'month' });
  assert.deepEqual(month.current, { start: '2026-11-01', end: '2026-11-30' });
  assert.equal(month.blocks.focus.current.minutes, 46);
  assert.equal(month.blocks.focus.previous.minutes, 12);
  const empty = await get({ period: 'month', date: '2026-09-30', source: 'focus' });
  assert.equal(empty.blocks.focus.current, null, 'sem sessão precisa continuar null');
  assert.match(empty.blocks.focus.reasons.current, /sessão/i);
  assert.equal(empty.blocks.focus.previous, null);
  await get({ period: 'year', date: '2026-12-01' }, 400);
  await get({ period: 'week', date: '2026-02-30' }, 400);
  await get({ period: 'week', source: 'desconhecida' }, 400);
});

testEngines('uma sessão antiga sem duração mantém a contagem e deixa o tempo desconhecido', async (t, engine) => {
  const get = await reviewHttp(t, engine, { focus_sessions: [
    { id: 'sem-tempo', date: '2026-11-23', duration_seconds: null },
    { id: 'medida', date: '2026-11-22', duration_seconds: 0 },
  ] });
  const { blocks } = await get({ period: 'week', date: '2026-11-24', source: 'focus' });
  assert.equal(blocks.focus.current.sessions, 1);
  assert.equal(blocks.focus.current.seconds, null);
  assert.equal(blocks.focus.current.minutes, null);
  assert.match(blocks.focus.current.duration_reason, /duração/i);
  assert.deepEqual(blocks.focus.previous, { sessions: 1, seconds: 0, minutes: 0 });
});

testEngines('hábitos contam passos e tarefas usam conclusão, adiamento e vencimento nas suas datas', async (t, engine) => {
  const get = await reviewHttp(t, engine, {
    habits: [{ id: 'h', title: 'Ler', status: 'paused' }, { id: 'r', title: 'Rotina', kind: 'compound' }],
    habit_logs: [
      { id: 'l1', habit_id: 'h', date: '2026-10-31', completed: 1, outcome: 'done' },
      { id: 'l2', habit_id: 'h', date: '2026-11-01', completed: 1, outcome: 'skipped' },
      { id: 'l3', habit_id: 'h', date: '2026-11-02', completed: 1, outcome: null },
      { id: 'l4', habit_id: 'r', date: '2026-11-02', completed: 1, outcome: 'done' },
    ],
    tasks: [
      { id: 't1', title: 'Concluída', date: '2026-10-31', completed_date: '2026-11-02', status: 'completed' },
      { id: 't2', title: 'Carimbo antigo', completed_at: '2026-11-01T02:59:00Z', status: 'done' },
      { id: 't3', title: 'Só a data', date: '2026-11-03', status: 'completed' },
      { id: 't4', title: 'Decisão anterior', date: '2026-12-01', day_outcome: 'not_today', day_outcome_date: '2026-11-30', previous_decision_dates: '2026-11-10' },
      { id: 't9', title: 'Adiada em outubro', day_outcome: 'not_today', day_outcome_date: '2026-10-31' },
      { id: 't5', title: 'Em andamento', date: '2026-11-29', status: 'in_progress' },
      { id: 't6', title: 'Hoje', date: '2026-11-30', status: 'pending' },
      { id: 't7', title: 'Ideia', category: 'ideias', date: '2026-11-29', status: 'completed' },
      { id: 't8', title: 'Cancelada', date: '2026-11-28', status: 'cancelled', day_outcome: 'missed' },
    ],
  });
  const { blocks } = await get({ period: 'month' });
  assert.deepEqual(blocks.habits?.current, { done: 1, skipped: 1, tracked: 1 });
  assert.deepEqual(blocks.habits.previous, { done: 1, skipped: 0, tracked: 1 });
  assert.deepEqual(blocks.tasks.current, { completed: 2, deferred: 1, overdue: 1 });
  assert.deepEqual(blocks.tasks.previous, { completed: 1, deferred: 1, overdue: 0 });
  const { blocks: empty } = await get({ period: 'month', date: '2026-09-01' });
  for (const key of ['tasks', 'habits']) {
    assert.equal(empty[key].current, null);
    assert.ok(empty[key].reasons.current);
  }
});

testEngines('uma decisão antiga sem tipo não comprova adiamento', async (t, engine) => {
  const get = await reviewHttp(t, engine, { tasks: [
    { id: 't', title: 'Tarefa antiga', status: 'cancelled', date: '2026-11-05',
      day_outcome: 'missed', day_outcome_date: '2026-11-05', previous_decision_dates: '2026-10-31' },
  ] });
  const { blocks } = await get({ period: 'month', source: 'tasks' });
  assert.equal(blocks.tasks.previous.deferred, null);
  assert.match(blocks.tasks.previous.deferred_reason, /decisões antigas/i);
  assert.equal(blocks.tasks.previous.completed, 0);
});

testEngines('bem-estar, XP e metas distinguem valor ausente de zero medido', async (t, engine) => {
  const get = await reviewHttp(t, engine, {
    wellness_checks: [
      { id: 'w1', date: '2026-11-01', mood: 4, sleep_hours: 7, productivity: null },
      { id: 'w2', date: '2026-11-03', mood: 3, sleep_hours: null, productivity: null },
      { id: 'w3', date: '2026-10-31', mood: 2, sleep_hours: 0, productivity: 1 },
    ],
    xp_events: [
      { id: 'x1', source_id: 'a', source_type: 'task', amount: 20, created_date: '2026-11-01 02:59:59' },
      { id: 'x2', source_id: 'b', source_type: 'habit', amount: 15, created_date: '2026-11-01 03:00:00' },
      { id: 'x3', source_id: 'c', source_type: 'task', amount: 20, created_date: '2026-11-02 10:00:00', reversed_date: '2026-11-03 12:00:00' },
      { id: 'x4', source_id: 'main', source_type: 'baseline', amount: 900, created_date: '2026-11-07 12:00:00' },
    ],
    achievements: [{ id: 'nova', name: 'Leitura', unlocked_date: '2026-11-15T18:00:00Z' }],
    goals: [
      { id: 'g1', title: 'Uma meta', created_date: '2026-11-01T02:10:00Z', deadline: '2026-11-29' },
      { id: 'g2', title: 'Outra meta', created_date: '2026-11-02 12:00:00', deadline: null },
    ],
  });
  const { blocks } = await get({ period: 'month' });
  assert.deepEqual(blocks.wellness?.current, { days: 2, mood: 3.5, sleep_hours: 7, productivity: null });
  assert.deepEqual(blocks.wellness.previous, { days: 1, mood: 2, sleep_hours: 0, productivity: 1 });
  assert.deepEqual(blocks.xp.current, { earned: 15, achievements: 1 });
  assert.deepEqual(blocks.xp.previous, { earned: 20, achievements: 0 });
  assert.deepEqual(blocks.goals.current, { created: 1, due: 1 });
  assert.deepEqual(blocks.goals.previous, { created: 1, due: 0 });
  const { blocks: empty } = await get({ period: 'month', date: '2025-01-01' });
  for (const key of ['wellness', 'xp', 'goals']) {
    assert.equal(empty[key].current, null);
    assert.ok(empty[key].reasons.current);
  }
});

testEngines('CRM compara ações, contatos e campanhas simuladas e respeita a cobertura mensal da positivação', async (t, engine) => {
  const at = '2026-10-01T12:00:00Z';
  const account = (id, portfolio, due) => ({
    id, name: id, kind: 'cliente', in_portfolio: portfolio, next_action_due: due,
    tags_json: '[]', source: 'manual', revision: 0, created_date: at, updated_date: at,
  });
  const purchase = (id, period, account_id, source, amount_cents) => ({ id, period, account_id, source, amount_cents, created_date: at });
  const item = (id, campaign_id, status) => ({
    id, campaign_id, account_id: 'um', account_name: 'Loja', contact_id: id, phone: '0000', rendered_text: 'Teste',
    status, attempts: 1, sent_at: '2026-11-03T12:00:00Z',
  });
  const get = await reviewHttp(t, engine, {
    crm_accounts: [account('um', 1, '2026-11-29'), account('dois', 1, '2026-11-30'), account('fora', 0, null)],
    crm_purchases: [
      purchase('p1', '2026-11', 'um', 'faturado', 700), purchase('p2', '2026-11', 'fora', 'faturado', 500),
      purchase('p3', '2026-11', 'dois', 'demanda', 800), purchase('p4', '2026-10', 'um', 'faturado', 0),
    ],
    crm_events: [{ id: 'e1', account_id: 'um', kind: 'acao_feita', summary: 'Concluída', actor: 'joao', created_at: '2026-11-01T02:59:59Z' }],
    crm_contacts: [{ id: 'c1', account_id: 'um', phone: '000', is_primary: 1, blocked: 0, source: 'manual', created_date: '2026-11-01T03:00:00Z', updated_date: at }],
    crm_campaign_items: [item('i1', 'campanha', 'simulado'), { ...item('i2', 'campanha', 'simulado'), account_id: 'dois' }, item('i3', 'outra', 'enviado')],
  });
  const { blocks } = await get({ period: 'month', source: 'crm' });
  assert.deepEqual(Object.keys(blocks), ['crm']);
  assert.deepEqual(blocks.crm.current, { contacts: 1, actions_done: 0, actions_overdue: 1, simulated_campaigns: 1, positivity_pct: 50, positivity_reason: null });
  assert.deepEqual(blocks.crm.previous, { contacts: 0, actions_done: 1, actions_overdue: 0, simulated_campaigns: 0, positivity_pct: 0, positivity_reason: null });
  const week = await get({ period: 'week', date: '2026-11-03', source: 'crm' });
  assert.equal(week.blocks.crm.current.positivity_pct, null);
  assert.match(week.blocks.crm.current.positivity_reason, /mensal|mês/i);
  assert.equal((await get({ period: 'month', date: '2026-09-01', source: 'crm' })).blocks.crm.current, null);
});

testEngines('negócios usa a data da atividade, do recebimento e do vencimento, em centavos', async (t, engine) => {
  const event = (id, kind, date) => ({ id, kind, date, actor: 'joao', entity_type: 'deal', entity_id: 'loja',
    summary: 'Registro', created_at: '2026-12-01T08:00:00Z' });
  const bill = (id, amount_cents, due_on, status, received_on = null) => ({ id, deal_id: 'loja', kind: 'mensalidade',
    amount_cents, due_on, status, received_on, source: 'manual', created_at: '2026-09-01', updated_at: '2026-11-30' });
  const get = await reviewHttp(t, engine, {
    biz_events: [event('e1', 'estagio', '2026-11-01'), event('e2', 'nota', '2026-11-30'), event('e3', 'criado', '2026-10-01')],
    biz_receivables: [
      bill('b1', 12749, '2026-10-05', 'recebida', '2026-11-01'), bill('b2', 801, '2026-11-28', 'cobrada'),
      bill('b3', 120, '2026-11-30', 'prevista'), bill('b4', 9900, '2026-11-20', 'cancelada'),
      bill('b5', 789, '2026-10-31', 'recebida', '2026-10-31'), bill('b6', 80, '2026-12-01', 'a_conferir'),
    ],
  });
  const { blocks } = await get({ period: 'month', source: 'business' });
  assert.deepEqual(blocks.business.current, { events: 2, stage_changes: 1, received_cents: 12749, receivable_cents: 921 });
  assert.deepEqual(blocks.business.previous, { events: 1, stage_changes: 0, received_cents: 789, receivable_cents: null });
  const empty = (await get({ period: 'month', date: '2026-12-10', source: 'business' })).blocks.business;
  assert.equal(empty.current, null);
  assert.ok(empty.reasons.current);
});

testEngines('conteúdo reconstrói a etapa no fim de cada período e conta a data real de publicação', async (t, engine) => {
  const card = (id, stage, created_at, updated_at, published_at = null) => ({ id, title: id, profile: 'jotav.sg',
    format: 'post', origin: 'joao', owner: 'joao', stage, created_at, updated_at, published_at });
  const move = (id, created_at, from_stage, to_stage) => ({
    id, card_id: 'a', actor: 'joao', kind: 'moveu', from_stage, to_stage, created_at,
  });
  const get = await reviewHttp(t, engine, {
    content_cards: [
      card('a', 'medido', '2026-10-29T08:00:00Z', '2026-12-02T18:00:00Z', '2026-12-01T02:59:59Z'),
      card('b', 'ideia', '2026-11-29T10:00:00Z', '2026-11-29T10:00:00Z'),
      card('c', 'roteiro', '2026-12-01T03:00:00Z', '2026-12-03T08:00:00Z'),
    ],
    content_events: [
      move('e1', '2026-10-29T08:00:00Z', null, 'ideia'), move('e2', '2026-10-30T08:00:00Z', 'ideia', 'pauta'),
      move('e3', '2026-11-30T23:00:00Z', 'pauta', 'produzido'), move('e4', '2026-12-01T02:59:59Z', 'produzido', 'publicado'),
      move('e5', '2026-12-02T18:00:00Z', 'publicado', 'medido'),
    ],
  });
  const { blocks } = await get({ period: 'month', source: 'content' });
  assert.deepEqual(blocks.content.current, { published: 1, by_stage: { ideia: 1, pauta: 0, roteiro: 0, aprovacao: 0, produzido: 0, publicado: 1, medido: 0 } });
  assert.deepEqual(blocks.content.previous, { published: 0, by_stage: { ideia: 0, pauta: 1, roteiro: 0, aprovacao: 0, produzido: 0, publicado: 0, medido: 0 } });
  const empty = (await get({ period: 'month', date: '2026-09-01', source: 'content' })).blocks.content;
  assert.equal(empty.current, null);
  assert.ok(empty.reasons.current);
});

test('uma fonte indisponível não vira vazio nem impede a leitura das outras oito', async t => {
  const get = await reviewHttp(t, 'sqlite', {
    tasks: [{ id: 't', title: 'Visível', status: 'completed', completed_date: '2026-11-15' }],
  }, db => db.exec('DROP TABLE focus_sessions'));
  const whole = await get({ period: 'month' });
  assert.equal(Object.keys(whole.blocks).length, 9);
  assert.equal(whole.blocks.tasks.current.completed, 1);
  assert.deepEqual(whole.blocks.focus, { error: 'Não foi possível carregar esta área.' });
  const failed = await get({ period: 'month', source: 'focus' }, 503);
  assert.equal(failed.error, whole.blocks.focus.error);
  assert.equal((await get({ period: 'month', source: 'tasks' })).blocks.tasks.current.completed, 1);
});

testEngines('um mês anterior a qualquer registro traz motivo e null nas nove fontes', async (t, engine) => {
  const get = await reviewHttp(t, engine);
  const { blocks } = await get({ period: 'month', date: '2001-01-31' });
  assert.deepEqual(Object.keys(blocks).sort(), ['business', 'content', 'crm', 'focus', 'goals', 'habits', 'tasks', 'wellness', 'xp']);
  for (const [key, block] of Object.entries(blocks)) {
    assert.equal(block.current, null, key);
    assert.equal(block.previous, null, key);
    assert.ok(block.reasons.current && block.reasons.previous, key);
  }
});
