/**
 * Contas criadas pelo CLI, por createUser ou por SQL nascem sem o aceite dos termos e recebem
 * 403 terms_required em /api/* e no MCP (FROZEN 12.10). Testes antigos que usam essas contas
 * aceitam a versão vigente antes, pela rota real quando há servidor, ou gravando no banco.
 */
import { TERMS_VERSION } from '../lib/legal.js';

/** Aceita os termos pela rota real (POST /api/auth/terms) com o cookie da conta. */
export async function acceptTermsOver(base, cookie) {
  const res = await fetch(base + '/api/auth/terms', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ version: TERMS_VERSION }),
  });
  if (res.status !== 200) throw new Error(`aceite dos termos falhou: ${res.status}`);
}

/** Grava o aceite direto no banco de controle (testes sem servidor). */
export function acceptTermsInDb(db, ...userIds) {
  const update = db.prepare('UPDATE praxis_users SET terms_version = ?, terms_accepted_at = ? WHERE id = ?');
  for (const id of userIds) update.run(TERMS_VERSION, new Date().toISOString(), id);
}
