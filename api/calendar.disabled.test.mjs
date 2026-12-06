import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { createCalendarServices } from './lib/calendarSync.js';
import { startTestServer } from './test-support/helpers.mjs';

test('calendário desligado não inicia CLI nem provedor na leitura', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'praxis-calendar-disabled-'));
  const marker = join(dir, 'chamado');
  writeFileSync(join(dir, 'gog'), `#!/bin/sh\ntouch '${marker}'\necho '{"events":[]}'\n`, { mode: 0o755 });
  const oldPath = process.env.PATH, oldEnabled = process.env.FORJA_CALENDAR_SYNC_ENABLED;
  process.env.PATH = `${dir}:${oldPath}`;
  process.env.FORJA_CALENDAR_SYNC_ENABLED = '0';
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldEnabled === undefined) delete process.env.FORJA_CALENDAR_SYNC_ENABLED;
    else process.env.FORJA_CALENDAR_SYNC_ENABLED = oldEnabled;
    rmSync(dir, { recursive: true, force: true });
  });
  const app = express();
  app.use('/api/calendar', createCalendarServices({ db: {}, getLocalDateString: () => '2026-12-06' }).createCalendarRouter());
  const server = await startTestServer(app); t.after(server.close);
  const response = await fetch(`${server.base}/api/calendar/today`);
  assert.deepEqual(await response.json(), []);
  assert.equal(existsSync(marker), false);
});
