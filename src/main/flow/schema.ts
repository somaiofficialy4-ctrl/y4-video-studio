import type { DatabaseSync } from 'node:sqlite';

export function migrateFlow(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS flow_credits (
      id INTEGER PRIMARY KEY CHECK(id=1), balance INTEGER, updatedAt TEXT,
      daily INTEGER NOT NULL, monthly INTEGER NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO flow_credits VALUES (1, NULL, NULL, 20, 200);
    CREATE TABLE IF NOT EXISTS flow_requests (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id),
      createdAt TEXT NOT NULL, settledAt TEXT, credits INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('reserved','used','cancelled')), payload TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS flow_requests_project ON flow_requests(project, createdAt DESC);
    PRAGMA user_version = 8;
    COMMIT;
  `);
}
