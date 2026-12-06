import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { Firestore } from '@google-cloud/firestore';
import { createTestDb } from './helpers.mjs';
import { copyToFirestore } from './insightsFixture.fase4.mjs';
import { createStorage } from '../storage/index.js';
import { createSqliteDriver } from '../storage/sqlite/driver.js';
import { createFirestoreDriver } from '../storage/firestore/driver.js';
import { initBusinessSchema } from '../lib/businessSchema.js';
import { initBusinessMoneySchema } from '../lib/businessMoneySchema.js';
import { initCrmSchema } from '../lib/crmSchema.js';
import { createReviewSummaryRouter } from '../routes/weeklyReviews.js';

// A mesma massa passa pela rota HTTP nos dois motores. O SQLite recusa qualquer escrita após a carga.
export async function reviewHttp(t, engine, fixture = {}, prepare = () => {}) {
  const db = createTestDb();
  t.after(() => db.close());
  initBusinessSchema(db);
  initBusinessMoneySchema(db);
  initCrmSchema(db);
  for (const [table, rows] of Object.entries(fixture)) {
    for (const row of rows) {
      const keys = Object.keys(row);
      db.prepare('INSERT INTO ' + table + ' (' + keys.join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')')
        .run(...Object.values(row));
    }
  }
  prepare(db);
  db.pragma('query_only = ON');
  let driver;
  if (engine === 'sqlite') {
    driver = createSqliteDriver({ open: () => db });
  } else {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(?:127\.0\.0\.1|localhost):\d+$/);
    const client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
    t.after(() => client.terminate());
    const root = client.collection('reviewTests').doc(randomUUID());
    await copyToFirestore(root.collection('users').doc('teste'), db, Object.keys(fixture));
    driver = createFirestoreDriver({ client, root });
  }
  const storage = createStorage({ driver, currentOwner: () => 'teste' });
  const app = express();
  app.use('/api/review', createReviewSummaryRouter({ storage, now: () => new Date('2026-12-01T02:59:59Z') }));
  const dir = mkdtempSync(join(tmpdir(), 'praxis-revisao-'));
  const socketPath = join(dir, 'teste.sock');
  const server = app.listen(socketPath);
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  return async function summary(query, status = 200) {
    const path = '/api/review/summary?' + new URLSearchParams(query);
    const res = await new Promise((resolve, reject) => get({ path, socketPath }, resolve).on('error', reject));
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    assert.equal(res.statusCode, status, path);
    return JSON.parse(Buffer.concat(chunks));
  };
}
