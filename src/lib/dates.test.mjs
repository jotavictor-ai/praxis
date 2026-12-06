import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSnooze15Update, buildSnoozeTomorrowUpdate, fortalezaAddDays, fortalezaDateKey } from './dates.js';

test('adiar uma tarefa usa o dia de Fortaleza mesmo em aparelho a UTC+14', t => {
  const anterior = process.env.TZ;
  t.after(() => {
    if (anterior === undefined) delete process.env.TZ;
    else process.env.TZ = anterior;
  });
  process.env.TZ = 'Pacific/Kiritimati';
  const tarefa = { date: '2024-02-28', time: '23:55' };
  assert.deepEqual(buildSnoozeTomorrowUpdate(tarefa, '2024-02-28'), { date: '2024-02-29', time: '23:55' });
  assert.deepEqual(buildSnooze15Update(tarefa, '2024-02-28'), { date: '2024-02-29', time: '00:10' });
  assert.equal(fortalezaAddDays('2026-01-01', -1), '2025-12-31');
});

test('uma lista de datas de Fortaleza reutiliza o formatador em toda a leitura', t => {
  const Formatador = Intl.DateTimeFormat;
  const criar = t.mock.method(Intl, 'DateTimeFormat', function (...opcoes) {
    return new Formatador(...opcoes);
  });
  for (let i = 0; i < 10; i++) {
    assert.equal(fortalezaDateKey(new Date('2027-01-01T02:59:59Z')), '2026-12-31');
    assert.equal(fortalezaDateKey(new Date('2027-01-01T03:00:00Z')), '2027-01-01');
  }
  assert.ok(criar.mock.callCount() <= 1, `Foram criados ${criar.mock.callCount()} formatadores para a lista.`);
});
