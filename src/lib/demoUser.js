// Um jeito só de saber se a conta é a demonstração e se a tela deve usar rótulos neutros.
// A demo vem marcada pelo servidor (is_demo); o nome de usuário "demo" cobre sessões antigas sem o campo.

/** Conta de demonstração. */
export function isDemoUser(user) {
  return Boolean(user && (user.is_demo || user.username === 'demo'));
}

/** Demo ou conta que não é do titular: nada de nomes pessoais do titular na tela. */
export function usesNeutralLabels(user) {
  return Boolean(user && (isDemoUser(user) || user.legacy_owner === false));
}
