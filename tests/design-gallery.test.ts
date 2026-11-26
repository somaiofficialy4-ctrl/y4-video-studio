import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalog, categories, filterCatalog } from '../src/design/catalog.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { galleryPreferences, noteTemplateUse, setGalleryFavorite, templateId } from '../src/main/design/gallery.ts';

test('Gallery registers only runnable template IDs and filters by engine, category and name', () => {
  assert.equal(categories.length, 25);
  assert.equal(new Set(catalog.map(({ id }) => id)).size, catalog.length);
  assert.deepEqual(filterCatalog({ engine: 'HyperFrames', category: 'Website Demonstration', search: 'interface WALK' })
    .map(({ id }) => id), ['hf-interface-walkthrough']);
  assert.deepEqual(filterCatalog({ engine: 'Remotion', category: 'Website Demonstration', search: '' })
    .map(({ id }) => id), ['demo']);
  assert.throws(() => templateId('unknown'), /known template/);
});

test('Gallery preferences persist and do not change project data or erase recent usage when unfavorited', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-gallery-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'studio.sqlite');
  const current = new StudioDatabase(file);
  const project = current.create({ title: 'Keep this project', category: 'Technology', notes: '' });
  assert.deepEqual(galleryPreferences(current.db), { favorites: [], recent: [] });
  setGalleryFavorite(current.db, 'hf-interface-walkthrough', true);
  noteTemplateUse(current.db, 'hf-interface-walkthrough');
  current.close();

  const restored = new StudioDatabase(file);
  try {
    assert.deepEqual(restored.open(project.id), project);
    assert.deepEqual(galleryPreferences(restored.db), { favorites: ['hf-interface-walkthrough'], recent: ['hf-interface-walkthrough'] });
    assert.deepEqual(setGalleryFavorite(restored.db, 'hf-interface-walkthrough', false), {
      favorites: [], recent: ['hf-interface-walkthrough'],
    });
  } finally { restored.close(); }
});
