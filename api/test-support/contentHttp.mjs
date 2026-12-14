import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { createApiAuthMiddleware, createSession, initAuthSchema } from '../praxisAuth.js';
import { createContentRouter } from '../routes/content.js';
import { createTasksService } from '../services/routine/tasks.js';
import { buildRouteCtx, createTestDb } from './helpers.mjs';
import { contentFixture } from './contentFixture.mjs';
import { acceptTermsInDb } from './terms.mjs';

export async function contentHttp(t, motor = 'sqlite') {
  const fixture = contentFixture(t, motor);
  const db = createTestDb(), key = randomUUID();
  t.after(() => db.close());
  initAuthSchema(db);
  function cookie(id, titular) {
    db.prepare('INSERT INTO praxis_users(id, username, password_hash, legacy_owner) VALUES (?, ?, ?, ?)').run(id, id, 'teste', titular);
    acceptTermsInDb(db, id); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10); o teste é do conteúdo
    let cookie;
    createSession(db, id, { setHeader: (_, value) => { cookie = value.split(';')[0]; } }, { secureCookie: false });
    return { cookie };
  }
  const session = cookie('jota', 1), other = cookie('visita', 0);
  const agent = actor => ({ authorization: 'Bearer ' + key, ...(actor && { 'x-praxis-actor': actor }) });
  const now = () => new Date('2026-12-06T10:00:00.000Z');
  const tasks = createTasksService({ ...buildRouteCtx(db), storage: fixture.storage, now });
  const app = express();
  app.use(express.json(), createApiAuthMiddleware({ db, apiKey: key, runAs: fixture.as }));
  app.use('/api/content', createContentRouter({ storage: fixture.storage, tasks, now }));
  const dir = mkdtempSync(join(tmpdir(), 'praxis-conteudo-'));
  const socketPath = join(dir, 'api.sock');
  const server = app.listen(socketPath);
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  async function call(method, path, body, headers = session, status = 200) {
    const res = await new Promise((resolve, reject) => {
      const req = request({ socketPath, path: '/api/content' + path, method,
        headers: { 'content-type': 'application/json', ...headers } }, resolve);
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    const result = res.headers['content-type']?.includes('application/json') ? JSON.parse(Buffer.concat(chunks)) : null;
    assert.equal(res.statusCode, status, method + ' ' + path + ' · ' + (result?.message || res.statusCode));
    return result;
  }
  return { ...fixture, call, session, agent, other, socketPath, key };
}
