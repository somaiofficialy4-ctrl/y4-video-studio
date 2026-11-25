import type { DatabaseSync } from 'node:sqlite';

export function migrateTimeline(db: DatabaseSync) {
  const columns = new Set(db.prepare('PRAGMA table_info(voice_versions)').all().map(({ name }) => name));
  const assets = db.prepare('PRAGMA table_info(voice_assets)').all();
  db.exec(`
    BEGIN IMMEDIATE;
    ${columns.has('calibrationApprovedAt') ? '' : `ALTER TABLE voice_versions ADD COLUMN calibrationApprovedAt INTEGER;
      UPDATE voice_versions SET calibrationApprovedAt=created WHERE status='approved';`}
    ${assets.some(({ name }) => name === 'calibrationProfile') ? '' : 'ALTER TABLE voice_assets ADD COLUMN calibrationProfile TEXT;'}
    CREATE TABLE IF NOT EXISTS timeline_versions (
      project TEXT NOT NULL REFERENCES projects(id),
      version INTEGER NOT NULL,
      parent INTEGER,
      created INTEGER NOT NULL,
      operation TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY(project,version),
      FOREIGN KEY(project,parent) REFERENCES timeline_versions(project,version)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS timeline_heads (
      project TEXT PRIMARY KEY REFERENCES projects(id),
      version INTEGER NOT NULL,
      epoch INTEGER NOT NULL,
      redo TEXT NOT NULL,
      FOREIGN KEY(project,version) REFERENCES timeline_versions(project,version)
    ) STRICT;
    PRAGMA user_version = 11;
    COMMIT;
  `);
}
