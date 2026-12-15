/**
 * Fila de cancelamento no Asaas de conta apagada (FROZEN LF2/3 2.3 e 12.7).
 *
 * `queueBillingCancel` roda DENTRO da transação da exclusão, antes de apagar a conta: guarda só os ids da assinatura e
 * do cliente. `processPendingBillingCancels` (exclusão e runPortaCleanup) pede ao Asaas o DELETE da assinatura e do
 * cliente até 200 ou 404, com intervalo crescente e alerta no log depois de 5 falhas. Sem cobrança ligada, nada sai.
 */
import { AsaasError } from './asaasClient.js';
import { backoffMs, ALERT_AFTER_FAILURES } from './webhook.js';

export function queueBillingCancel(controlDb, userId, nowIso) {
  const hasQueue = controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'praxis_pending_billing_cancels'").get();
  const columns = new Set(controlDb.prepare('PRAGMA table_info(praxis_users)').all().map((column) => column.name));
  if (!hasQueue || !columns.has('asaas_subscription_id') || !columns.has('asaas_customer_id')) return false;
  const row = controlDb.prepare('SELECT asaas_subscription_id, asaas_customer_id FROM praxis_users WHERE id = ?').get(userId);
  if (!row?.asaas_subscription_id && !row?.asaas_customer_id) return false;
  controlDb.prepare(`INSERT INTO praxis_pending_billing_cancels (subscription_id, customer_id, created_at, attempts)
    VALUES (?, ?, ?, 0)`).run(row.asaas_subscription_id ?? null, row.asaas_customer_id ?? null, nowIso);
  return true;
}

const gone = (err) => err instanceof AsaasError && err.kind === 'not_found';

export async function processPendingBillingCancels(controlDb, { client, config, now = () => Date.now(), log = console } = {}) {
  if (!config().enabled) return 0;
  const rows = controlDb.prepare(`SELECT rowid AS rid, * FROM praxis_pending_billing_cancels WHERE done_at IS NULL
    ORDER BY created_at LIMIT 20`).all();
  let done = 0;
  for (const row of rows) {
    const current = now();
    if (row.last_attempt_at && current < Date.parse(row.last_attempt_at) + backoffMs(row.attempts)) continue;
    const at = new Date(current).toISOString();
    try {
      if (row.subscription_id) {
        try { await client.deleteSubscription(row.subscription_id); } catch (err) { if (!gone(err)) throw err; }
      }
      if (row.customer_id) {
        try { await client.deleteCustomer(row.customer_id); } catch (err) { if (!gone(err)) throw err; }
      }
      controlDb.prepare(`UPDATE praxis_pending_billing_cancels SET done_at = ?, last_attempt_at = ?, last_error_code = NULL
        WHERE rowid = ?`).run(at, at, row.rid);
      done += 1;
    } catch (err) {
      const code = err instanceof AsaasError ? err.code : 'erro_interno';
      const attempts = row.attempts + 1;
      controlDb.prepare(`UPDATE praxis_pending_billing_cancels SET attempts = ?, last_error_code = ?, last_attempt_at = ?
        WHERE rowid = ?`).run(attempts, code, at, row.rid);
      log.warn(`[billing] cancelamento de conta apagada falhou (${code}), tentativa ${attempts}`);
      if (attempts === ALERT_AFTER_FAILURES) {
        log.error(`[billing] ALERTA: cancelamento no Asaas de conta apagada falhou ${attempts} vezes (${code}); cancele a assinatura ${row.subscription_id ?? '-'} no painel.`);
      }
    }
  }
  return done;
}
