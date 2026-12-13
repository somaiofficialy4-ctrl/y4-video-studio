import { hyperframesEditions, remotionEditions } from '../src/design/catalog-editions.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hyperframesRecipe, remotionRecipe } from '../src/design/editorial-recipes.ts';
import { layouts } from '../src/design/visuals.ts';
import { isHyperFramesTemplate } from '../src/design/hyperframes.ts';
import { catalog, categories, filterCatalog } from '../src/design/catalog.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { galleryPreferences, noteTemplateUse, setGalleryFavorite, templateId } from '../src/main/design/gallery.ts';

test('Gallery registers only runnable template IDs and filters by engine, category and name', () => {
  assert.equal(categories.length, 25);
  assert.equal(new Set(catalog.map(({ id }) => id)).size, catalog.length);
  for (const { engine, id } of catalog) {
    assert.ok(engine === 'HyperFrames' ? isHyperFramesTemplate(id) : Object.hasOwn(layouts, id) || !!remotionRecipe(id), `Missing renderer for ${id}`);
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
  const website = filterCatalog({ engine: 'Remotion', category: 'Website Demonstration', search: '' });
  assert.ok(website.some(({ id }) => id === 'demo'));
  assert.ok(website.every(({ engine, category }) => engine === 'Remotion' && category === 'Website Demonstration'));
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


test('Gallery posters are distinct lightweight WebP files backed by render evidence', () => {
  const evidence = JSON.parse(readFileSync('CATALOG_VERIFICATION.json', 'utf8')) as {
    id: string; engine: string; format: string; width: number; height: number; fps: number; frames: number; posterHash: string;
  }[];
  const records = new Map(evidence.map((sample) => [`${sample.id}/${sample.format}`, sample]));
  assert.equal(records.size, evidence.length, 'Duplicate catalog verification receipt');
  const hashes = new Set<string>();
  for (const { id, engine } of catalog) for (const format of ['landscape', 'portrait'] as const) {
    const file = join('src/renderer/template-thumbnails', `${id}-${format}.webp`);
    const pending = id.includes('-edition-') && !records.has(`${id}/${format}`);
    if (pending && process.env.Y4_REQUIRE_VERIFIED_CATALOG !== '1') {
      assert.ok(!existsSync(file), `Unverified poster for ${id}/${format}`);
      continue;
    }
    const image = readFileSync(file);
    assert.equal(image.toString('ascii', 8, 12), 'WEBP');
    assert.ok(image.length > 256 && image.length <= 32 * 1024, `${id} · ${format} must use a lightweight poster`);
    const hash = createHash('sha256').update(image).digest('hex');
    assert.ok(!hashes.has(hash), `Duplicate poster for ${id} · ${format}`);
    hashes.add(hash);
    if (remotionRecipe(id) || hyperframesRecipe(id)) {
      const sample = records.get(`${id}/${format}`);
      assert.ok(sample, `Missing an actual render receipt for ${id}/${format}`);
      assert.equal(sample.engine, engine);
      assert.equal(sample.posterHash, hash);
      assert.equal(sample.fps, 30);
      assert.equal(sample.frames, 8);
      assert.equal(sample.width, format === 'landscape' ? 768 : 432);
      assert.equal(sample.height, format === 'landscape' ? 432 : 768);
    }
  }
});


test('Authored editorial layouts have distinct geometry and bounded, non-overlapping regions in both formats', () => {
  const editorials = catalog.flatMap(({ id }) => {
    const recipe = remotionRecipe(id) ?? hyperframesRecipe(id);
    return recipe ? [{ id, recipe }] : [];
  });
  assert.ok(editorials.length >= 40);
  for (const format of ['landscape', 'portrait'] as const) {
    const geometries = new Set<string>();
    const editions = new Set<string>();
    for (const { id, recipe } of editorials) {
      const rects = recipe[format];
      const signature = JSON.stringify(rects);
      if (recipe.treatment) {
        const visual = JSON.stringify([rects, recipe.frame, recipe.motif, recipe.reveal, recipe.treatment, recipe.chapterMotif]);
        assert.ok(!editions.has(visual), `Duplicated edition structure for ${id} · ${format}`);
        editions.add(visual);
      } else {
        assert.ok(!geometries.has(signature), `Duplicated visual geometry for ${id} · ${format}`);
        geometries.add(signature);
      }
      for (const [index, [x, y, w, h]] of rects.entries()) {
        assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 100 && y + h <= 100, id);
        for (const [left, top, wide, tall] of rects.slice(index + 1)) {
          assert.ok(x >= left + wide || left >= x + w || y >= top + tall || top >= y + h,
            `Overlapping visual regions for ${id} · ${format}`);
        }
      }
    }
  }
});

test('catalog edition geometry and motion signatures are unique after removing names and labels', () => {
  for (const editions of [remotionEditions, hyperframesEditions]) {
    const signatures = editions.map(({ recipe }) => JSON.stringify(Object.entries(recipe).filter(([key]) => !['name', 'label', 'category'].includes(key))));
    assert.equal(new Set(signatures).size, editions.length);
  }
});

test('Batch 03 separates repeated poster layouts even when labels, effects and small offsets are ignored', () => {
  const groups = [
    ['3d-motion-graphics-7', '3d-motion-graphics-18'],
    ['ai-news-and-updates-6', 'ai-news-and-updates-15'],
    ['ai-product-showcase-17', 'ai-product-showcase-18', 'minimalist-professional-12'],
    ['breaking-news-4', 'breaking-news-7'],
    ['digital-business-11', 'documentary-technology-6', 'programming-and-development-3'],
    ['gaming-news-3', 'gaming-news-4', 'minimalist-professional-9', 'minimalist-professional-12'],
    ['software-comparison-2', 'software-comparison-11'],
    ['technology-explainers-10', 'technology-explainers-13'],
    ['technology-explainers-11', 'technology-history-18'],
    ['technology-explainers-4', 'technology-history-11'],
    ['animated-infographics-4', 'animated-infographics-5'],
  ];
  for (const group of groups) for (const format of ['landscape', 'portrait'] as const) {
    const layouts = group.map((suffix) => {
      const edition = remotionEditions.find(({ id }) => id === 'rm-edition-' + suffix);
      assert.ok(edition, suffix);
      return edition.recipe[format];
    });
    for (const [i, left] of layouts.entries()) for (const right of layouts.slice(i + 1)) {
      // Require two regions to move or resize by at least ten percentage points.
      const changed = left.filter((rect, region) =>
        rect.some((value, axis) => Math.abs(value - right[region][axis]) >= 10));
      assert.ok(changed.length >= 2, group.join(', ') + ' ' + format);
    }
  }
});

test('edition layouts reduce catalog-wide repetition without counting typography or small offsets', () => {
  const editions = [...remotionEditions, ...hyperframesEditions];
  assert.equal(editions.length, 929);
  for (const format of ['landscape', 'portrait'] as const) {
    const layouts = editions.map(({ recipe }) => recipe[format]);
    let similar = 0;
    for (const [index, left] of layouts.entries()) {
      for (const right of layouts.slice(index + 1)) {
        if (left.every((rect, region) =>
          rect.every((value, axis) => Math.abs(value - right[region][axis]) < 10))) similar++;
      }
    }
    // Baseline de01d6b had 14,059 landscape and 32,447 portrait pairs.
    assert.ok(similar <= (format === 'landscape' ? 13620 : 32072), format + ' similar pairs ' + similar);
  }
});
