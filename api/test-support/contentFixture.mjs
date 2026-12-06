import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { createTestDb } from './helpers.mjs';
import { createStorage } from '../storage/index.js';
import { createSqliteDriver } from '../storage/sqlite/driver.js';
import { createFirestoreDriver } from '../storage/firestore/driver.js';

export function contentFixture(t, motor) {
  const scope = new AsyncLocalStorage();
  let driver;
  if (motor === 'sqlite') {
    const databases = new Map();
    driver = createSqliteDriver({ open(owner) {
      if (!databases.has(owner)) databases.set(owner, createTestDb({ withTaskRoutine: true }));
      return databases.get(owner);
    } });
    t.after(() => { for (const db of databases.values()) db.close(); });
  } else {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(localhost|127\.0\.0\.1):\d+$/);
    const client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
    driver = createFirestoreDriver({ client, root: client.collection('contentTests').doc(randomUUID()) });
    t.after(() => client.terminate());
  }
  return {
    storage: createStorage({ driver, currentOwner: () => scope.getStore() }),
    as: (owner, fn) => scope.run(owner, fn),
  };
}
