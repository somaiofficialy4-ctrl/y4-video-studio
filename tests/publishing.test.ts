import { PublishingService } from '../src/main/publishing/packages.ts';
import { ResearchData } from '../src/main/research/data.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { thumbnailCatalog, thumbnailSize } from '../src/thumbnail/catalog.ts';
import { thumbnailLayout } from '../src/thumbnail/art.tsx';
import { platformPresets } from '../src/publishing-contracts.ts';
import { metadataInput, metadataIssues, publicationUrl, thumbSpec } from '../src/main/publishing/validation.ts';
import { checkPresentation } from '../src/main/export/verify.ts';
import { contextualQuality } from '../src/main/design/quality.ts';
import { StudioDatabase } from '../src/main/database.ts';

test('Thumbnail catalog contains 300 distinct authored layout variants evenly split across 25 categories and two engines', () => {
  assert.equal(thumbnailCatalog.length, 300);
  assert.equal(new Set(thumbnailCatalog.map(({ id }) => id)).size, 300);
  assert.equal(new Set(thumbnailCatalog.map(({ landscape, portrait, motif, frame }) =>
    JSON.stringify([landscape, portrait, motif, frame]))).size, 300);
  for (const engine of ['Remotion', 'HyperFrames']) {
    const entries = thumbnailCatalog.filter((entry) => entry.engine === engine);
    assert.equal(entries.length, 150);
    assert.equal(new Set(entries.map(({ category }) => category)).size, 25);
    assert.equal(new Set(entries.map(({ landscape, portrait, motif, frame }) =>
      JSON.stringify([landscape, portrait, motif, frame]))).size, 150);
  }
  for (const template of thumbnailCatalog) for (const platform of ['youtube', 'tiktok'] as const) {
    const spec = thumbSpec({ template: template.id, platform, format: platformPresets[platform].format, headline: 'Wararka ayuu kuu sheegay',
      typography: { design: 'automatic', font: 'inter' }, image: null, framing: 'cover', x: 50, y: 50, zoom: 100,
      logo: 'left', background: '#FFFFFF' });
    const { layout, size } = thumbnailLayout(spec);
    const [left, top, right, bottom] = platformPresets[platform].safe;
    assert.deepEqual(size, thumbnailSize[spec.format]);
    assert.ok(layout.safe.x >= left && layout.safe.y >= top + 8);
    assert.ok(layout.safe.x + layout.safe.w <= 100 - right && layout.safe.y + layout.safe.h <= 100 - bottom);
  }
  assert.throws(() => thumbSpec({ template: 'prototype', platform: 'youtube', format: 'landscape' }), /registered thumbnail/);
  assert.throws(() => thumbSpec({ platform: 'youtube', format: 'portrait' }), /orientation/);
});

test('metadata limits, caption aggregation and manual URLs enforce platform-specific constraints', () => {
  const metadata = metadataInput({ title: 'Maxaa cusub?', description: 'Waxaan eegeynaa farsamada.',
    hashtags: ['#AfSoomaali', '#Tech'], keywords: ['Somali Tech'], thumbnail: null, master: null, checklist: true });
  assert.deepEqual(metadataIssues(metadata, 'youtube'), []);
  assert.ok(metadataIssues({ ...metadata, description: 'é'.repeat(2600) }, 'youtube')[0].includes('UTF-8'));
  assert.ok(metadataIssues({ ...metadata, description: 'A'.repeat(2200) }, 'tiktok').length);
  assert.ok(metadataIssues({ ...metadata, hashtags: Array.from({ length: 6 }, (_, i) => '#Tech' + i) }, 'instagram').length);
  assert.equal(publicationUrl('https://youtu.be/video123#fragment', 'youtube'), 'https://youtu.be/video123');
  assert.throws(() => publicationUrl('https://www.youtube.com/settings', 'youtube'), /specific published video/);
  assert.throws(() => publicationUrl('https://www.youtube.com@evil.invalid/watch?v=x', 'youtube'), /belonging/);
  assert.throws(() => publicationUrl('https://youtu.be/video123', 'tiktok'), /belonging/);
});

