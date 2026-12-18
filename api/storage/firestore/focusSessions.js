import { StorageError } from '../contract.js';
import { compareSqlite } from '../sqliteOrder.js';
import { FOCUS_FIELDS } from '../domains/phase3.js';
import { phase3Rows } from './phase3Rows.js';
import { focusStats } from '../focusStats.js';

const unsupported = (detail) => new StorageError('sqlite_coercion_unsupported', `sqlite_coercion_unsupported: ${detail}`);

/** `users/{uid}/focusSessions`: mesmas consultas da rota antiga, em memória (ver phase3Rows.js). */
export function firestoreFocusSessions(userDoc, transaction, client) {
  const base = phase3Rows(userDoc, transaction, client, 'focusSessions', FOCUS_FIELDS);
  return {
    get: base.get,
    nextRow: base.nextRow,
    create: base.create,
    createAt: base.createAt,
    remove: base.remove,
    // ORDER BY created_date DESC: NULL por último; empate na ordem de inserção (ordenação estável).
    async list({ date, limit }) {
      const rows = (await base.all()).filter(({ row }) => date === null || row.date === date);
      rows.sort((a, b) => compareSqlite(b.row.created_date, a.row.created_date) || a.seq - b.seq);
      return rows.slice(0, limit).map(({ row }) => row);
    },
    // WHERE created_date >= ? (texto, NULL fora) / GROUP BY task_id, task_title (grupos em ordem
    // crescente) / ORDER BY total DESC estável sobre a ordem dos grupos / LIMIT.
    async stats({ since, limit }) {
      const rows = [];
      for (const { row } of await base.all()) {
        if (row.created_date === null || compareSqlite(row.created_date, since) < 0) continue;
        if (row.duration_seconds !== null && !Number.isSafeInteger(row.duration_seconds)) throw unsupported('duração fora do intervalo inteiro');
        rows.push(row);
      }
      return focusStats(rows, limit);
    },
  };
}
