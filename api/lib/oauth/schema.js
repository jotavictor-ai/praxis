/**
 * Esquema SQLite das tabelas OAuth 2.1 e auditoria MCP no banco de controle.
 * Idempotente: chamado na subida da API junto da inicialização de identidade.
 */

export const OAUTH_TABLES = Object.freeze([
  'praxis_oauth_clients',
  'praxis_oauth_requests',
  'praxis_oauth_codes',
  'praxis_oauth_tokens',
  'praxis_oauth_grants',
  'praxis_mcp_audit',
  'praxis_mcp_daily_writes',
]);

export function ensureOAuthTables(controlDb) {
  controlDb.exec(`
    CREATE TABLE IF NOT EXISTS praxis_oauth_clients (
      client_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      uri TEXT,
      logo_uri TEXT,
      redirect_uris TEXT NOT NULL,
      token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
      client_secret_hash TEXT,
      metadata_json TEXT,
      fetched_at TEXT,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS praxis_oauth_requests (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      user_id TEXT,
      redirect_uri TEXT NOT NULL,
      scope TEXT,
      state TEXT,
      code_challenge TEXT NOT NULL,
      resource TEXT NOT NULL,
      csrf TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_oauth_requests_expires_at ON praxis_oauth_requests(expires_at);
    CREATE INDEX IF NOT EXISTS idx_praxis_oauth_requests_user_id ON praxis_oauth_requests(user_id);

    CREATE TABLE IF NOT EXISTS praxis_oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      scope TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      resource TEXT NOT NULL,
      family_id TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_oauth_codes_expires_at ON praxis_oauth_codes(expires_at);

    CREATE TABLE IF NOT EXISTS praxis_oauth_tokens (
      token_hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      family_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      resource TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_used_at TEXT,
      rotated_at TEXT,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_oauth_tokens_family_id ON praxis_oauth_tokens(family_id);
    CREATE INDEX IF NOT EXISTS idx_praxis_oauth_tokens_user_client ON praxis_oauth_tokens(user_id, client_id);
    CREATE INDEX IF NOT EXISTS idx_praxis_oauth_tokens_expires_at ON praxis_oauth_tokens(expires_at);

    CREATE TABLE IF NOT EXISTS praxis_oauth_grants (
      user_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      redirect_uri TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, client_id)
    );

    CREATE TABLE IF NOT EXISTS praxis_mcp_audit (
      id TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      user_id TEXT,
      client_id TEXT,
      tool TEXT,
      status TEXT NOT NULL,
      ms INTEGER NOT NULL DEFAULT 0,
      rid TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_mcp_audit_ts ON praxis_mcp_audit(ts);
    CREATE INDEX IF NOT EXISTS idx_praxis_mcp_audit_user_client_ts ON praxis_mcp_audit(user_id, client_id, ts);

    CREATE TABLE IF NOT EXISTS praxis_mcp_daily_writes (
      user_id TEXT NOT NULL,
      day TEXT NOT NULL,
      writes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, day)
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_mcp_daily_writes_day ON praxis_mcp_daily_writes(day);
  `);
}
