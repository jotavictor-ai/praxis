import test from 'node:test';
import assert from 'node:assert/strict';
import { Router } from 'express';
import { createApiAuthMiddleware } from './praxisAuth.js';
import { buildRouteCtx } from './test-support/helpers.mjs';
import { makeParityApp, parityEngines, tasksServiceFor } from './test-support/httpParity.fase3.mjs';
import { createHabitsRouter, registerHabitLogRoutes } from './routes/habits.js';
import { createTasksRouter, registerIdeaToTaskRoute } from './routes/tasks.js';
import { registerPraxiaRoutes } from './routes/insights.js';
import { createSearchRouter } from './routes/search.js';
import { createHabitsService, createHabitLogsService } from './services/routine/habits.js';
import { createInsightsService } from './services/personal/insights.js';
import { createProjectsService } from './services/personal/projects.js';

const today = '2026-12-05';
const now = () => new Date(today + 'T13:00:00Z');
const questions = ['semana', 'habito', 'adiamentos', 'foco'];
const apiKey = 'somente-para-este-teste';

async function fixture(t, kind, model = {}) {
  const app = await makeParityApp(kind, { mount: '', dbOptions: { withTaskRoutine: true, withProjects: true, withCrm: true }, build(storage) {
    const r = Router();
    const ctx = buildRouteCtx(null, { getLocalDateString: () => today });
    r.use(createApiAuthMiddleware({ apiKey }));
    const tasks = tasksServiceFor(storage, ctx, { now, calendarEnabled: () => false });
    r.use('/api/tasks', createTasksRouter({ tasks }));
    registerIdeaToTaskRoute(r, { tasks });
    r.use('/api/habits', createHabitsRouter({ habits: createHabitsService({ storage, ...ctx, now }) }));
    registerHabitLogRoutes(r, { habitLogs: createHabitLogsService({ storage, ...ctx, now }) });
    registerPraxiaRoutes(r, { insights: createInsightsService({ storage, now }), getLocalDateString: () => today, isDemoScope: () => false, ...model });
    r.use('/api/search', createSearchRouter(storage));
    return r;
  } });
  t.after(app.dispose);
  const call = async (route, data, method = data === undefined ? 'GET' : 'POST', auth = true) => {
    const res = await fetch(app.base + '/api/' + route, { method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + apiKey } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: res.status, body: await res.json() };
  };
  const write = async (...args) => {
    const { status, body } = await call(...args);
    assert.ok(status === 201 || status === 200, JSON.stringify(body));
    return body;
  };
  const focus = (id, date, seconds) => app.as(() => app.storage.focusSessions.create({
    id, date, duration_seconds: seconds, task_id: null, task_title: null, created_date: date + ' 12:00:00',
  }));
  return { app, call, write, focus, ask: question_id => write('praxia/ask', { question_id }) };
}

