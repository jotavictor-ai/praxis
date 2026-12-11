import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';

const cases = [
  ['Estudar 10 minutos', 'Estudar 10 minutos', null],
  ['Beber 2 litros de água', 'Beber 2 litros de água', null],
  ['Estudar por 2h', 'Estudar por 2h', null],
  ['Estudar às 14h', 'Estudar', '14:00'],
  ['Treinar 14h30', 'Treinar', '14:30'],
  ['Estudar às 14', 'Estudar', '14:00'],
  ['Estudar por 25 minutos às 14h30', 'Estudar por 25 minutos', '14:30'],
];

test('parser heurístico preserva duração e quantidade e separa apenas horários explícitos', async t => {
  const app = express();
  app.use(express.json());
  registerParseVoiceRoutes(app, {
    getLocalDateString: () => '2026-12-06',
    addDaysLocal: () => '2026-12-07',
    openaiApiKey: null,
    isDemoScope: () => false,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const port = server.address().port;
    for (const [spoken, title, time] of cases) {
      await t.test(spoken, async () => {
        const response = await fetch(`http://127.0.0.1:${port}/api/parse-voice`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: spoken }),
        });
        assert.equal(response.status, 200, spoken);
        const parsed = await response.json();
        assert.equal(parsed.parser, 'heuristic', spoken);
        assert.equal(parsed.items.length, 1, spoken);
        assert.equal(parsed.items[0].title, title, spoken);
        assert.equal(parsed.items[0].time, time, spoken);
      });
    }
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
