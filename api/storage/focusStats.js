import { cappedFocusRows } from '../lib/focusLimits.js';
import { compareSqlite } from './sqliteOrder.js';

/** O tempo que cabe no dia é atribuído às primeiras sessões, antes de somar por tarefa. */
export function focusStats(rows, limit) {
  rows.sort((a, b) => compareSqlite(a.created_date, b.created_date) || compareSqlite(a.id, b.id));
  const groups = new Map();
  for (const row of cappedFocusRows(rows)) {
    const key = JSON.stringify([row.task_id, row.task_title]);
    const group = groups.get(key) || { task_id: row.task_id, task_title: row.task_title, total_seconds: null, sessions: 0 };
    group.sessions++;
    if (row.duration_seconds !== null) group.total_seconds = (group.total_seconds || 0) + row.duration_seconds;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => compareSqlite(b.total_seconds, a.total_seconds)
    || compareSqlite(a.task_id, b.task_id) || compareSqlite(a.task_title, b.task_title))
    .slice(0, limit).map(row => ({ ...row, task_title: row.task_title ?? '(sem tarefa)' }));
}
