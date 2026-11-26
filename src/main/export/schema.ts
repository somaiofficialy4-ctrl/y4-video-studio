import type { DatabaseSync } from 'node:sqlite';

export function migrateExport(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS export_jobs (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL REFERENCES projects(id),
      fingerprint TEXT NOT NULL,
      folder TEXT NOT NULL,
      staging TEXT,
      status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'complete', 'failed', 'cancelled')),
      detail TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS export_single_job ON export_jobs((1)) WHERE status IN ('queued', 'running');
    CREATE INDEX IF NOT EXISTS export_project_jobs ON export_jobs(project);
    PRAGMA user_version = 16;
    COMMIT;
  `);
}
