import type { DatabaseSync } from 'node:sqlite';

export function migrateDirector(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS director_plans (
      project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
    PRAGMA user_version = 15;
    COMMIT;
  `);
}
