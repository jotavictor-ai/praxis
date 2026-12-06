export function initPushSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY NOT NULL, endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, device_label TEXT NOT NULL, generation TEXT NOT NULL,
      created_at TEXT NOT NULL, last_success_at TEXT, failure_count INTEGER NOT NULL DEFAULT 0, disabled_at TEXT
    );
    CREATE TABLE IF NOT EXISTS push_preferences (
      id TEXT PRIMARY KEY NOT NULL CHECK (id = 'default'),
      tasks_enabled INTEGER NOT NULL DEFAULT 1, lead_minutes INTEGER NOT NULL DEFAULT 10,
      habits_enabled INTEGER NOT NULL DEFAULT 1, closing_enabled INTEGER NOT NULL DEFAULT 0,
      closing_time TEXT NOT NULL DEFAULT '20:30', quiet_start TEXT NOT NULL DEFAULT '22:00',
      quiet_end TEXT NOT NULL DEFAULT '07:00', last_test_at TEXT
    );
    CREATE TABLE IF NOT EXISTS push_deliveries (
      id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
      local_date TEXT NOT NULL, item_time TEXT NOT NULL, sent_at TEXT NOT NULL,
      result TEXT NOT NULL, devices_json TEXT NOT NULL,
      UNIQUE (kind, item_id, local_date, item_time)
    );
  `);
}
