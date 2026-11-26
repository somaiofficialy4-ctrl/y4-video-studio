import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { layouts } from '../src/design/visuals.ts';
import { isHyperFramesTemplate } from '../src/design/hyperframes.ts';
import { catalog, categories, filterCatalog } from '../src/design/catalog.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { galleryPreferences, noteTemplateUse, setGalleryFavorite, templateId } from '../src/main/design/gallery.ts';

test('Gallery registers only runnable template IDs and filters by engine, category and name', () => {
  assert.equal(categories.length, 25);
  assert.equal(new Set(catalog.map(({ id }) => id)).size, catalog.length);
  for (const { engine, id } of catalog) {
    assert.ok(engine === 'HyperFrames' ? isHyperFramesTemplate(id) : Object.hasOwn(layouts, id), `Missing renderer for ${id}`);
  }
  const release = process.env.Y4_REQUIRE_COMPLETE_CATALOG === '1';
  for (const engine of ['Remotion', 'HyperFrames'] as const) {
    const entries = catalog.filter((entry) => entry.engine === engine);
    if (release) assert.equal(entries.length, 500, `${engine} release template count`);
    for (const category of categories) {
      const count = entries.filter((entry) => entry.category === category).length;
      if (release) assert.equal(count, 20, `${engine} · ${category}`);
      else assert.ok(count <= 20, `${engine} · ${category} exceeds the assigned category capacity`);
    }
  }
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


test('Every registered gallery design ships with distinct lightweight WebP render posters', () => {
  const hashes = new Set<string>();
  for (const { id } of catalog) for (const format of ['landscape', 'portrait'] as const) {
    const image = readFileSync(join('src/renderer/template-thumbnails', `${id}-${format}.webp`));
    assert.equal(image.toString('ascii', 8, 12), 'WEBP');
    assert.ok(image.length > 256 && image.length <= 32 * 1024, `${id} · ${format} must use a lightweight poster`);
    const hash = createHash('sha256').update(image).digest('hex');
    assert.ok(!hashes.has(hash), `Duplicate poster for ${id} · ${format}`);
    hashes.add(hash);
  }
});
