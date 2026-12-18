// I2 do Argos (Fase B): ler a agenda não pode travar o servidor enquanto o Google responde.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCalendarServices } from './lib/calendarSync.js';

test('agenda de hoje: leitura assíncrona não trava a linha principal e junta chamadas simultâneas', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gog-falso-'));
  const counter = path.join(dir, 'chamadas');
  const gog = path.join(dir, 'gog');
  fs.writeFileSync(gog, `#!/bin/sh\necho x >> "${counter}"\nsleep 1\necho '{"events":[{"id":"e1","summary":"Reunião","start":{"dateTime":"2026-12-18T10:00:00-03:00"},"end":{"dateTime":"2026-12-18T11:00:00-03:00"}}]}'\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${dir}:${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; fs.rmSync(dir, { recursive: true, force: true }); });

  const services = createCalendarServices({ db: null, getLocalDateString: () => '2026-12-18' });
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 50);
  const started = Date.now();
  const [a, b] = await Promise.all([services.getTodayEventsAsync(), services.getTodayEventsAsync()]);
  clearInterval(timer);

  assert.ok(Date.now() - started >= 900, 'esperou o gog');
  assert.ok(ticks >= 10, `a linha principal seguiu rodando durante a leitura (${ticks} ticks)`);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 1, 'duas chamadas simultâneas, um gog só');
  assert.deepEqual(a, b);
  assert.equal(a[0].title, 'Reunião');

  // Dentro dos 5 minutos de cache, não chama o gog de novo.
  await services.getTodayEventsAsync();
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 1);
});
