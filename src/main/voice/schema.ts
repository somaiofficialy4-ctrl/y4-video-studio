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

export function migrateGeminiVoice(db: DatabaseSync): void {
  const columns = new Set(db.prepare('PRAGMA table_info(voice_assets)').all().map(({ name }) => name));
  const alterations = [
    ['provider', "TEXT NOT NULL DEFAULT 'edge' CHECK(provider IN ('edge','gemini'))"],
    ['model', 'TEXT'],
    ['voice', "TEXT NOT NULL DEFAULT 'so-SO-MuuseNeural'"],
  ].filter(([name]) => !columns.has(name)).map(([name, type]) => `ALTER TABLE voice_assets ADD COLUMN ${name} ${type};`);
  db.exec(`
    BEGIN IMMEDIATE;
    ${alterations.join('\n')}
    CREATE TABLE IF NOT EXISTS voice_samples (
      project TEXT NOT NULL REFERENCES projects(id),
      provider TEXT NOT NULL CHECK(provider IN ('edge','gemini')),
      asset TEXT NOT NULL REFERENCES voice_assets(asset),
      settings TEXT, status TEXT NOT NULL CHECK(status IN ('preview','approved','rejected')),
      PRIMARY KEY(project,provider)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS preferred_gemini_voice (
      project TEXT PRIMARY KEY REFERENCES projects(id), settings TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS media_plan_history (
      project TEXT NOT NULL REFERENCES projects(id), voice TEXT NOT NULL REFERENCES voice_versions(id), payload TEXT NOT NULL,
      PRIMARY KEY(project,voice)
    ) STRICT;
    UPDATE memories SET text='Use approved Gemini TTS settings or Edge Muuse Neural for Somali narration.'
      WHERE id='seed-muuse' AND approved=0 AND updated=0
      AND text='Use only Edge TTS so-SO-MuuseNeural for narration.';
    PRAGMA user_version = 10;
    COMMIT;
  `);
}

export function migrateVoiceTempo(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS voice_adjustments (
      take TEXT PRIMARY KEY REFERENCES voice_versions(id),
      original TEXT NOT NULL REFERENCES voice_versions(id),
      originalDuration REAL NOT NULL CHECK(originalDuration > 0),
      speed REAL NOT NULL CHECK(speed BETWEEN 0.75 AND 1.25),
      target REAL,
      CHECK(take <> original)
    ) STRICT;
    PRAGMA user_version = 17;
    COMMIT;
  `);
}
