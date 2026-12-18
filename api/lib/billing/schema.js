/**
 * Esquema de planos e cobrança no banco de controle (FROZEN LF2/3 seções 2.1 e 2.2).
 * Aditivo e idempotente: só ADD COLUMN e CREATE ... IF NOT EXISTS; roda a cada subida sem erro.
 * O código antigo segue funcionando com o banco novo (todas as colunas aceitam NULL ou têm padrão).
 */

/** Colunas novas de praxis_users, na ordem do contrato. */
export const BILLING_USER_COLUMNS = Object.freeze([
  ['plan', 'TEXT'],
  ['plan_status', 'TEXT'],
  ['billing_cycle', 'TEXT'],
  ['trial_ends_at', 'TEXT'],
  ['paid_until', 'TEXT'],
  ['overdue_since', 'TEXT'],
  ['price_cents', 'INTEGER'],
  ['asaas_customer_id', 'TEXT'],
  ['asaas_subscription_id', 'TEXT'],
  ['pending_plan', 'TEXT'],
  ['pending_plan_cycle', 'TEXT'],
  ['had_paid_plan', 'INTEGER NOT NULL DEFAULT 0'],
  ['plan_changed_at', 'TEXT'],
  ['onboarding_modules_json', 'TEXT'],
  ['onboarding_ai_mode', 'TEXT'],
  ['onboarding_goals_json', 'TEXT'],
  // Fase F: cobrança avulsa (anual à vista ou diferença de upgrade), forma e idempotência de checkout.
  ['asaas_pending_payment_id', 'TEXT'],
  ['pending_payment_cents', 'INTEGER'],
  ['pending_payment_kind', 'TEXT'],
  ['pending_billing_type', 'TEXT'],
  ['pending_checkout_ref', 'TEXT'],
  // Fase F (Unidade 3): maior plano pago que a conta já teve, para preservar modo só leitura na descida Business → Pro → Free.
  ['highest_paid_plan', 'TEXT'],
  // Fase F (Unidade 4): conta Founders (Business grátis sem prazo por convite do titular).
  ['is_founder', 'INTEGER NOT NULL DEFAULT 0'],
]);

/**
 * praxis_billing_events: um registro por evento do Asaas, reivindicado antes de processar.
 * Além das colunas da 2.2, quatro colunas que a 6.6 pede para guardar e a 2.2 não listou:
 * payment_status e due_date (do pagamento rebuscado), extended_until (até quando ESTE pagamento estendeu
 * paid_until; o estorno só recua se foi ele) e claimed_at (quando o processamento atual começou; decide o 409
 * de "processing há menos de 5 min" sem reescrever received_at). Nada de nome, e-mail, documento ou cartão.
 * paid_until_before e plan_before (12.5): como a conta estava antes do evento que estendeu ou promoveu; o estorno
 * volta os dois. attempts e next_retry_at (12.6): tentativas da rebusca que falhou e quando tentar de novo.
 *
 * praxis_pending_billing_cancels (12.7): assinatura e cliente do Asaas de conta apagada, reprocessados no cleanup
 * até 200 ou 404. last_attempt_at e done_at (além do contrato): intervalo crescente e concluída; a linha concluída fica
 * para o webhook reconhecer pagamento de conta apagada (12.7).
 */
export function initBillingSchema(db) {
  const existing = new Set(db.prepare('PRAGMA table_info(praxis_users)').all().map((column) => column.name));
  for (const [name, type] of BILLING_USER_COLUMNS) {
    if (!existing.has(name)) db.exec(`ALTER TABLE praxis_users ADD COLUMN ${name} ${type}`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS praxis_billing_events (
      event_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'asaas',
      event_type TEXT NOT NULL,
      payment_id TEXT,
      subscription_id TEXT,
      customer_id TEXT,
      user_id TEXT,
      value_cents INTEGER,
      status TEXT NOT NULL,
      reason TEXT,
      received_at TEXT NOT NULL,
      processed_at TEXT,
      payment_status TEXT,
      due_date TEXT,
      extended_until TEXT,
      claimed_at TEXT,
      paid_until_before TEXT,
      plan_before TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at TEXT,
      billing_type TEXT,
      invoice_url TEXT,
      receipt_url TEXT,
      cycle_before TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_billing_events_user ON praxis_billing_events(user_id, received_at);
    CREATE INDEX IF NOT EXISTS idx_praxis_billing_events_payment ON praxis_billing_events(payment_id);
    CREATE TABLE IF NOT EXISTS praxis_pending_billing_cancels (
      subscription_id TEXT,
      customer_id TEXT,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error_code TEXT,
      last_attempt_at TEXT,
      done_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_pending_billing_cancels_sub ON praxis_pending_billing_cancels(subscription_id);
  `);
  // Banco criado antes da revisão do Argos (12.5) e Fase F: acrescenta colunas sem recriar a tabela.
  const eventColumns = new Set(db.prepare('PRAGMA table_info(praxis_billing_events)').all().map((column) => column.name));
  for (const [name, type] of [
    ['paid_until_before', 'TEXT'],
    ['plan_before', 'TEXT'],
    ['attempts', 'INTEGER NOT NULL DEFAULT 0'],
    ['next_retry_at', 'TEXT'],
    ['billing_type', 'TEXT'],
    ['invoice_url', 'TEXT'],
    ['receipt_url', 'TEXT'],
    ['cycle_before', 'TEXT'],
  ]) {
    if (!eventColumns.has(name)) db.exec(`ALTER TABLE praxis_billing_events ADD COLUMN ${name} ${type}`);
  }
  const cancelColumns = new Set(db.prepare('PRAGMA table_info(praxis_pending_billing_cancels)').all().map((column) => column.name));
  for (const name of ['last_attempt_at', 'done_at']) {
    if (!cancelColumns.has(name)) db.exec(`ALTER TABLE praxis_pending_billing_cancels ADD COLUMN ${name} TEXT`);
  }
  // Na subida, só o titular com plano nulo recebe 'interno'. Nenhuma outra conta é alterada.
  db.prepare("UPDATE praxis_users SET plan = 'interno' WHERE legacy_owner = 1 AND plan IS NULL").run();
}
