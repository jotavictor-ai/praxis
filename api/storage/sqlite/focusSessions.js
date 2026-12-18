import { FOCUS_FIELDS } from '../domains/phase3.js';
import { focusStats } from '../focusStats.js';

/** Tabela `focus_sessions` existente; mesmas consultas da rota antiga (oráculo focus.bcbadad.js). */
export function sqliteFocusSessions(db) {
  const columns = () => FOCUS_FIELDS.join(', ');
  return {
    async get(id) { return db.prepare(`SELECT ${columns()} FROM focus_sessions WHERE id = ?`).get(id) ?? null; },
    async list({ date, limit }) {
      const params = [];
      let sql = `SELECT ${columns()} FROM focus_sessions`;
      if (date !== null) { sql += ' WHERE date = ?'; params.push(date); }
      return db.prepare(`${sql} ORDER BY created_date DESC LIMIT ?`).all(...params, limit);
    },
    async stats({ since, limit }) {
      const rows = db.prepare(`SELECT id, date, created_date, task_id, task_title, duration_seconds + 0 AS duration_seconds
        FROM focus_sessions WHERE created_date >= ?`).all(since);
      return focusStats(rows, limit);
    },
    async nextRow() { return null; },
    async create(row) {
      db.prepare(`INSERT INTO focus_sessions (${columns()}) VALUES (${FOCUS_FIELDS.map(() => '?').join(', ')})`).run(...FOCUS_FIELDS.map((field) => row[field]));
      return structuredClone(row);
    },
    async createAt(row) {
      db.prepare(`INSERT INTO focus_sessions (${columns()}) VALUES (${FOCUS_FIELDS.map(() => '?').join(', ')})`).run(...FOCUS_FIELDS.map((field) => row[field]));
      return structuredClone(row);
    },
    async remove(id) { db.prepare('DELETE FROM focus_sessions WHERE id = ?').run(id); },
  };
}
