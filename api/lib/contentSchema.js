// Uma definição alimenta o esquema SQLite e a projeção dos documentos no Firestore.
function table(name, fields, required, filters, order) {
  const columns = fields.map(field => [field, field === 'revision' ? 'INTEGER' : 'TEXT']);
  return { table: name, columns, notNull: required, filters, order, money: [] };
}

export const CONTENT_TABLES = {
  contentCards: table('content_cards', [
    'id', 'title', 'profile', 'format', 'origin', 'reference_url', 'stage', 'owner', 'target_date',
    'script_text', 'script_url', 'produced_url', 'published_url', 'published_at', 'result', 'learning',
    'ai_draft', 'revision', 'created_at', 'updated_at',
  ], ['id', 'title', 'profile', 'format', 'origin', 'stage', 'owner', 'revision', 'created_at', 'updated_at'],
  ['profile', 'stage', 'owner', 'format'], [{ col: 'target_date', isNull: true }, { col: 'target_date' }, { col: 'created_at' }]),
  contentEvents: table('content_events', [
    'id', 'card_id', 'actor', 'kind', 'from_stage', 'to_stage', 'comment', 'created_at',
  ], ['id', 'card_id', 'actor', 'kind', 'created_at'], ['card_id'], [{ col: 'created_at' }]),
};

export function initContentSchema(db) {
  for (const def of Object.values(CONTENT_TABLES)) {
    const columns = def.columns.map(([name, type]) => [
      name, type, name === 'id' && 'PRIMARY KEY', def.notNull.includes(name) && 'NOT NULL',
      name === 'revision' && 'DEFAULT 0',
    ].filter(Boolean).join(' '));
    db.exec('CREATE TABLE IF NOT EXISTS ' + def.table + ' (' + columns.join(', ') + ')');
  }
  const existingCols = db.pragma('table_info(content_cards)').map(c => c.name);
  if (!existingCols.includes('ai_draft')) {
    db.exec('ALTER TABLE content_cards ADD COLUMN ai_draft TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_content_cards_profile_stage ON content_cards(profile, stage)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_content_events_card ON content_events(card_id, created_at)');
}
