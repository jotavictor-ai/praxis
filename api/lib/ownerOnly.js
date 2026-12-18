/**
 * Trava de recursos exclusivos do titular (conta legacy).
 * Para qualquer outra conta (Free, Pro, Business ou Demo), responde 404 (nunca 402 nem 403),
 * como se a rota nem existisse.
 */
import { LEGACY_OWNER } from '../praxisAuth.js';

export const OWNER_ONLY_ERROR = Object.freeze({
  error: 'not_found',
  message: 'Recurso não encontrado.',
});

export function isLegacyOwnerRequest(req) {
  return req?.praxisOwner === LEGACY_OWNER && !req?.praxisAuth?.user?.is_demo;
}

export function createOwnerOnlyNotFound({ isLegacy = isLegacyOwnerRequest } = {}) {
  return function ownerOnlyNotFound(req, res, next) {
    if (typeof isLegacy === 'function' && isLegacy(req)) return next();
    res.set('Cache-Control', 'private, no-store');
    return res.status(404).json(OWNER_ONLY_ERROR);
  };
}
