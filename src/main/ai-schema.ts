import type { DatabaseSync } from 'node:sqlite';

export function migrateAi(db: DatabaseSync): void {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE ai_config (
      id INTEGER PRIMARY KEY CHECK(id = 1), confirmedFree INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT '', dailyLimit INTEGER NOT NULL DEFAULT 20,
      minuteLimit INTEGER NOT NULL DEFAULT 3, models TEXT NOT NULL DEFAULT '[]',
      blockedUntil INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    INSERT INTO ai_config (id) VALUES (1);
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY, projectId TEXT REFERENCES projects(id), title TEXT NOT NULL,
      updated INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE chat_messages (
      id INTEGER PRIMARY KEY, conversation TEXT NOT NULL REFERENCES conversations(id), role TEXT NOT NULL,
      text TEXT NOT NULL, state TEXT NOT NULL, error TEXT
    ) STRICT;
    CREATE INDEX chat_conversation ON chat_messages(conversation, id);
    CREATE TABLE memories (
      id TEXT PRIMARY KEY, projectId TEXT REFERENCES projects(id), topic TEXT NOT NULL,
      text TEXT NOT NULL, approved INTEGER NOT NULL, enabled INTEGER NOT NULL, updated INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE ai_usage (
      id INTEGER PRIMARY KEY, started INTEGER NOT NULL, kind TEXT NOT NULL, model TEXT,
      status TEXT NOT NULL, input INTEGER, output INTEGER, providerCached INTEGER, error TEXT
    ) STRICT;
    CREATE INDEX usage_started ON ai_usage(started);
    CREATE TABLE ai_cache (hash TEXT PRIMARY KEY, text TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
    INSERT INTO memories (id, topic, text, approved, enabled, updated) VALUES
      ('seed-branding','Branding','Use original Y4 branding and Sky Blue #38BDF8 accents.',0,1,0),
      ('seed-narration','Narration','Use natural Somali narration starting with “Ma ogtahay...” and preserve English technical terms.',0,1,0),
      ('seed-muuse','Pronunciation','Use only Edge TTS so-SO-MuuseNeural for narration.',0,1,0),
      ('seed-text','Visuals','Use minimal on-screen text and no automatic bottom subtitles.',0,1,0),
      ('seed-motion','Visuals','Use premium cinematic motion graphics, floating interfaces, and fluid movement.',0,1,0),
      ('seed-footage','Footage','Use authorized real moving footage where motion is needed.',0,1,0),
      ('seed-duration','Timing','Final exports must be 60 seconds at 30 FPS.',0,1,0),
      ('seed-workflow','Workflow','Default to Approval Mode and honor each required checkpoint.',0,1,0),
      ('seed-outro','Outro','End with a branded animated “Follow Me” outro.',0,1,0);
    PRAGMA user_version = 2;
    COMMIT;
  `);
}
