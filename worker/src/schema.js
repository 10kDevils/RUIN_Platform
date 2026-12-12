// Generated from schema.sql: the tables the Worker creates on first use.
export const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS scribes ( id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, last_snap INTEGER, last_seen INTEGER, revoked INTEGER NOT NULL DEFAULT 0 )",
  "CREATE TABLE IF NOT EXISTS copies ( scribe_id INTEGER NOT NULL, event_id TEXT NOT NULL, snap INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (scribe_id, event_id) )",
  "CREATE TABLE IF NOT EXISTS removals ( scribe_id INTEGER NOT NULL, event_id TEXT NOT NULL, snap INTEGER NOT NULL, PRIMARY KEY (scribe_id, event_id) )",
  "CREATE TABLE IF NOT EXISTS events ( id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL, alive INTEGER NOT NULL DEFAULT 1, message_id TEXT, posted_hash TEXT, reminded INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL )",
  "CREATE INDEX IF NOT EXISTS events_at ON events (at)",
  "CREATE INDEX IF NOT EXISTS copies_event ON copies (event_id)",
  "CREATE TABLE IF NOT EXISTS settings ( k TEXT PRIMARY KEY, v TEXT )",
  "CREATE TABLE IF NOT EXISTS reminders ( event_id TEXT PRIMARY KEY, message_id TEXT )",
  "CREATE TABLE IF NOT EXISTS rosters ( guild TEXT PRIMARY KEY, t INTEGER NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL )"
];
