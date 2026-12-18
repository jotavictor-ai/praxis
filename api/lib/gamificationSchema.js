import { DEFAULT_EQUIPPED } from './shopCatalog.js';

/**
 * Esquema das tabelas de gamificação da Fase E (perfil de gamificação, moedas e loja).
 * Uma definição alimenta o SQLite e os repositórios de storage (SQLite + Firestore).
 */
export const GAMIFICATION_PROFILE_ID = 'main';

export const GAMIFICATION_PROFILE_DEFAULT = Object.freeze({
  id: GAMIFICATION_PROFILE_ID,
  featured_achievements_json: '[]',
  equipped_theme: DEFAULT_EQUIPPED.theme,
  equipped_frame: DEFAULT_EQUIPPED.frame,
  equipped_cover: DEFAULT_EQUIPPED.cover,
  updated_date: null,
});

export const GAMIFICATION_STORE_TABLES = {
  gamificationProfile: {
    table: 'gamification_profile',
    columns: [
      ['id', 'TEXT'],
      ['featured_achievements_json', 'TEXT'],
      ['equipped_theme', 'TEXT'],
      ['equipped_frame', 'TEXT'],
      ['equipped_cover', 'TEXT'],
      ['updated_date', 'TEXT'],
    ],
    notNull: ['id', 'featured_achievements_json', 'equipped_theme', 'equipped_frame', 'equipped_cover'],
    money: [],
    filters: [],
    order: [{ col: 'id' }],
  },
  coinEvents: {
    table: 'coin_events',
    columns: [
      ['id', 'TEXT'],
      ['kind', 'TEXT'],
      ['source_type', 'TEXT'],
      ['source_id', 'TEXT'],
      ['amount', 'INTEGER'],
      ['reason', 'TEXT'],
      ['created_date', 'TEXT'],
      ['reversed_date', 'TEXT'],
    ],
    notNull: ['id', 'kind', 'source_type', 'source_id', 'amount', 'created_date'],
    money: [],
    filters: ['kind', 'source_type'],
    order: [{ col: 'created_date' }, { col: 'id' }],
  },
  shopInventory: {
    table: 'shop_inventory',
    columns: [
      ['id', 'TEXT'],
      ['item_id', 'TEXT'],
      ['category', 'TEXT'],
      ['price_paid', 'INTEGER'],
      ['acquired_at', 'TEXT'],
    ],
    notNull: ['id', 'item_id', 'category', 'price_paid', 'acquired_at'],
    money: [],
    filters: ['category'],
    order: [{ col: 'acquired_at' }, { col: 'id' }],
  },
};

export function initGamificationStoreSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS gamification_profile (
      id TEXT PRIMARY KEY,
      featured_achievements_json TEXT NOT NULL DEFAULT '[]',
      equipped_theme TEXT NOT NULL DEFAULT '${DEFAULT_EQUIPPED.theme}',
      equipped_frame TEXT NOT NULL DEFAULT '${DEFAULT_EQUIPPED.frame}',
      equipped_cover TEXT NOT NULL DEFAULT '${DEFAULT_EQUIPPED.cover}',
      updated_date TEXT
    )
  `);
  const cols = db.pragma('table_info(gamification_profile)').map((c) => c.name);
  if (!cols.includes('equipped_theme')) {
    db.exec(`ALTER TABLE gamification_profile ADD COLUMN equipped_theme TEXT NOT NULL DEFAULT '${DEFAULT_EQUIPPED.theme}'`);
  }
  if (!cols.includes('equipped_frame')) {
    db.exec(`ALTER TABLE gamification_profile ADD COLUMN equipped_frame TEXT NOT NULL DEFAULT '${DEFAULT_EQUIPPED.frame}'`);
  }
  if (!cols.includes('equipped_cover')) {
    db.exec(`ALTER TABLE gamification_profile ADD COLUMN equipped_cover TEXT NOT NULL DEFAULT '${DEFAULT_EQUIPPED.cover}'`);
  }

  const existing = db.prepare('SELECT id FROM gamification_profile WHERE id = ?').get(GAMIFICATION_PROFILE_ID);
  if (!existing) {
    db.prepare(`
      INSERT INTO gamification_profile (id, featured_achievements_json, equipped_theme, equipped_frame, equipped_cover, updated_date)
      VALUES (?, '[]', ?, ?, ?, datetime('now'))
    `).run(GAMIFICATION_PROFILE_ID, DEFAULT_EQUIPPED.theme, DEFAULT_EQUIPPED.frame, DEFAULT_EQUIPPED.cover);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS coin_events (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      reason TEXT,
      created_date TEXT NOT NULL,
      reversed_date TEXT
    )
  `);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_events_active_source
    ON coin_events(source_type, source_id) WHERE reversed_date IS NULL
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS shop_inventory (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      category TEXT NOT NULL,
      price_paid INTEGER NOT NULL,
      acquired_at TEXT NOT NULL
    )
  `);
}
