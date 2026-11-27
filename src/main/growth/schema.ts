import type { DatabaseSync } from 'node:sqlite';

export function migrateGrowth(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS growth_accounts (
      id TEXT PRIMARY KEY, platform TEXT NOT NULL, label TEXT NOT NULL,
      UNIQUE(platform,label)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS growth_batches (
      id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES growth_accounts(id),
      hash TEXT NOT NULL, recorded TEXT NOT NULL, UNIQUE(account,hash)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS growth_facts (
      seq INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES growth_accounts(id),
      batch TEXT REFERENCES growth_batches(id) ON DELETE CASCADE,
      day TEXT NOT NULL, post TEXT NOT NULL, metric TEXT NOT NULL, unit TEXT NOT NULL,
      basis TEXT NOT NULL, value REAL, status TEXT NOT NULL, source TEXT NOT NULL, recorded TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS growth_facts_window ON growth_facts(account, day, post, metric, unit, basis, seq DESC);
    CREATE TABLE IF NOT EXISTS growth_notes (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL, day TEXT NOT NULL, url TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS growth_targets (
      account TEXT NOT NULL REFERENCES growth_accounts(id), metric TEXT NOT NULL, day TEXT NOT NULL,
      target INTEGER NOT NULL CHECK(target > 0), PRIMARY KEY(account, metric, day)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS growth_post_tests (
      account TEXT NOT NULL REFERENCES growth_accounts(id), native TEXT NOT NULL, cohort TEXT NOT NULL,
      published TEXT NOT NULL, views INTEGER NOT NULL CHECK(views >= 0), evidence TEXT NOT NULL,
      PRIMARY KEY(account, native)
    ) STRICT;
    PRAGMA user_version = 20;
    COMMIT;
  `);
}
