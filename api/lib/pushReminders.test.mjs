import test from 'node:test';
import assert from 'node:assert/strict';
import { selectReminders, groupReminders } from './pushReminders.js';

const date = '2026-12-05'; // sábado
const preferences = { tasks_enabled: true, lead_minutes: 10, habits_enabled: true,
  closing_enabled: false, closing_time: '20:30', quiet_start: '22:00', quiet_end: '07:00' };
const task = { id: 't1', title: 'Reunião com o Raul', date, time: '14:00', status: 'pending' };
const habit = { id: 'h1', title: 'Ler 10 páginas', status: 'active', preferred_time: '13:50' };
const run = (at, inputs = {}, changes = {}) => selectReminders({ tasks: [task], habits: [habit], logs: [],
  ...inputs, preferences: { ...preferences, ...changes }, now: new Date(date + 'T' + at + ':00-03:00') });

test('antecedência e janela usam o minuto civil de Fortaleza, inclusive os limites', () => {
  assert.deepEqual(run('13:49'), []);
  const items = run('13:50');
  assert.deepEqual(items.map(i => i.kind), ['task', 'habit']);
  assert.match(items[0].body, /Reunião com o Raul.*14:00/);
  assert.match(items[0].url, /habitos-tarefas.*day=2026-12-05/);
  assert.equal(items[1].url, '/');
  assert.match(items[1].body, /Ler 10 páginas.*13:50/);
  assert.equal(run('14:05').length, 2);
  assert.deepEqual(run('14:06'), []);
  assert.deepEqual(run('13:50', { habits: [] }, { lead_minutes: 5 }), []);
  const changed = run('14:50', { tasks: [{ ...task, time: '15:00' }] });
  assert.equal(changed[0].tag, items[0].tag);
  assert.notEqual(changed[0].item_time, items[0].item_time);
});

test('tarefa precisa estar aberta no dia e hábito precisa estar devido e sem desfecho', () => {
  const tasks = [{ status: 'completed' }, { status: 'done' }, { status: 'cancelled' }, { category: 'ideias' },
    { day_outcome: 'not_today' }, { date: '2026-12-04' }, { time: '' }].map(p => ({ ...task, ...p }));
  const habits = [{ status: 'paused' }, { frequency: 'weekdays' }, { frequency: 'weekly', recurrence_days: '[0,1]' },
    { kind: 'compound' }, { tracking_mode: 'since' }, { preferred_time: '' }, { id: 'feito' }, { id: 'pulou' }]
    .map(p => ({ ...habit, ...p }));
  const logs = [{ habit_id: 'feito', date, completed: 1 }, { habit_id: 'pulou', date, outcome: 'skipped' }];
  assert.deepEqual(run('13:50', { tasks, habits, logs }), []);
  assert.equal(run('13:50', { tasks: [{ ...task, day_outcome: 'not_today', day_outcome_date: '2026-12-04' }],
    habits: [{ ...habit, frequency: 'weekly', recurrence_days: '[6]' }] }).length, 2);
  assert.deepEqual(run('13:50', {}, { tasks_enabled: false, habits_enabled: false }), []);
});

test('o silêncio cobre o minuto de envio e o minuto previsto, inclusive depois de reabrir', () => {
  const inputs = { tasks: [{ ...task, time: '07:05' }], habits: [{ ...habit, preferred_time: '06:59' }] };
  assert.deepEqual(run('06:59', inputs), []);
  assert.deepEqual(run('07:01', inputs), []);
  assert.deepEqual(run('22:00', { tasks: [{ ...task, time: '22:09' }], habits: [] }), []);
  assert.deepEqual(run('13:51', {}, { quiet_start: '13:45', quiet_end: '13:51' }), []);
  assert.equal(run('07:00', { tasks: [], habits: [{ ...habit, preferred_time: '07:00' }] }).length, 1);
  const early = { ...task, time: '00:05' };
  assert.equal(run('00:01', { tasks: [early], habits: [] }, { quiet_start: '11:00', quiet_end: '12:00' })[0].local_date, date);
});

test('fechamento ligado conta todos os itens abertos, inclusive sem horário e com avisos individuais desligados', () => {
  const prefs = { closing_enabled: true, tasks_enabled: false, habits_enabled: false };
  const pending = { tasks: [task, { ...task, id: 'sem', time: null }], habits: [habit, { ...habit, kind: 'compound' }] };
  assert.deepEqual(run('20:30', pending), []);
  assert.deepEqual(run('20:29', pending, prefs), []);
  const [one] = run('20:30', pending, prefs);
  assert.equal(one.kind, 'closing');
  assert.match(one.body, /2 tarefas e 1 hábito/);
  assert.deepEqual(run('20:30', { tasks: [], habits: [] }, prefs), []);
  assert.deepEqual(run('20:46', pending, prefs), []);
});

test('três lembretes saem separados, quatro viram um aviso com contagem real e tamanho limitado', () => {
  const items = run('13:50', { tasks: Array.from({ length: 5 }, (_, i) => ({ ...task, id: 't' + i, title: 'Leitura ' + i + 'ó'.repeat(3000) })), habits: [] });
  assert.equal(groupReminders(items.slice(0, 3)).length, 3);
  const [group] = groupReminders(items);
  assert.equal(group.items.length, 5);
  assert.match(group.payload.title, /5 coisas agora/);
  assert.match(group.payload.body, /Leitura 0/);
  assert.ok(Buffer.byteLength(JSON.stringify(group.payload)) < 3072);
});
