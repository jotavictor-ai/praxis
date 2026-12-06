import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { createStorage } from '../storage/index.js';
import { createSqliteDriver } from '../storage/sqlite/driver.js';
import { createFirestoreDriver } from '../storage/firestore/driver.js';
import { createTestDb } from './helpers.mjs';

export function pushFixture(t, kind) {
  const scope = new AsyncLocalStorage();
  const databases = new Map();
  let driver;
  if (kind === 'sqlite') {
    driver = createSqliteDriver({ open(owner) {
      if (!databases.has(owner)) databases.set(owner, createTestDb());
      return databases.get(owner);
    } });
    t.after(() => { for (const db of databases.values()) db.close(); });
  } else {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/);
    const client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
    driver = createFirestoreDriver({ client, root: client.collection('pushTests').doc(randomUUID()) });
    t.after(() => client.terminate());
  }
  return {
    storage: createStorage({ driver, currentOwner: () => scope.getStore() }),
    as: (owner, fn) => scope.run(owner, fn),
  };
}
