import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { createTestDb } from './helpers.mjs';
import { createStorage } from '../storage/index.js';
import { createSqliteDriver } from '../storage/sqlite/driver.js';
import { createFirestoreDriver } from '../storage/firestore/driver.js';
import { initBusinessSchema } from '../lib/businessSchema.js';
import { initCrmSchema } from '../lib/crmSchema.js';

export function crmFixture(kind) {
  const scope = new AsyncLocalStorage(), databases = new Map();
  let driver, client;
  if (kind === 'sqlite') {
    driver = createSqliteDriver({ open(owner) {
      if (!databases.has(owner)) {
        const db = createTestDb();
        initBusinessSchema(db);
        initCrmSchema(db);
        databases.set(owner, db);
      }
      return databases.get(owner);
    } });
  } else {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/);
    client = new Firestore({ projectId:'demo-praxis-storage', host, ssl:false });
    driver = createFirestoreDriver({ client, root:client.collection('crmTestRuns').doc(randomUUID()) });
  }
  return {
    storage: createStorage({ driver, currentOwner:() => scope.getStore() }),
    as:(owner, fn) => scope.run(owner, fn),
    close:async () => { for (const db of databases.values()) db.close(); await client?.terminate(); },
  };
}
