import { migrateGrowth } from './growth/schema.ts';
import { migrateOperations } from './operations/schema.ts';
import { migratePublishing } from './publishing/schema.ts';
import { migrateExport } from './export/schema.ts';
import { migrateDirector } from './director/schema.ts';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { migrateAi } from './ai-schema.ts';
import { migrateResearch } from './research/schema.ts';
import { migrateGeminiVoice, migrateVoice, migrateVoiceTempo } from './voice/schema.ts';
import { migrateContent, migrateDraftResearch } from './content/schema.ts';
import { migrateTimeline } from './timeline/schema.ts';
import { migrateDesignGallery } from './design/gallery.ts';
import { migrateDesign } from './design/schema.ts';
import { migrateFlow } from './flow/schema.ts';
import { migrateMedia } from './media/schema.ts';
import type { Brief, Project, Settings, Workflow } from '../contracts.ts';

export const studioSchemaVersion = 23;

export class StudioDatabase {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
      if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version > studioSchemaVersion) {
        throw new Error('This database requires a different Y4 Video Studio version.');
      }
      if (version === 0) {
        this.db.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE projects (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, notes TEXT NOT NULL,
            createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
          ) STRICT;
          CREATE INDEX projects_by_update ON projects(updatedAt DESC, id);
          CREATE TABLE settings (
            id INTEGER PRIMARY KEY CHECK(id = 1), mode TEXT NOT NULL,
            renderConcurrency INTEGER NOT NULL CHECK(renderConcurrency IN (1, 2))
          ) STRICT;
          INSERT INTO settings VALUES (1, 'Approval', 2);
          PRAGMA user_version = 1;
          COMMIT;
        `);
      }
      if (version < 2) migrateAi(this.db);
      if (version < 3) migrateResearch(this.db);
      if (version < 4) this.db.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE ai_usage ADD COLUMN diagnostic TEXT;
        PRAGMA user_version = 4;
        COMMIT;
      `);
      if (version < 5) this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS project_research (
          project TEXT NOT NULL REFERENCES projects(id), report TEXT NOT NULL REFERENCES research_reports(id),
          PRIMARY KEY(project, report)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS action_projects (
          message INTEGER PRIMARY KEY REFERENCES production_actions(message),
          project TEXT NOT NULL REFERENCES projects(id)
        ) STRICT;
        PRAGMA user_version = 5;
        COMMIT;
      `);
      if (version < 6) migrateVoice(this.db);
      if (version < 7) migrateMedia(this.db);
      if (version < 8) migrateFlow(this.db);
      if (version < 9) migrateDesign(this.db);
      if (version < 10) migrateGeminiVoice(this.db);
      if (version < 11) migrateTimeline(this.db);
      if (version < 12) migrateContent(this.db);
      if (version < 13) migrateDraftResearch(this.db);
      if (version < 14) migrateDesignGallery(this.db);
      if (version < 15) migrateDirector(this.db);
      if (version < 16) migrateExport(this.db);
      if (version < 17) migrateVoiceTempo(this.db);
      if (version < 18) migratePublishing(this.db);
      if (version < 19) migrateOperations(this.db);
      if (version < 20) migrateGrowth(this.db);
      if (version < 21) this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS project_workflows (project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, state TEXT NOT NULL) STRICT;
        PRAGMA user_version = 21;
        COMMIT;
      `);
      if (version < 22) this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS publishing_queue (
          id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id),
          version INTEGER NOT NULL, channel TEXT NOT NULL, master TEXT NOT NULL, title TEXT NOT NULL,
          status TEXT NOT NULL, scheduledAt INTEGER, visibility TEXT NOT NULL, madeForKids INTEGER NOT NULL, synthetic INTEGER NOT NULL,
          created INTEGER NOT NULL, updated INTEGER NOT NULL, detail TEXT NOT NULL,
          uploaded INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, result TEXT,
          UNIQUE(project,channel,master)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS publishing_due ON publishing_queue(status,scheduledAt);
        PRAGMA user_version = 22;
        COMMIT;
      `);
      if (version < 23) this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS voice_preferences (
          project TEXT PRIMARY KEY REFERENCES projects(id),
          provider TEXT NOT NULL CHECK(provider IN ('edge','gemini')),
          settings TEXT NOT NULL
        ) STRICT;
        PRAGMA user_version = 23;
        COMMIT;
      `);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  list(): Project[] {
    return this.db.prepare('SELECT * FROM projects ORDER BY updatedAt DESC, id').all() as unknown as Project[];
  }

  open(id: string): Project {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!row) throw new Error('Project could not be found.');
    return row as unknown as Project;
  }

  create(input: Brief): Project {
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO projects (id, title, category, notes, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, input.title, input.category, input.notes, timestamp, timestamp);
    return this.open(id);
  }

  save(input: Brief & Pick<Project, 'id' | 'revision'>): Project {
    const row = this.db.prepare(`
      UPDATE projects SET title = ?, category = ?, notes = ?, updatedAt = ?, revision = revision + 1
      WHERE id = ? AND revision = ? RETURNING *
    `).get(input.title, input.category, input.notes, new Date().toISOString(), input.id, input.revision);
    if (!row) throw new Error('This project changed. Reopen it before saving.');
    return row as unknown as Project;
  }

  workflows(): Record<string, Workflow> {
    const rows = this.db.prepare('SELECT project,state FROM project_workflows').all();
    return Object.fromEntries(rows.map(({ project, state }) => [project, JSON.parse(String(state)) as Workflow]));
  }

  saveWorkflow(id: string, state: Workflow): Workflow {
    this.open(id);
    this.db.prepare(`INSERT INTO project_workflows VALUES (?,?) ON CONFLICT(project) DO UPDATE SET state=excluded.state`)
      .run(id, JSON.stringify(state));
    return state;
  }

  getSettings(): Settings {
    return this.db.prepare('SELECT mode, renderConcurrency FROM settings WHERE id = 1').get() as unknown as Settings;
  }

  saveSettings(input: Settings): Settings {
    this.db.prepare('UPDATE settings SET mode = ?, renderConcurrency = ? WHERE id = 1')
      .run(input.mode, input.renderConcurrency);
    return this.getSettings();
  }

  close(): void {
    this.db.close();
  }
}
