import Database from 'better-sqlite3';
import fs from 'fs';
import { LEGACY_OWNER } from '../praxisAuth.js';

const CLOSED_STATUSES = new Set(['done', 'archived', 'cancelled']);

function toIso(raw) {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    const ms = n > 1e12 ? n : n * 1000;
    return new Date(ms).toISOString();
  }
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function cleanText(raw, maxLen = 180) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

/**
 * Lê o quadro de tarefas do Hermes (kanban.db) estritamente em modo somente leitura.
 * Fonte única: o Mission Control nunca grava nem duplica estado do quadro.
 */
export function readAgentBoard(dbPath, { owner = LEGACY_OWNER, now = Date.now(), days = 7 } = {}) {
  const checkedAt = new Date(now).toISOString();
  if (owner !== LEGACY_OWNER) {
    return {
      available: false,
      read_only: true,
      source: 'hermes-kanban',
      checked_at: checkedAt,
      reason: 'O quadro de agentes está disponível apenas na conta principal.',
    };
  }
  if (!dbPath || !fs.existsSync(dbPath)) {
    return {
      available: false,
      read_only: true,
      source: 'hermes-kanban',
      checked_at: checkedAt,
      reason: 'Quadro do Hermes indisponível neste servidor.',
    };
  }

  let db;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    db.pragma('query_only = ON');

    const maxRow = db.prepare('SELECT MAX(created_at) AS max_ts FROM tasks').get();
    const maxTs = Number(maxRow?.max_ts || 0);
    const isMs = maxTs > 1e12;
    const cutoff = isMs ? now - days * 86400 * 1000 : Math.floor(now / 1000) - days * 86400;

    const statusRows = db.prepare('SELECT status, COUNT(*) AS n FROM tasks GROUP BY status').all();
    const statusCounts = {};
    for (const row of statusRows) statusCounts[String(row.status || 'unknown')] = Number(row.n || 0);

    const last7dTotal = Number(
      db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE created_at >= ?').get(cutoff)?.n || 0,
    );
    const last7dDone = Number(
      db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'done' AND created_at >= ?").get(cutoff)?.n || 0,
    );

    const openRows = db.prepare(`
      SELECT id, title, status, assignee, created_by, tenant, created_at, result
      FROM tasks
      WHERE status NOT IN ('done', 'archived', 'cancelled')
      ORDER BY created_at DESC
      LIMIT 50
    `).all();

    const queue = openRows.map((row) => ({
      id: String(row.id),
      title: cleanText(row.title, 140),
      status: String(row.status || 'open'),
      needs_attention: String(row.status) === 'blocked',
      assignee: row.assignee ? String(row.assignee) : null,
      created_by: row.created_by ? String(row.created_by) : null,
      project: row.tenant ? String(row.tenant) : null,
      created_at: toIso(row.created_at),
      summary: cleanText(row.result, 180),
    }));

    const doneRows = db.prepare(`
      SELECT id, title, status, assignee, created_by, tenant, created_at, completed_at, result
      FROM tasks
      WHERE status = 'done'
      ORDER BY COALESCE(completed_at, created_at) DESC
      LIMIT 15
    `).all();

    const recentDone = doneRows.map((row) => ({
      id: String(row.id),
      title: cleanText(row.title, 140),
      assignee: row.assignee ? String(row.assignee) : null,
      created_by: row.created_by ? String(row.created_by) : null,
      project: row.tenant ? String(row.tenant) : null,
      completed_at: toIso(row.completed_at ?? row.created_at),
      summary: cleanText(row.result, 180),
    }));

    const byAssignee7d = db.prepare(`
      SELECT COALESCE(assignee, 'sem_dono') AS id, COUNT(*) AS count
      FROM tasks
      WHERE created_at >= ?
      GROUP BY 1
      ORDER BY count DESC, id ASC
    `).all(cutoff).map((r) => ({ id: String(r.id), count: Number(r.count || 0) }));

    const byProject7d = db.prepare(`
      SELECT tenant AS project, COUNT(*) AS count
      FROM tasks
      WHERE created_at >= ?
      GROUP BY 1
      ORDER BY count DESC, project ASC
    `).all(cutoff).map((r) => ({ project: r.project ? String(r.project) : null, count: Number(r.count || 0) }));

    const openCount = Object.entries(statusCounts)
      .filter(([status]) => !CLOSED_STATUSES.has(status))
      .reduce((acc, [, n]) => acc + n, 0);

    return {
      available: true,
      read_only: true,
      source: 'hermes-kanban',
      checked_at: checkedAt,
      window_days: days,
      summary: {
        open_count: openCount,
        blocked_count: Number(statusCounts.blocked || 0),
        last_7d_total: last7dTotal,
        last_7d_done: last7dDone,
        active_agents_7d: byAssignee7d.filter((a) => a.id !== 'sem_dono').length,
        status_counts: statusCounts,
      },
      queue,
      recent_done: recentDone,
      by_assignee_7d: byAssignee7d,
      by_project_7d: byProject7d,
    };
  } catch {
    return {
      available: false,
      read_only: true,
      source: 'hermes-kanban',
      checked_at: checkedAt,
      reason: 'Não foi possível ler o quadro do Hermes agora.',
    };
  } finally {
    if (db) {
      try { db.close(); } catch { /* noop */ }
    }
  }
}
