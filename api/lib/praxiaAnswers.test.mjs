import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle, searchItems } from './itemSearch.js';
import { buildPraxiaAnswer, PRAXIA_QUESTIONS } from './praxiaAnswers.js';

test('título equivalente ignora caixa, acentos e espaços repetidos, mas preserva palavras e pontuação', () => {
  assert.equal(normalizeTitle('  ÁGUA\t  com   Ga\u0301s '), 'agua com gas');
  assert.notEqual(normalizeTitle('Re-ler'), normalizeTitle('Reler'));
  assert.notEqual(normalizeTitle('Com gás'), normalizeTitle('Comgás'));
});

test('busca encontra os quatro tipos, prioriza título exato e limita o resultado depois de ordenar', () => {
  const tarefas = Array.from({ length: 27 }, (_, i) => ({ id: String(i), title: 'Reservar água ' + i }));
  const data = { tasks: [...tarefas, { id: 'i', category: 'ideias', title: 'Água em casa' }],
    habits: [{ id: 'h', title: 'Água' }], projects: [{ id: 'p', name: 'Água limpa' }] };
  const results = searchItems('  AGUA ', data);
  assert.equal(results.length, 20);
  assert.deepEqual(results[0], { type: 'habit', id: 'h', title: 'Água' });
  assert.deepEqual(new Set(results.map(r => r.type)), new Set(['task', 'habit', 'idea', 'project']));
  assert.deepEqual(searchItems('a', data), []);
  assert.deepEqual(searchItems('%_', data), []);
  assert.deepEqual(searchItems('agua', { ...data, tasks: [...data.tasks].reverse() }), results);
});

const today = '2026-12-05';
const base = { today, tasks: [], habits: [], habitLogs: [], focusRows: [] };
const daily = { id: 'h', title: 'Água', status: 'active', created_date: today, frequency: 'daily' };
const done = { habit_id: 'h', date: today, outcome: 'done' };
const task = { id: 't', title: 'Ler proposta', date: today, status: 'pending' };

test('sem registros, cada pergunta diz de qual dado precisa', () => {
  for (const question of PRAXIA_QUESTIONS) {
    const { phrasings } = buildPraxiaAnswer(question, base);
    assert.ok(phrasings.length);
    for (const [line] of phrasings) assert.match(line, /^Ainda não tenho dado de .+\.$/);
  }
});

test('semana usa as ocorrências desde a criação e a sequência da P2', () => {
  const input = { ...base, habits: [daily], habitLogs: [done], focusRows: [{ date: today, duration_seconds: 750 }, { date: today, duration_seconds: 750 }] };
  const { facts, phrasings } = buildPraxiaAnswer('semana', input);
  assert.deepEqual(facts.habits, { due: 1, done: 1 });
  assert.equal(facts.streak_days, 1);
  assert.deepEqual(facts.focus, { minutes: 25, sessions: 2 });
  assert.match(phrasings.flat().join(' '), /1 de 1/);
  assert.equal(buildPraxiaAnswer('semana', { ...input, habitLogs: [] }).facts.streak_days, 0);
});

test('prioridade só indica hábito devido e ainda aberto, sem contar rotina, pausa, contador ou decisão de pular', () => {
  const habits = [daily, { ...daily, id: 's', title: 'Sono' }, { ...daily, id: 'l', title: 'Ler' },
    { ...daily, id: 'p', status: 'paused' }, { ...daily, id: 'r', kind: 'compound' },
    { ...daily, id: 'c', tracking_mode: 'since' }, { ...daily, id: 'f', frequency: 'weekdays' }];
  const logs = [done, { habit_id: 's', date: today, outcome: 'skipped' }];
  const { facts, phrasings } = buildPraxiaAnswer('habito', { ...base, habits, habitLogs: logs });
  assert.deepEqual(facts.habits, { due: 3, done: 1, open: 1, next_title: 'Ler' });
  assert.match(phrasings.flat().join(' '), /Ler/);
  assert.equal(buildPraxiaAnswer('habito', { ...base, habits: [daily], habitLogs: [done] }).facts.habits.open, 0);
});

test('adiamentos separam Não hoje de data vencida e excluem ideias e tarefas encerradas', () => {
  const tasks = [task, { ...task, id: 'a', title: 'Retomar texto', day_outcome: 'not_today', date: '2026-12-06' },
    { ...task, id: 'v', date: '2026-12-01' }, { ...task, id: 'i', category: 'ideias' },
    { ...task, id: 'c', status: 'completed' }];
  const { facts, phrasings } = buildPraxiaAnswer('adiamentos', { ...base, tasks });
  assert.deepEqual(facts.tasks, { open: 3, postponed: 1, overdue: 1, next_title: 'Retomar texto' });
  assert.match(phrasings.flat().join(' '), /3 tarefas em aberto/);
});

test('foco usa apenas os minutos e sessões lidos, inclusive uma sessão curta de zero minutos arredondados', () => {
  const answer = buildPraxiaAnswer('foco', { ...base, focusRows: [{ date: today, duration_seconds: 10 }] });
  assert.deepEqual(answer.facts.focus, { sessions: 1, minutes: 0 });
  assert.match(answer.phrasings.flat().join(' '), /menos de 1 minuto/);
});

test('foco preserva duração desconhecida e o teto da P2 por dia', () => {
  const focus = seconds => buildPraxiaAnswer('foco', { ...base, focusRows: seconds.map(duration_seconds => ({ date: today, duration_seconds })) });
  assert.equal(focus([null]).facts.focus.minutes, null);
  assert.ok(focus([null]).phrasings.flat().includes('Ainda não tenho dado de duração do foco.'));
  assert.deepEqual(focus([86000, 86000]).facts.focus, { minutes: 1440, sessions: 2 });
});
