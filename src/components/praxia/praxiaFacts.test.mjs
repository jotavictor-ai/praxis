// O cartão "Base desta resposta" mostra as contagens que o texto usou (resposta local da Fase B).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('cartão de base mostra as contagens das respostas locais e nunca diz "sem registros" quando há dado', () => {
  const src = fs.readFileSync(new URL('./PraxiaChatMessage.jsx', import.meta.url), 'utf8');
  const start = src.indexOf('const brl =');
  const end = src.indexOf('function LocalFactsStrip');
  const body = src.slice(start, end).replace('export function buildSimpleFacts', 'function buildSimpleFacts');
  const countLabel = (value, singular, plural) => `${value} ${value === 1 ? singular : plural}`;
  const buildSimpleFacts = new Function('countLabel', `${body}\nreturn buildSimpleFacts;`)(countLabel);

  const facts = buildSimpleFacts({ date: '2026-12-18', tasks_today: 6, tasks_open_today: 6, overdue: 11, habits_pending: 13, calendar_events: 1 });
  assert.deepEqual(facts.map((f) => f.label), ['6 tarefas hoje', '11 atrasadas', '13 hábitos pendentes', '1 compromisso na agenda']);
  assert.deepEqual(buildSimpleFacts({ date: '2026-12-18', goals: 1 }).map((f) => f.label), ['1 meta ativa']);
  assert.equal(buildSimpleFacts({ date: '2026-12-18', safe_to_spend: 120.5 })[0].label.includes('120,50'), true);
  assert.deepEqual(buildSimpleFacts({ date: '2026-12-18', finance: null }), [], 'sem dado não inventa contagem');
  assert.match(src, /simpleFacts\.length/, 'hasAnyFact considera as contagens simples');
});
