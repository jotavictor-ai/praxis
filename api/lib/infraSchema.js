/**
 * Esquema da infra do Mission Control (monitores e leituras enviadas pelo Argos), criado na subida em
 * todo banco de conta. Só cria o que falta (`IF NOT EXISTS`): nenhuma tabela existente é alterada.
 * Colunas na mesma ordem e com o mesmo tipo das definições de `storage/sqlite/infraTables.js` (o teste
 * do esquema confere uma contra a outra).
 *
 * Unicidade: `key` do monitor, o par (monitor, negócio) do vínculo e o par (monitor, checked_at) da
 * leitura. No SQLite vale o UNIQUE abaixo; nos dois motores vale também o id determinístico montado a
 * partir dessas colunas (`infraTables.js`), que é o que garante a regra no Firestore.
 * Os valores permitidos (tipo, status) são conferidos pelo serviço, igual nos dois motores.
 */
export function initInfraSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ops_monitors (
      id TEXT PRIMARY KEY NOT NULL,
      key TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      host_label TEXT,
      parent_key TEXT,
      expected_every_minutes INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ops_monitor_links (
      id TEXT PRIMARY KEY NOT NULL,
      monitor_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (monitor_id, deal_id)
    );
    CREATE INDEX IF NOT EXISTS idx_ops_monitor_links_deal ON ops_monitor_links(deal_id);

    CREATE TABLE IF NOT EXISTS ops_readings (
      id TEXT PRIMARY KEY NOT NULL,
      monitor_id TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      metrics_json TEXT,
      checked_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      source TEXT NOT NULL,
      UNIQUE (monitor_id, checked_at)
    );
  `);
}
