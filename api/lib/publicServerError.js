import { SQLITE_BIND_TYPE_MESSAGE } from '../storage/sqliteSemantics.js';

// Respostas antigas de validação que os clientes e os testes de paridade reconhecem.
const validationCodes = new Set(['invalid_record_id', 'invalid_money', 'fractional_cent_or_overflow', 'sqlite_coercion_unsupported']);
const fixedMessages = new Set([
  'Invalid time value', SQLITE_BIND_TYPE_MESSAGE, 'Too few parameter values were provided',
  'Too many parameter values were provided', 'You cannot specify named parameters in two different objects',
]);
const uniqueMessages = new Set([
  'projects.id', 'projects.slug', 'project_updates.id', 'finance_accounts.id', 'finance_balances.id',
  'finance_debts.id', 'finance_fixed_expenses.id', 'finance_goals.id', 'finance_installments.id',
  'finance_subscriptions.id', 'finance_transactions.id', 'finance_transactions.external_id',
  'finance_transactions.pierre_tx_id',
].map(field => 'UNIQUE constraint failed: ' + field));

export function publicServerError(error, { includeCode = false } = {}) {
  const { message, code } = error ?? {};
  if (fixedMessages.has(message)) return { error: message };
  let safeMessage;
  if (validationCodes.has(code)) safeMessage = code;
  if (code === 'SQLITE_MISMATCH' && message === 'datatype mismatch') safeMessage = message;
  if ((code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || code === 'SQLITE_CONSTRAINT_UNIQUE') && uniqueMessages.has(message)) {
    safeMessage = message;
  }
  if (!safeMessage) return { error: 'Não foi possível concluir a solicitação.' };
  return includeCode ? { error: safeMessage, code } : { error: safeMessage };
}
