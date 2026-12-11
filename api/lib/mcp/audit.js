/**
 * Auditoria de chamadas MCP na tabela praxis_mcp_audit (FROZEN §4, TASK B5):
 * - Grava id, ts, user_id, client_id, tool, status, ms e rid, sem corpo nem token.
 * - Apaga registros com mais de 90 dias na própria escrita, no máximo uma vez por hora.
 */
import { randomUUID } from 'node:crypto';

export const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export const AUDIT_PRUNE_INTERVAL_MS = 60 * 60 * 1000;

const SAFE_TOOL_NAME = /^[A-Za-z0-9._:-]{1,80}$/;

function safeText(value, maxLen) {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/[\x00-\x1f\x7f]+/g, '');
  return cleaned ? cleaned.slice(0, maxLen) : null;
}

function safeToolName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SAFE_TOOL_NAME.test(trimmed) ? trimmed : null;
}

export function createMcpAuditor({
  controlDb,
  now = () => Date.now(),
  retentionMs = AUDIT_RETENTION_MS,
  pruneIntervalMs = AUDIT_PRUNE_INTERVAL_MS,
} = {}) {
  let lastPruneAt = null;

  function record({ userId = null, clientId = null, tool = null, status = 'ok', ms = 0, rid = null } = {}) {
    if (!controlDb || typeof controlDb.prepare !== 'function') return null;

    const nowMs = now();
    const ts = new Date(nowMs).toISOString();
    const id = randomUUID();
    const safeMs = Number.isFinite(Number(ms)) && Number(ms) >= 0 ? Math.round(Number(ms)) : 0;

    try {
      controlDb.prepare(`
        INSERT INTO praxis_mcp_audit (id, ts, user_id, client_id, tool, status, ms, rid)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        ts,
        safeText(userId, 128),
        safeText(clientId, 200),
        safeToolName(tool),
        safeText(String(status || 'ok'), 64) || 'ok',
        safeMs,
        safeText(rid, 64),
      );

      if (lastPruneAt === null || nowMs - lastPruneAt >= pruneIntervalMs) {
        const cutoffIso = new Date(nowMs - retentionMs).toISOString();
        controlDb.prepare('DELETE FROM praxis_mcp_audit WHERE ts < ?').run(cutoffIso);
        lastPruneAt = nowMs;
      }
      return id;
    } catch {
      // Auditoria nunca derruba a resposta MCP
      return null;
    }
  }

  return { record };
}
