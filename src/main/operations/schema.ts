import type { DatabaseSync } from 'node:sqlite';
export function migrateOperations(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS ops_settings (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS ops_providers (provider TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS ops_usage (provider TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS ops_usage_window ON ops_usage(provider,at);
    CREATE TABLE IF NOT EXISTS ops_transfers (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, logical TEXT NOT NULL, selection TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL,
      bytes INTEGER NOT NULL, hash TEXT NOT NULL, remote TEXT, version TEXT, status TEXT NOT NULL, detail TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS ops_transfer_content ON ops_transfers(account,logical,hash);
    PRAGMA user_version = 19;
    COMMIT;
  `);
}
