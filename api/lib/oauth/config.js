/**
 * Configuração e portão do OAuth/MCP por pessoa.
 * Lê o ambiente a cada chamada para acompanhar trocas em testes e reinícios.
 */
import { termsStatus } from '../legal.js';

const DEFAULT_PUBLIC_ORIGIN = 'https://onepraxis.app';

export const SCOPES_SUPPORTED = Object.freeze([
  'routine:read',
  'routine:write',
  'offline_access',
  'finance:read',
  'business:read',
  'business:write',
  'crm:read',
  'governance:read',
  'finance:write',
]);

export function mcpEnabled() {
  return String(process.env.PRAXIS_MCP ?? '').trim() === '1';
}

export function publicOrigin() {
  const raw = String(process.env.PRAXIS_PUBLIC_ORIGIN ?? '').trim().replace(/\/+$/, '');
  return raw || DEFAULT_PUBLIC_ORIGIN;
}

export function mcpResource() {
  return `${publicOrigin()}/api/mcp`;
}

export function isAccountAllowed(user, { requireTerms = true } = {}) {
  if (!user || typeof user !== 'object') return false;
  if (Boolean(user.is_demo)) return false;

  const raw = String(process.env.PRAXIS_MCP_ACCOUNTS ?? '').trim();
  const mode = raw || 'owner';
  const normalized = mode.toLowerCase();

  if (normalized === 'owner') {
    return Boolean(user.legacy_owner);
  }
  if (normalized === 'all') {
    if (requireTerms && termsStatus(user).needs_acceptance) return false;
    return true;
  }

  const userId = user.id ?? user.user_id ?? null;
  if (!userId) return false;
  const allowedIds = new Set(
    mode.split(',').map((entry) => entry.trim()).filter(Boolean),
  );
  return allowedIds.has(String(userId));
}

export function requireMcpEnabled(_req, res, next) {
  if (!mcpEnabled()) {
    res.set('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'not_found' });
  }
  return next();
}
