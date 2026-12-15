/**
 * Termos de uso e política de privacidade: a versão vigente mora no servidor (FROZEN 3, 5.6 e 12.10).
 * Trocar TERMS_VERSION obriga todo mundo (menos titular e demo) a aceitar de novo antes de usar a API.
 */
export const TERMS_VERSION = '2026-12-15-rascunho';

/** O titular (conta legada) e a demonstração não passam pelo aceite. */
export function termsExempt(user) {
  return Boolean(user && (user.legacy_owner || user.is_demo));
}

/** Objeto `terms` que vai no topo de me, login, firebase e aceite de convite. */
export function termsStatus(user) {
  const accepted = typeof user?.terms_version === 'string' && user.terms_version ? user.terms_version : null;
  return {
    required_version: TERMS_VERSION,
    accepted_version: accepted,
    accepted_at: accepted ? (user.terms_accepted_at ?? null) : null,
    needs_acceptance: !termsExempt(user) && accepted !== TERMS_VERSION,
  };
}

/** `accept_terms: { version }` do pedido bate com a versão vigente. */
export function acceptsCurrentTerms(acceptTerms) {
  return Boolean(acceptTerms && typeof acceptTerms === 'object' && acceptTerms.version === TERMS_VERSION);
}

/** PRAXIS_SIGNUP_MODE (FROZEN 3): closed = nenhuma conta nova; qualquer outro valor = invite. */
export function signupMode(env = process.env) {
  return String(env.PRAXIS_SIGNUP_MODE ?? '').trim().toLowerCase() === 'closed' ? 'closed' : 'invite';
}
