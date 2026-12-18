import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initAuthSchema } from './praxisAuth.js';
import { initializeDatabase } from './lib/dbInit.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';

const EXPECTED_COLUMNS = {
  praxis_oauth_clients: [
    'client_id',
    'kind',
    'name',
    'uri',
    'logo_uri',
    'redirect_uris',
    'token_endpoint_auth_method',
    'client_secret_hash',
    'metadata_json',
    'fetched_at',
    'created_at',
    'last_used_at',
  ],
  praxis_oauth_requests: [
    'id',
    'client_id',
    'user_id',
    'redirect_uri',
    'scope',
    'state',
    'code_challenge',
    'resource',
    'csrf',
    'status',
    'created_at',
    'expires_at',
  ],
  praxis_oauth_codes: [
    'code_hash',
    'client_id',
    'user_id',
    'redirect_uri',
    'scope',
    'code_challenge',
    'resource',
    'family_id',
    'expires_at',
    'used_at',
  ],
  praxis_oauth_tokens: [
    'token_hash',
    'kind',
    'family_id',
    'client_id',
    'user_id',
    'scope',
    'resource',
    'created_at',
    'expires_at',
    'last_used_at',
    'rotated_at',
    'revoked_at',
  ],
  // FROZEN 11.1: praxis_oauth_grants ganhou redirect_uri (TEXT, anulável) para identidade de DCR em Conexões.
  praxis_oauth_grants: [
    'user_id',
    'client_id',
    'scope',
    'redirect_uri',
    'created_at',
    'updated_at',
  ],
  praxis_mcp_audit: [
    'id',
    'ts',
    'user_id',
    'client_id',
    'tool',
    'status',
    'ms',
    'rid',
  ],
  praxis_mcp_daily_writes: [
    'user_id',
    'day',
    'writes',
    'updated_at',
  ],
};

function indexColumns(db, table) {
  return db.pragma(`index_list(${table})`).map((idx) => ({
    name: idx.name,
    unique: Boolean(idx.unique),
    columns: db.pragma(`index_info(${idx.name})`).map((col) => col.name),
  }));
}

test('ensureOAuthTables cria as seis tabelas com colunas exatas da FROZEN seção 4 e índices esperados', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());

  ensureOAuthTables(db);
  // Idempotência: chamar duas vezes não falha.
  assert.doesNotThrow(() => ensureOAuthTables(db));

  for (const [table, expectedCols] of Object.entries(EXPECTED_COLUMNS)) {
    const actualCols = db.pragma(`table_info(${table})`).map((col) => col.name);
    assert.deepEqual(actualCols, expectedCols, `colunas divergentes em ${table}`);
  }

  // Índices e chaves previstos pela F2
  const tokenIndexes = indexColumns(db, 'praxis_oauth_tokens');
  assert.ok(
    tokenIndexes.some((idx) => idx.columns.join(',') === 'family_id'),
    'falta índice de token por família',
  );
  assert.ok(
    tokenIndexes.some((idx) => idx.columns.join(',') === 'user_id,client_id'),
    'falta índice de token por conta e cliente',
  );

  const grantIndexes = indexColumns(db, 'praxis_oauth_grants');
  assert.ok(
    grantIndexes.some((idx) => idx.unique && idx.columns.join(',') === 'user_id,client_id'),
    'falta chave única de concessão por conta e cliente',
  );

  const requestIndexes = indexColumns(db, 'praxis_oauth_requests');
  assert.ok(
    requestIndexes.some((idx) => idx.columns.join(',') === 'expires_at'),
    'falta índice de pedido por validade',
  );

  const codeIndexes = indexColumns(db, 'praxis_oauth_codes');
  assert.ok(
    codeIndexes.some((idx) => idx.columns.join(',') === 'expires_at'),
    'falta índice de código por validade',
  );

  const auditIndexes = indexColumns(db, 'praxis_mcp_audit');
  assert.ok(
    auditIndexes.some((idx) => idx.columns.join(',') === 'ts'),
    'falta índice de auditoria por data',
  );

  const dailyWritesIndexes = indexColumns(db, 'praxis_mcp_daily_writes');
  assert.ok(
    dailyWritesIndexes.some((idx) => idx.unique && idx.columns.join(',') === 'user_id,day'),
    'falta chave única de escritas diárias MCP por conta e dia',
  );
  assert.ok(
    dailyWritesIndexes.some((idx) => idx.columns.join(',') === 'day'),
    'falta índice de escritas diárias MCP por dia',
  );
});

test('ensureOAuthTables preserva banco antigo com dados e mantém integridade', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());

  initializeDatabase(db);
  initAuthSchema(db);

  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 1, 0)',
  ).run('owner-1', 'jota', 'hash-existente', 'João Victor');
  db.prepare(
    'INSERT INTO tasks (id, title, status, date) VALUES (?, ?, ?, ?)',
  ).run('task-1', 'Tarefa antiga', 'pending', '2026-12-11');

  ensureOAuthTables(db);
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('owner-1', 'https://ia.exemplo/client.json', 'routine:read', '2026-12-11T12:00:00.000Z', '2026-12-11T12:00:00.000Z');
  ensureOAuthTables(db);

  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(
    db.prepare('SELECT id, username, display_name, legacy_owner FROM praxis_users WHERE id = ?').get('owner-1'),
    { id: 'owner-1', username: 'jota', display_name: 'João Victor', legacy_owner: 1 },
  );
  assert.deepEqual(
    db.prepare('SELECT id, title, status FROM tasks WHERE id = ?').get('task-1'),
    { id: 'task-1', title: 'Tarefa antiga', status: 'pending' },
  );
  assert.equal(
    db.prepare('SELECT scope FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?').pluck().get('owner-1', 'https://ia.exemplo/client.json'),
    'routine:read',
  );
});

test('as seis tabelas OAuth/MCP no schema-manifest.json batem com o SQLite', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());

  ensureOAuthTables(db);
  const manifest = JSON.parse(
    fs.readFileSync(new URL('../docs/migration/schema-manifest.json', import.meta.url), 'utf8'),
  );

  for (const table of Object.keys(EXPECTED_COLUMNS)) {
    const entry = manifest.tables.find((row) => row.table === table);
    assert.ok(entry, `${table} ausente no schema-manifest.json`);
    assert.equal(entry.group, 'identity', table);
    assert.equal(entry.presentAtCapture, false, table);
    assert.equal(entry.optionalLazy, false, table);

    assert.deepEqual(
      entry.columns.map((c) => [c.name, c.sqlType, c.nullable, c.defaultSql, c.pkPosition]),
      db.pragma(`table_info(${table})`).map((c) => [c.name, c.type, !c.notnull, c.dflt_value, c.pk]),
      `colunas do manifesto divergem do SQLite em ${table}`,
    );
    assert.deepEqual(
      entry.indexes.map((i) => [i.name, i.unique, i.columns]),
      db.pragma(`index_list(${table})`).map((i) => [
        i.name,
        Boolean(i.unique),
        db.pragma(`index_info(${i.name})`).map((c) => c.name),
      ]),
      `índices do manifesto divergem do SQLite em ${table}`,
    );
  }
});
