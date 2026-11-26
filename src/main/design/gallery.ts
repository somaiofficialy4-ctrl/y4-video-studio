import type { DatabaseSync } from 'node:sqlite';
import { catalog, type TemplateId } from '../../design/catalog.ts';

export function migrateDesignGallery(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS design_gallery_history (
      template TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0, 1)),
      lastUsed INTEGER
    ) STRICT;
    PRAGMA user_version = 14;
    COMMIT;
  `);
}

export function templateId(value: unknown): TemplateId {
  const entry = catalog.find(({ id }) => id === value);
  if (!entry) throw new Error('Choose a known template.');
  return entry.id;
}

export function galleryPreferences(db: DatabaseSync) {
  const rows = db.prepare('SELECT template, favorite, lastUsed FROM design_gallery_history ORDER BY lastUsed DESC, template').all();
  const available = new Set<string>(catalog.map(({ id }) => id));
  const recognized = rows.filter(({ template }) => typeof template === 'string' && available.has(template));
  return {
    favorites: recognized.filter(({ favorite }) => favorite === 1).map(({ template }) => template as TemplateId),
    recent: recognized.filter(({ lastUsed }) => lastUsed != null).slice(0, 20).map(({ template }) => template as TemplateId),
  };
}

export function setGalleryFavorite(db: DatabaseSync, id: TemplateId, favorite: boolean) {
  db.prepare(`INSERT INTO design_gallery_history (template, favorite) VALUES (?,?)
    ON CONFLICT(template) DO UPDATE SET favorite=excluded.favorite`).run(id, Number(favorite));
  return galleryPreferences(db);
}

export function noteTemplateUse(db: DatabaseSync, id: TemplateId) {
  db.prepare(`INSERT INTO design_gallery_history (template, lastUsed) VALUES (?,?)
    ON CONFLICT(template) DO UPDATE SET lastUsed=excluded.lastUsed`).run(id, Date.now());
}
