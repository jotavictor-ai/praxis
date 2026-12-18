import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sandbox from './test-support/sandboxApi.mjs';
import { createTestDb } from './test-support/helpers.mjs';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initBusinessMoneySchema } from './lib/businessMoneySchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { initCrmSchema } from './lib/crmSchema.js';
import { isSensitiveName, exportableName } from './lib/exportPolicy.js';

// Decisões independentes do filtro de produção. Um novo nome sensível no
// manifesto OU no SQLite inicializado exige uma decisão explícita aqui.
const excluidos = [
  'praxis_ranking_entries.season_key',
  'alfred_payment_receipts.digest', 'alfred_payment_receipts.request_hash',
  'crm_campaigns.preview_nonce', 'crm_imports.file_hash',
  'finance_fixed_confirmation_requests.payload_hash', 'finance_obligation_confirmations.payload_hash',
  'finance_obligation_requests.payload_hash', 'finance_payments.intent_key', 'finance_transactions.intent_key',
  'praxis_access_requests.contact_key', 'praxis_account_deletions.account_hash', 'praxis_devices.token_hash', 'praxis_invites.token_hash',
  // Fase 5: contagens de tokens do medidor da PraxIA (não são credenciais); a tabela é só de controle.
  'praxis_ai_usage.input_tokens', 'praxis_ai_usage.output_tokens',
  'praxis_oauth_clients.client_secret_hash', 'praxis_oauth_clients.token_endpoint_auth_method',
  'praxis_oauth_codes.code_hash', 'praxis_oauth_tokens', 'praxis_oauth_tokens.token_hash',
  'praxis_sessions', 'praxis_sessions.token', 'praxis_sessions.token_hash', 'praxis_users.password_hash', 'praxis_users.password_login',
  'push_subscriptions', 'push_subscriptions.auth', 'push_subscriptions.endpoint', 'push_subscriptions.p256dh',
];
const preservados = [
  'focus_sessions', 'workout_sessions', 'workout_session_exercises', 'workout_session_sets',
  'workout_session_exercises.session_id', 'workout_session_sets.session_id', 'workout_session_sets.session_exercise_id',
  'workout_exercises.equipment_key', 'biz_costs.key', 'ops_monitors.key', 'ops_monitors.parent_key',
];

test('o manifesto e o esquema SQLite real exigem decisão para todo nome sensível, inclusive token', t => {
  const db = createTestDb({ withFinance: true, withProjects: true, withPurchases: true, withCaptureQueue: true, withTaskRoutine: true });
  t.after(() => db.close());
  for (const iniciar of [initAuthSchema, ensureOAuthTables, initBusinessSchema, initBusinessMoneySchema, initInfraSchema, initCrmSchema]) iniciar(db);
  const nomes = new Set();
  function examinar(tabela, colunas) {
    if (isSensitiveName(tabela)) nomes.add(tabela);
    for (const coluna of colunas) if (isSensitiveName(coluna)) nomes.add(tabela + '.' + coluna);
  }
  const manifesto = JSON.parse(fs.readFileSync(new URL('../docs/migration/schema-manifest.json', import.meta.url)));
  for (const { table, columns } of manifesto.tables) examinar(table, columns.map(c => c.name));
  for (const table of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
    examinar(table, db.pragma('table_info("' + table + '")').map(c => c.name));
  }
  assert.deepEqual([...nomes].sort(), [...excluidos, ...preservados].sort());
  for (const nome of excluidos) assert.equal(exportableName(...nome.split('.')), false, nome);
  for (const nome of preservados) assert.equal(exportableName(...nome.split('.')), true, nome);
});

test('nomes novos de credenciais são negados em tabelas e colunas antes de qualquer decisão', () => {
  for (const nome of ['senha_app', 'passwordDigest', 'oldHash', 'refreshToken', 'chave_api', 'privateKey',
    'segredo', 'clientSecret', 'assinatura_de_push', 'webPushSubscription', 'sessão_atual', 'sessoes',
    'sessionCookie', 'cookies_antigos', 'oauth_token', 'public_key', 'authorization', 'bearer']) {
    assert.equal(exportableName(nome), false, nome);
    assert.equal(exportableName('tasks', nome), false, nome);
  }
  assert.equal(exportableName('praxis_users'), false);
  assert.equal(exportableName('praxis_invites'), false);
  assert.equal(exportableName('praxis_access_requests'), false);
  assert.equal(exportableName('praxis_oauth_clients'), false);
  assert.equal(exportableName('praxis_oauth_requests'), false);
  assert.equal(exportableName('praxis_oauth_codes'), false);
  assert.equal(exportableName('praxis_oauth_tokens'), false);
  assert.equal(exportableName('praxis_oauth_grants'), false);
  assert.equal(exportableName('praxis_mcp_audit'), false);
  assert.equal(exportableName('praxis_mcp_daily_writes'), false);
  assert.equal(exportableName('praxis_identities'), false);
  assert.equal(exportableName('praxis_account_deletions'), false);
  assert.equal(exportableName('praxis_pending_purges'), false);
  assert.equal(exportableName('praxis_devices'), false);
  assert.equal(exportableName('praxis_support_requests'), false);
  assert.equal(exportableName('push_deliveries', 'devices_json'), false);
  assert.equal(exportableName('finance_subscriptions'), true);
});

test('a cópia descartável da API leva o manifesto de exportação junto com o código', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-manifesto-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const api = sandbox.copySandboxApi(dir);
  assert.ok(fs.existsSync(path.join(api, 'server.js')));
  assert.ok(!fs.existsSync(path.join(api, 'backups')));
  const original = fs.readFileSync(new URL('../docs/migration/schema-manifest.json', import.meta.url));
  assert.deepEqual(fs.readFileSync(path.join(dir, 'docs', 'migration', 'schema-manifest.json')), original);
});
