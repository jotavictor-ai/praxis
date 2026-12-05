import test from 'node:test';
import assert from 'node:assert/strict';
import { Router } from 'express';
import { makeParityApp, parityEngines, tasksServiceFor } from './test-support/httpParity.fase3.mjs';
import { buildRouteCtx } from './test-support/helpers.mjs';
import { createTasksRouter } from './routes/tasks.js';
import { createDayRollover } from './services/routine/dayRollover.js';
import { fortalezaDay } from './lib/dayStreak.js';
import { createInsightsService } from './services/personal/insights.js';
import { createFocusService, createWellnessService } from './services/routine/focusWellness.js';
import { createInsightsRouter } from './routes/insights.js';
import { createFocusRouter } from './routes/focus.js';
import { createWellnessRouter } from './routes/wellness.js';

const today = '2026-12-05';
const now = () => new Date('2026-12-06T02:30:00Z');
async function fixture(kind, t) {
  const app = await makeParityApp(kind, { mount: '/api', build(storage) {
    const router = Router();
    router.use('/focus', createFocusRouter({ focus: createFocusService({ storage, now }) }));
    router.use('/wellness', createWellnessRouter({ wellness: createWellnessService({ storage, now }) }));
    router.use('/insights', createInsightsRouter({ insights: createInsightsService({ storage, now }), getLocalDateString: () => today }));
    return router;
  } });
  t.after(app.dispose);
  return app;
}
const post = (app, body) => fetch(app.base + '/focus', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
for (const kind of parityEngines()) {
  test(kind + ': o mapa lê água, sono e humor do check-in e preserva a água nas edições antigas', async t => {
    const app = await fixture(kind, t);
    const save = data => fetch(app.base + '/wellness', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date: today, ...data }) });
    assert.equal((await save({ water_ml: 1750, sleep_hours: 7.5, mood: 4 })).status, 201);
    const map = await (await fetch(app.base + '/insights/year-map')).json();
    const last = map.days.at(-1);
    assert.deepEqual([last.water_ml, last.sleep_hours, last.mood], [1750, 7.5, 4]);
    assert.equal(map.days[0].water_ml, null);
    assert.equal((await (await save({ mood: 3 })).json()).water_ml, 1750);
    assert.equal((await (await save({ water_ml: 0 })).json()).water_ml, 0);
    assert.equal((await save({ water_ml: -1 })).status, 400);
  });
  test(kind + ': a rota de sequência lê as decisões históricas e o dia em aberto', async t => {
    const app = await fixture(kind, t);
    await app.as(async () => {
      await app.storage.tasks.create({ id: 'ontem', title: 'Ler', date: '2026-12-04', status: 'cancelled', day_outcome: 'missed' });
      await app.storage.tasks.create({ id: 'hoje', title: 'Caminhar', date: today });
    });
    const res = await fetch(app.base + '/insights/day-streak');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual([data.date, data.current, data.best, data.today_closed, data.today_left, data.today_total, data.next_milestone], [today, 1, 1, false, 1, 1, 3]);
    assert.equal(data.recent_days.length, 14);
    assert.deepEqual(data.recent_days.slice(-2).map(d => d.state), ['closed', 'open']);
  });

  test(kind + ': adiar de novo e a virada de uma tarefa preservam os dias já fechados', async t => {
    let day = '2026-12-02';
    const clock = () => new Date(day + 'T12:00:00Z');
    const getLocalDateString = () => fortalezaDay(clock());
    const ctx = buildRouteCtx(null, { getLocalDateString, scheduleCalendarDrain() {} });
    const app = await makeParityApp(kind, { mount: '/api', dbOptions: { withTaskRoutine: true }, build(storage) {
      const router = Router();
      router.use('/tasks', createTasksRouter({ tasks: tasksServiceFor(storage, ctx, { now: clock }) }));
      router.use('/insights', createInsightsRouter({ insights: createInsightsService({ storage, now: clock }), getLocalDateString }));
      return router;
    } });
    t.after(app.dispose);
    await app.as(() => app.storage.tasks.create({ id: 'um', title: 'Leitura', date: day, source: 'seneca', time: '10:00' }));
    const postpone = () => fetch(app.base + '/tasks/um/not-today', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const streak = async () => (await fetch(app.base + '/insights/day-streak')).json();
    assert.equal((await postpone()).status, 200);
    assert.equal((await streak()).current, 1);
    day = '2026-12-03';
    assert.equal((await postpone()).status, 200);
    assert.equal((await postpone()).status, 200);
    assert.equal((await streak()).today_total, 1);
    assert.equal((await streak()).current, 2);
    day = '2026-12-05';
    const rollover = createDayRollover({ storage: app.storage, getLocalDateString, now: clock, log: { log() {}, error() {} } });
    assert.equal((await app.as(() => rollover.run())).closed, 1);
    assert.equal((await streak()).current, 3);
  });

  test(kind + ': a sessão exige segundos inteiros de 1 a 43.200 e usa a data de Fortaleza', async t => {
    const app = await fixture(kind, t);
    for (const duration_seconds of [undefined, null, true, '42', [1], 0, -1, 1.5, 43201]) {
      const res = await post(app, { duration_seconds });
      assert.equal(res.status, 400);
      assert.match((await res.json()).error, /inteiro.*43\.200/);
    }
    assert.equal((await post(app, { duration_seconds: 60, date: '2026-12-05T12:00:00' })).status, 400);
    const one = await post(app, { duration_seconds: 1 });
    assert.equal(one.status, 201);
    assert.equal((await one.json()).date, today);
    assert.equal((await post(app, { duration_seconds: 43200 })).status, 201);
  });

  test(kind + ': duas gravações concorrentes respeitam o saldo do dia', async t => {
    const app = await fixture(kind, t);
    assert.equal((await post(app, { duration_seconds: 43200 })).status, 201);
    const results = await Promise.all([post(app, { duration_seconds: 43199 }), post(app, { duration_seconds: 43199 })]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 400]);
    assert.match((await results.find(r => r.status === 400).json()).error, /1 segundo\b/);
    assert.equal((await post(app, { duration_seconds: 1 })).status, 201);
    assert.equal((await post(app, { duration_seconds: 1 })).status, 400);
    assert.equal((await post(app, { duration_seconds: 1, date: '2026-12-06' })).status, 201);
  });

  test(kind + ': foco antigo acima de 24 h fica limitado no dia, no ano, nas estatísticas e na revisão', async t => {
    const app = await fixture(kind, t);
    await app.as(async () => {
      for (const [id, date, seconds] of [['a', today, 90000], ['b', today, 7200], ['c', '2026-12-04', 600]]) {
        await app.storage.focusSessions.create({ id, date, task_id: id, task_title: id, duration_seconds: seconds, created_date: '2026-12-04 09:30:00' });
      }
    });
    assert.equal((await post(app, { duration_seconds: 1 })).status, 400);
    const get = async path => {
      const res = await fetch(app.base + path);
      assert.equal(res.status, 200, path);
      return res.json();
    };
    assert.equal((await get('/insights/weekly?week_start=2026-11-30')).victories.focus_minutes, 1450);
    const map = await get('/insights/year-map');
    assert.equal(map.days.find(d => d.date === today).focus_seconds, 86400);
    assert.equal(map.days.find(d => d.date === '2026-12-04').focus_seconds, 600);
    assert.deepEqual(await get('/focus/daily?date=' + today), [{ date: today, total_seconds: 86400, sessions: 2 }]);
    assert.equal((await fetch(app.base + '/focus/daily?date=2026-02-30')).status, 400);
    const stats = await get('/focus/stats?days=30');
    assert.equal(stats.reduce((sum, row) => sum + row.total_seconds, 0), 87000);
    const hours = await get('/insights/best-hours');
    assert.equal(hours.best_hours.reduce((sum, hour) => sum + hour.total_minutes, 0), 1450);
  });
}
