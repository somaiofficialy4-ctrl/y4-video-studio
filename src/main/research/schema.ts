import type { DatabaseSync } from 'node:sqlite';

export function migrateResearch(db: DatabaseSync): void {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE research_reports (
      id TEXT PRIMARY KEY, project TEXT REFERENCES projects(id), conversation TEXT REFERENCES conversations(id),
      created INTEGER NOT NULL, payload TEXT NOT NULL
    ) STRICT;
    CREATE INDEX reports_project ON research_reports(project, created DESC);
    CREATE INDEX reports_conversation ON research_reports(conversation, created DESC);
    CREATE TABLE research_cache (key TEXT PRIMARY KEY, created INTEGER NOT NULL, payload TEXT NOT NULL) STRICT;
    CREATE TABLE script_versions (
      project TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(project, revision)
    ) STRICT;
    CREATE TABLE production_actions (
      message INTEGER PRIMARY KEY REFERENCES chat_messages(id), payload TEXT NOT NULL, result TEXT
    ) STRICT;
    PRAGMA user_version = 3;
    COMMIT;
  `);
}
