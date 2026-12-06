import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb } from './test-support/helpers.mjs';
import { initCrmSchema, DISPATCH_TABLES } from './lib/crmSchema.js';
import { makeCrmDomain } from './storage/domains/crm.js';
import { crmHttp } from './test-support/crmHttp.mjs';

test('resumo de campanha agrega volume sem retornar os itens', async () => {
  const db = createTestDb();
  try {
    initCrmSchema(db);
    const insert = db.prepare(`INSERT INTO crm_campaign_items
      (id,campaign_id,account_id,account_name,contact_id,phone,rendered_text,status,attempts,next_attempt_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    db.exec('BEGIN');
    for (let i = 0; i < 1200; i++) {
      insert.run(`item-${i}`, `camp-${i % 3}`, `account-${i}`, 'Conta', 'contato', '5511999999999', 'Teste',
        i % 4 === 0 ? 'pendente' : 'enviado', 0, i % 4 === 0 ? `2026-12-10T12:${String(i % 60).padStart(2, '0')}:00Z` : null);
    }
    db.exec('COMMIT');
    const repo = makeCrmDomain('crmCampaignItems', DISPATCH_TABLES.crmCampaignItems).sqlite(db);
    const rows = await repo.summaries();
    assert.equal(rows.length, 3);
    assert.equal(rows.reduce((sum, row) => sum + row.total, 0), 1200);
    assert.equal(rows.reduce((sum, row) => sum + row.counts.pendente, 0), 300);
    assert.ok(rows.every((row) => !('items' in row)));
    const plan = db.prepare('EXPLAIN QUERY PLAN SELECT campaign_id, status, COUNT(*) FROM crm_campaign_items GROUP BY campaign_id, status').all();
    assert.ok(plan.some((row) => String(row.detail).includes('idx_crm_items_campaign_status')));
  } finally { db.close(); }
});

test('campanhas paginadas mantêm ordem e contagem total', async t => {
  const { call } = await crmHttp('sqlite', t);
  for (let i = 0; i < 55; i++) await call('POST', '/campaigns', {
    name: `Campanha ${i}`, audience: ['carteira'], template: 'Olá, {loja}.', mode: 'simulado',
  }, undefined, 201);
  const first = await call('GET', '/campaigns?limit=20&offset=0');
  const second = await call('GET', '/campaigns?limit=20&offset=20');
  assert.equal(first.total, 55);
  assert.equal(first.campaigns.length, 20);
  assert.equal(first.next_offset, 20);
  assert.equal(second.campaigns.length, 20);
  assert.ok(first.campaigns.every((row) => !second.campaigns.some((next) => next.id === row.id)));
  await call('GET', '/campaigns?limit=999', undefined, undefined, 400);
});

test('carteira paginada limita o resultado após aplicar filtros', async t => {
  const { call } = await crmHttp('sqlite', t);
  for (let i = 0; i < 52; i++) await call('POST', '/accounts', { name: `Conta ${String(i).padStart(2, '0')}`, kind: 'cliente' }, undefined, 201);
  const first = await call('GET', '/accounts?kind=cliente&limit=20&offset=0');
  const second = await call('GET', '/accounts?kind=cliente&limit=20&offset=20');
  assert.equal(first.total, 52);
  assert.equal(first.accounts.length, 20);
  assert.equal(first.next_offset, 20);
  assert.equal(second.accounts.length, 20);
  assert.ok(first.accounts.every((row) => !second.accounts.some((next) => next.id === row.id)));
  await call('GET', '/accounts?limit=101', undefined, undefined, 400);
});