test('production validation rejects uneven PTS and missing opening keyframes and retains source-context findings', () => {
  const frames = Array.from({ length: 1800 }, (_, index) =>
    ({ best_effort_timestamp_time: (index / 30).toFixed(6), key_frame: index % 60 === 0 ? 1 : 0 }));
  assert.doesNotThrow(() => checkPresentation(frames, 'landscape'));
  assert.throws(() => checkPresentation([{ ...frames[0], key_frame: 0 }, ...frames.slice(1)], 'portrait'), /opening keyframe/);
  frames[36].best_effort_timestamp_time = frames[35].best_effort_timestamp_time;
  assert.throws(() => checkPresentation(frames, 'landscape'), /irregular presentation/);
  const freeze = { check: 'frozen' as const, from: 5, to: 7, detail: 'Inspect freeze.' };
  const black = { check: 'black' as const, from: 8, to: 9, detail: 'Inspect black frames.' };
  const messages = contextualQuality([freeze, black], [{ ...freeze, from: 4.9 }]);
  assert.match(messages[0].detail, /approved footage/);
  assert.deepEqual(messages[1], black);
});

test('Phase 9B SQLite rows survive app restart with previous projects intact', () => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-publishing-db-'));
  try {
    const path = join(folder, 'studio.sqlite');
    const first = new StudioDatabase(path);
    const project = first.create({ title: 'Original project', category: 'Technology', notes: '' }).id;
    first.db.prepare('INSERT INTO thumbnail_revisions VALUES (?,?,?,NULL,1,0,?,NULL,NULL)').run('revision', project, 'alternative', '{}');
    first.db.prepare('INSERT INTO thumbnail_heads VALUES (?,?,?)').run(project, 'alternative', 'revision');
    first.db.prepare('INSERT INTO publication_history VALUES (?,?,?,?,?)').run(project, 'youtube', 'manually recorded', 0, 'https://youtu.be/fixture');
    first.close();
    const second = new StudioDatabase(path);
    try {
      assert.equal(second.open(project).title, 'Original project');
      assert.equal(second.db.prepare('SELECT head FROM thumbnail_heads').get()?.head, 'revision');
      assert.equal(second.db.prepare('SELECT action FROM publication_history').get()?.action, 'manually recorded');
    } finally { second.close(); }
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('optional metadata suggestions require explicit approval and use only the factual script snapshot', async () => {
  const db = new StudioDatabase(':memory:');
  try {
    const project = db.create({ title: 'Private internal project title', category: 'Technology', notes: 'Private project notes' }).id;
    new ResearchData(db.db).addVersion(project, 0, {
      narration: { hook: 'Ma ogtahay?', body: 'Tijaabada Gemini.', close: 'La wadaag.' },
      publicationHeadline: 'Tijaabada Gemini', onScreen: 'Follow Me', citations: { hook: [], body: [], close: [] },
    }, 'approved', 'review');
    let calls = 0;
    const service = new PublishingService(db, {} as never, {} as never, {} as never, {} as never, {
      async structured(_system, input, _schema, parse) {
        calls++;
        assert.match(input, /Tijaabada Gemini/);
        assert.doesNotMatch(input, /Private internal|Private project notes/);
        return parse({ title: 'Tijaabada Gemini', description: 'Waxaan eegaynaa Gemini.',
          hashtags: ['#AfSoomaali'], keywords: ['Gemini'] });
      },
    });
    await assert.rejects(service.suggest(project, 'youtube', false), /Explicitly approve/);
    assert.equal(calls, 0);
    assert.equal((await service.suggest(project, 'youtube', true)).title, 'Tijaabada Gemini');
    assert.equal(calls, 1);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS count FROM publication_drafts').get()?.count, 0);
  } finally { db.close(); }
});


test('publication planning rejects impossible dates', () => {
  const base = {
    title: 'Tijaabo',
    description: 'Tijaabada publication.',
    hashtags: [],
    keywords: [],
    thumbnail: null,
    master: null,
    checklist: true,
  };
  for (const plannedAt of [
    '2027-02-30T10:00',
    '2027-02-29T10:00',
    '2027-04-31T10:00',
    '2027-13-01T10:00',
    '2027-01-01T24:00',
  ]) {
    assert.throws(
      () => metadataInput({ ...base, plannedAt }),
      /valid local publication date/
    );
  }
  for (const plannedAt of [
    '2028-02-29T10:00',
    '2027-01-01T12:30',
  ]) {
    assert.equal(
      metadataInput({ ...base, plannedAt }).plannedAt,
      plannedAt
    );
  }
});
