/**
 * Registro de moedas (coin_events): 1 moeda a cada 10 XP líquido.
 * O saldo sempre sai da soma dos registros ativos em `coin_events` (nunca de coluna solta).
 * - Ganhos e estornos de XP reconciliam o total ganho com `floor(xp_liquido / 10)`.
 * - Compras gravam `kind='spend'` com `source_type='shop_item'` e `source_id=item_id` (índice único ativo).
 * - Saldo exibido nunca fica negativo (`Math.max(0, rawBalance)`), e compras checam `rawBalance >= price`
 *   para impedir fabricação de moedas via desmarcar pós-compra + remarcar.
 */
import { randomUUID } from 'node:crypto';
import { coinsForNetXp } from '../../lib/shopCatalog.js';

export function summarizeCoinLedger(coinRows) {
  let earned = 0;
  let spent = 0;
  let rawBalance = 0;
  for (const row of coinRows || []) {
    if (!row || row.reversed_date !== null && row.reversed_date !== undefined) continue;
    const amount = Number(row.amount) || 0;
    rawBalance += amount;
    if (row.kind === 'spend') {
      spent += Math.abs(amount);
    } else {
      earned += amount;
    }
  }
  return {
    earned,
    spent,
    rawBalance,
    balance: Math.max(0, rawBalance),
  };
}

/**
 * Grava ajuste de ganho/estorno no registro `coin_events` se `floor(xpTotal / 10)` divergir
 * do total líquido já registrado como ganho/estorno. Somente escrita pura (leituras já feitas).
 */
export async function syncCoinsForXp(tx, { coinRows, xpTotal, stamp, newId = randomUUID }) {
  if (!tx.coinEvents) return { delta: 0, ...summarizeCoinLedger(coinRows) };
  const before = summarizeCoinLedger(coinRows);
  const targetEarned = coinsForNetXp(xpTotal);
  const delta = targetEarned - before.earned;
  if (delta === 0) return { delta: 0, ...before };

  const id = newId();
  await tx.coinEvents.create({
    id,
    kind: delta > 0 ? 'earn' : 'clawback',
    source_type: 'xp_sync',
    source_id: id,
    amount: delta,
    reason: delta > 0 ? 'Moedas por XP líquido' : 'Estorno de moedas por XP estornado',
    created_date: stamp,
    reversed_date: null,
  });

  const earned = before.earned + delta;
  const rawBalance = before.rawBalance + delta;
  return {
    delta,
    earned,
    spent: before.spent,
    rawBalance,
    balance: Math.max(0, rawBalance),
  };
}
