import type { DatabaseSync } from 'node:sqlite';

export function migrateMedia(db: DatabaseSync): void {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS media_items (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), hash TEXT NOT NULL,
      payload TEXT NOT NULL, UNIQUE(project, hash)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS media_plans (
      project TEXT PRIMARY KEY REFERENCES projects(id), voice TEXT NOT NULL REFERENCES voice_versions(id),
      payload TEXT NOT NULL
    ) STRICT;
    PRAGMA user_version = 7;
    COMMIT;
  `);
}
