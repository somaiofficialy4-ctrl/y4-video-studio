import type { DatabaseSync } from 'node:sqlite';
export function migratePublishing(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS thumbnail_revisions (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), alternative TEXT NOT NULL,
      parent TEXT REFERENCES thumbnail_revisions(id), revision INTEGER NOT NULL, created INTEGER NOT NULL,
      spec TEXT NOT NULL, approval TEXT, rendered TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS thumbnail_project ON thumbnail_revisions(project,created);
    CREATE TABLE IF NOT EXISTS thumbnail_heads (
      project TEXT NOT NULL REFERENCES projects(id), alternative TEXT NOT NULL,
      head TEXT NOT NULL REFERENCES thumbnail_revisions(id), PRIMARY KEY(project,alternative)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS thumbnail_assets (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), label TEXT NOT NULL, provenance TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS thumbnail_favorites (
      project TEXT NOT NULL REFERENCES projects(id), template TEXT NOT NULL, PRIMARY KEY(project,template)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS publication_drafts (
      project TEXT NOT NULL REFERENCES projects(id), platform TEXT NOT NULL, version INTEGER NOT NULL, metadata TEXT NOT NULL,
      approval TEXT, exported TEXT, folder TEXT, url TEXT, PRIMARY KEY(project,platform)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS publication_history (
      project TEXT NOT NULL REFERENCES projects(id), platform TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL,
      detail TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS export_receipts (
      job TEXT PRIMARY KEY REFERENCES export_jobs(id), landscape TEXT NOT NULL, portrait TEXT NOT NULL
    ) STRICT;
    PRAGMA user_version = 18;
    COMMIT;
  `);
}
