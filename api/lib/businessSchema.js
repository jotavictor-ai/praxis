/**
 * Esquema do Mission Control (negócios), criado na subida em todo banco de conta. Só cria o que falta
 * (`IF NOT EXISTS`): nenhuma tabela existente é alterada. Colunas na mesma ordem e com o mesmo tipo
 * das definições de `storage/sqlite/businessTables.js` (o teste do esquema confere uma contra a outra).
 *
 * Dinheiro em centavos inteiros (`*_cents`). Datas em texto ISO. Sem dado é NULL, nunca zero.
 * Os valores permitidos (tipo, estágio, categoria...) são conferidos pelo serviço, igual nos dois
 * motores; aqui não há CHECK para o SQLite não recusar o que o Firestore aceitaria.
 */
export function initBusinessSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS biz_clients (
      id TEXT PRIMARY KEY NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      contact_name TEXT,
      contact_channel TEXT,
      asaas_name TEXT,
      origin TEXT,
      notes TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      created_date TEXT NOT NULL,
      updated_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS biz_deals (
      id TEXT PRIMARY KEY NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      client_id TEXT,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      stage TEXT NOT NULL,
      frente_slug TEXT,
      scope_summary TEXT,
      next_step TEXT,
      next_step_due TEXT,
      est_value_cents INTEGER,
      setup_total_cents INTEGER,
      monthly_cents INTEGER,
      contract_start TEXT,
      contract_months INTEGER,
      terms_note TEXT,
      contract_ref TEXT,
      money_confirmed INTEGER NOT NULL DEFAULT 0,
      money_source TEXT,
      hours_setup REAL,
      hours_support_month REAL,
      stack TEXT,
      prod_url TEXT,
      repo_path TEXT,
      doc_url TEXT,
      lost_reason TEXT,
      started_on TEXT,
      closed_on TEXT,
      sort_order INTEGER,
      revision INTEGER NOT NULL DEFAULT 0,
      created_date TEXT NOT NULL,
      updated_date TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_biz_deals_client ON biz_deals(client_id);
    CREATE INDEX IF NOT EXISTS idx_biz_deals_stage ON biz_deals(stage);

    CREATE TABLE IF NOT EXISTS biz_events (
      id TEXT PRIMARY KEY NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      summary TEXT NOT NULL,
      actor TEXT NOT NULL,
      payload_json TEXT,
      date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_biz_events_entity ON biz_events(entity_type, entity_id);
  `);
}
