import type { DatabaseSync } from 'node:sqlite';

export function migrateDesign(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS project_designs (
      project TEXT PRIMARY KEY REFERENCES projects(id), revision INTEGER NOT NULL,
      settings TEXT NOT NULL, logo TEXT, approval TEXT
    ) STRICT;
    PRAGMA user_version = 9;
    COMMIT;
  `);
}
