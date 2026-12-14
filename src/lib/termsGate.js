// Portão de reaceite dos termos (FROZEN 12.10 / F10).
// Quando qualquer rota protegida responde 403 com code "terms_required", avisa o AuthContext
// para abrir o diálogo bloqueante de aceite antes do restante do app.

const listeners = new Set();
let requiredVersion = null;

export function markTermsRequired(detail = {}) {
  const nextVersion = detail?.required_version || detail?.version || null;
  if (nextVersion) requiredVersion = nextVersion;
  for (const listener of [...listeners]) {
    try {
      listener({ required_version: requiredVersion });
    } catch {
      // um ouvinte com erro não impede os outros
    }
  }
}

export function clearTermsRequired() {
  requiredVersion = null;
}

export function getRequiredTermsVersion() {
  return requiredVersion;
}

export function subscribeTermsRequired(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
