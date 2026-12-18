/**
 * Esquema das tabelas de gamificação da Fase E (perfil de gamificação, moedas e loja).
 * Uma definição alimenta o SQLite e os repositórios de storage (SQLite + Firestore).
 */
export const GAMIFICATION_PROFILE_ID = 'main';

export const GAMIFICATION_PROFILE_DEFAULT = Object.freeze({
  id: GAMIFICATION_PROFILE_ID,
  featured_achievements_json: '[]',
  updated_date: null,
});

export const GAMIFICATION_STORE_TABLES = {
  gamificationProfile: {
    table: 'gamification_profile',
    columns: [
      ['id', 'TEXT'],
      ['featured_achievements_json', 'TEXT'],
      ['updated_date', 'TEXT'],
    ],
    notNull: ['id', 'featured_achievements_json'],
    money: [],
    filters: [],
    order: [{ col: 'id' }],
  },
};

export function initGamificationStoreSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS gamification_profile (
      id TEXT PRIMARY KEY,
      featured_achievements_json TEXT NOT NULL DEFAULT '[]',
      updated_date TEXT
    )
  `);
  const existing = db.prepare('SELECT id FROM gamification_profile WHERE id = ?').get(GAMIFICATION_PROFILE_ID);
  if (!existing) {
    db.prepare(`
      INSERT INTO gamification_profile (id, featured_achievements_json, updated_date)
      VALUES (?, '[]', datetime('now'))
    `).run(GAMIFICATION_PROFILE_ID);
  }
}
