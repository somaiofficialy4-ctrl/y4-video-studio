import type { DatabaseSync } from 'node:sqlite';

export function migrateVoice(db: DatabaseSync): void {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS voice_settings (
      project TEXT PRIMARY KEY REFERENCES projects(id), rate INTEGER NOT NULL CHECK(rate BETWEEN -10 AND 10)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS voice_dictionary (
      term TEXT PRIMARY KEY, spoken TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS voice_assets (
      project TEXT NOT NULL REFERENCES projects(id), hash TEXT NOT NULL, asset TEXT NOT NULL UNIQUE,
      duration REAL NOT NULL, PRIMARY KEY(project,hash)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS voice_versions (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), scriptRevision INTEGER NOT NULL,
      asset TEXT NOT NULL REFERENCES voice_assets(asset), rate INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('preview','approved','rejected')), created INTEGER NOT NULL,
      FOREIGN KEY(project,scriptRevision) REFERENCES script_versions(project,revision)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS voice_by_project ON voice_versions(project,created DESC);
    INSERT OR IGNORE INTO voice_dictionary VALUES
      ('GTA VI','Jii Tii Ey Siks'), ('AI','Ey Ay'), ('API','Ey Pii Ay'),
      ('ESRB','Ii Es Aar Bii'), ('PEGI','Pegi'), ('Y4','Waay Foor'), ('da’da','da’da');
    PRAGMA user_version = 6;
    COMMIT;
  `);
}
