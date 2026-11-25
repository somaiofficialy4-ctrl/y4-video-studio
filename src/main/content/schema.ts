import type { DatabaseSync } from 'node:sqlite';

export function migrateContent(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS content_sources (
      project TEXT NOT NULL REFERENCES projects(id),
      id TEXT NOT NULL,
      created INTEGER NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY(project,id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS content_sources_created ON content_sources(project,created DESC);
    CREATE TABLE IF NOT EXISTS content_reviews (
      project TEXT NOT NULL,
      revision INTEGER NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY(project,revision),
      FOREIGN KEY(project,revision) REFERENCES script_versions(project,revision)
    ) STRICT;
    PRAGMA user_version = 12;
    COMMIT;
  `);
}

export function migrateDraftResearch(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS content_preview (
      project TEXT PRIMARY KEY, revision INTEGER NOT NULL,
      FOREIGN KEY(project,revision) REFERENCES script_versions(project,revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS content_claim_checks (
      project TEXT NOT NULL, revision INTEGER NOT NULL, claim TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(project,revision,claim),
      FOREIGN KEY(project,revision) REFERENCES script_versions(project,revision)
    ) STRICT;
    PRAGMA user_version = 13;
    COMMIT;
  `);
}
