import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

for (const auth of ['chave de agente', 'sessão do titular']) {
  test(`POST /api/finance/seed com force não apaga dados via ${auth}`, async t => {
    const key = `seed-key-${Math.random().toString(36).slice(2)}`;
    const password = `seed-pass-${Math.random().toString(36).slice(2)}`;
    const api = await startSandboxApi({ apiKey: key, password, prefix: 'praxis-seed-security-' });
    t.after(api.stop);
    let headers = { authorization: `Bearer ${key}` };
    if (auth === 'sessão do titular') {
      const login = await fetch(`${api.base}/api/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
      });
      assert.equal(login.status, 200);
      headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
    }
    const created = await fetch(`${api.base}/api/finance/transactions`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ amount: -12.34, merchant: 'Prova seed', posted_on: '2026-12-05', category: 'Mercado' }),
    });
    assert.equal(created.status, 201, await created.text());
    const counts = () => {
      const db = new Database(path.join(api.apiDir, 'praxis.db'), { readonly: true });
      try {
        return ['finance_accounts', 'finance_transactions'].map(table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
      } finally { db.close(); }
    };
    const before = counts();
    assert.ok(before.every(n => n > 0), `sem dados para proteger: ${before}`);
    const response = await fetch(`${api.base}/api/finance/seed`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ force: true }),
    });
    assert.deepEqual(counts(), before);
    assert.equal(response.status, 404, await response.text());
  });
}