for (const kind of parityEngines()) {
  test(kind + ': cada chip acompanha os registros da conta e reconhece a falta de dados', async t => {
    const { call, write, ask, focus } = await fixture(t, kind);
    for (const id of questions) {
      const empty = await ask(id);
      assert.equal(empty.generated_by, 'regra');
      assert.ok(empty.answer_lines.length && empty.answer_lines.every(l => /^Ainda não tenho dado de .+\.$/.test(l)));
    }
    assert.equal((await call('praxia/ask', { question_id: 'qualquer' })).status, 400);
    assert.equal((await call('praxia/ask', {}, 'POST', false)).status, 401);
    const h = await write('habits', { title: 'Caminhar' });
    const task = await write('tasks', { title: 'Rever proposta', date: today });
    await focus('anterior', '2026-11-29', 7200);
    await focus('futuro', '2026-12-06', 7200);
    await focus('hoje', today, 900);
    const before = {};
    for (const id of questions) before[id] = await ask(id);
    assert.equal(before.habito.facts.habits.next_title, 'Caminhar');
    assert.match(before.semana.answer_lines.join(' '), /0 de 1/);
    assert.deepEqual(before.foco.facts.focus, { sessions: 1, minutes: 15 });
    assert.equal(before.adiamentos.facts.tasks.postponed, 0);

    await write('habit-logs', { habit_id: h.id, date: today, outcome: 'done' });
    await write('tasks/' + task.id + '/not-today', {});
    await focus('mais', today, 1200);
    for (const id of questions) {
      const after = await ask(id);
      assert.notDeepEqual(after.answer_lines, before[id].answer_lines, id);
      const lines = after.answer_lines.join(' ');
      if (id === 'habito' || id === 'semana') assert.match(lines, /1 de 1/);
      if (id === 'adiamentos') {
        assert.equal(after.facts.tasks.postponed, 1);
        assert.match(lines, /Rever proposta/);
      }
      if (id === 'foco' || id === 'semana') assert.match(lines, /35 minutos de foco em 2 sessões/);
      if (id === 'semana') assert.equal(after.facts.streak_days, 1);
    }
  });

  test(kind + ': duplicado ativo retorna 409, respeita a escolha, o dia e a série', async t => {
    const { call, write } = await fixture(t, kind);
    for (const domain of ['habits', 'tasks']) {
      const data = { title: 'Beber Água', ...(domain === 'tasks' ? { date: today } : {}) };
      const first = await write(domain, data);
      const dupe = { ...data, title: ' beber   AGUA ' };
      const conflict = await call(domain, { ...dupe, allow_duplicate: 'true' });
      assert.equal(conflict.status, 409);
      assert.match(conflict.body.error, /Já existe/);
      assert.deepEqual(conflict.body.existing, { id: first.id, title: 'Beber Água' });
      const second = await write(domain, { ...dupe, allow_duplicate: true });
      assert.notEqual(second.id, first.id);
      for (const item of [first, second]) await write(domain + '/' + item.id, { status: domain === 'tasks' ? 'completed' : 'paused' }, 'PUT');
      await write(domain, data);
    }
    const idea = await write('tasks', { title: 'Beber Água', category: 'ideias' });
    const promote = 'ideas/' + idea.id + '/to-task';
    assert.equal((await call(promote, { date: today })).status, 409);
    await write(promote, { date: today, allow_duplicate: true });
    await write('tasks', { title: 'Beber água', date: '2026-12-06' });
    const compound = await write('habits', { title: 'Rotina da manhã', kind: 'compound' });
    const child = { children: [{ title: 'Beber água' }] };
    assert.equal((await call('habits/' + compound.id, child, 'PUT')).status, 409);
    assert.equal((await call('habits/' + compound.id + '/children', child, 'PATCH')).status, 409);
    await write('habits/' + compound.id, { ...child, allow_duplicate: true }, 'PUT');
    const series = await write('tasks', { title: 'Revisar', date: today, recurrence: 'daily' });
    const complete = await write('tasks/' + series.id, { status: 'completed' }, 'PUT');
    assert.equal(complete.next_occurrence.created, true);
    const results = await Promise.all([call('tasks', { title: 'Caixa inédita' }), call('tasks', { title: 'CAIXA INEDITA' })]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  });

  test(kind + ': busca autenticada por título nos quatro destinos, mínimo de dois e teto de vinte', async t => {
    const { app, call, write } = await fixture(t, kind);
    assert.equal((await call('search?q=ag', undefined, 'GET', false)).status, 401);
    assert.equal((await call('search?q=%20a')).status, 400);
    const habit = await write('habits', { title: 'Memória' });
    await write('tasks', { title: 'Memória de trabalho' });
    await write('tasks', { title: 'Memória musical', category: 'ideias' });
    await app.as(() => createProjectsService({ storage: app.storage }).create({ slug: 'memoria', name: 'Memória visual' }));
    for (let i = 0; i < 20; i++) await write('tasks', { title: 'Revisar memória ' + i });
    const { results } = await write('search?q=MEMORIA');
    assert.equal(results.length, 20);
    assert.deepEqual(results[0], { type: 'habit', id: habit.id, title: 'Memória' });
    assert.deepEqual(new Set(results.map(r => r.type)), new Set(['task', 'idea', 'project', 'habit']));
    assert.deepEqual(await write('search?q=xyz'), { results: [] });
  });
}

test('modelo só escolhe redações dos fatos após a leitura e a regra cobre texto inventado ou falha', async t => {
  let reply, calls = 0;
  const { focus, ask } = await fixture(t, 'sqlite', { openaiApiKey: 'teste', requestModel: async (_url, init) => {
    calls++;
    // A escrita usa a mesma conexão e só pode terminar se a transação de leitura já fechou.
    await focus('durante-' + calls, '2026-11-20', 600);
    const variants = JSON.parse(JSON.parse(init.body).messages.at(-1).content);
    if (reply === 'falha') throw new Error('indisponível');
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      lines: reply === 'válida' ? variants.map(lines => lines.at(-1)) : ['Foram noventa horas.'],
    }) } }] });
  } });
  await focus('sessao', today, 600);
  reply = 'válida';
  assert.equal((await ask('foco')).generated_by, 'modelo');
  for (reply of ['invenção', 'falha']) {
    const answer = await ask('foco');
    assert.equal(answer.generated_by, 'regra');
    assert.match(answer.answer_lines[0], /10 minutos/);
  }
  assert.equal(calls, 3);
});
