/**
 * Esquema do dinheiro do negócio (Mission Control, fase 3A), criado na subida em todo banco de conta.
 * Só cria o que falta (`IF NOT EXISTS`): nenhuma tabela existente é alterada. Colunas na mesma ordem e
 * com o mesmo tipo de `storage/sqlite/businessMoneyTables.js` (o teste do esquema confere uma contra a
 * outra).
 *
 * Dinheiro em centavos inteiros. Sem dado é NULL, nunca zero. "Atrasada" não é gravada: sai na leitura.
 * Os valores permitidos (tipo, situação, cadência, categoria) são conferidos pelo serviço, igual nos dois
 * motores; aqui não há CHECK para o SQLite não recusar o que o Firestore aceitaria.
 */
export function initBusinessMoneySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS biz_receivables (
      id TEXT PRIMARY KEY NOT NULL,
      deal_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      description TEXT,
      amount_cents INTEGER NOT NULL,
      due_on TEXT NOT NULL,
      status TEXT NOT NULL,
      received_on TEXT,
      method TEXT,
      external_ref TEXT UNIQUE,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_biz_receivables_deal ON biz_receivables(deal_id);
    CREATE INDEX IF NOT EXISTS idx_biz_receivables_due ON biz_receivables(due_on);

    CREATE TABLE IF NOT EXISTS biz_costs (
      id TEXT PRIMARY KEY NOT NULL,
      key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      amount_cents INTEGER,
      cadence TEXT NOT NULL,
      incurred_on TEXT,
      category TEXT NOT NULL,
      paid_by TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      note TEXT,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS biz_cost_allocations (
      id TEXT PRIMARY KEY NOT NULL,
      cost_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      share_bps INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (cost_id, deal_id)
    );
    CREATE INDEX IF NOT EXISTS idx_biz_cost_allocations_deal ON biz_cost_allocations(deal_id);
  `);
}
