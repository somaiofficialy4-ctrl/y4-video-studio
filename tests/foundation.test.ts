import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { brief, projectId, projectUpdate, settings } from '../src/main/validation.ts';
import { inspectSystem } from '../src/main/health.ts';

const input = { title: 'AI in Somali', category: 'AI', notes: 'Use a local demonstration.' } as const;

test('brief validation trims titles and rejects malformed data', () => {
  assert.deepEqual(brief({ ...input, title: ' AI in Somali ' }), input);
  for (const invalid of [null, [], { ...input, title: ' ' }, { ...input, title: 'a'.repeat(121) },
    { ...input, category: 'Other' }, { ...input, notes: 'a'.repeat(12001) }]) {
    assert.throws(() => brief(invalid));
  }
});

test('project update validates identifier and revision', () => {
  const id = '2aa712cf-69ca-4f93-a920-44fb518b6561';
  assert.equal(projectId(id), id);
  assert.throws(() => projectId('../studio.sqlite'));
  assert.throws(() => projectUpdate({ ...input, id, revision: 1.5 }));
  assert.deepEqual(projectUpdate({ ...input, id, revision: 1 }), { ...input, id, revision: 1 });
});

test('settings enforce supported mode and concurrency', () => {
  assert.deepEqual(settings({ mode: 'Approval', renderConcurrency: 2 }), { mode: 'Approval', renderConcurrency: 2 });
  assert.throws(() => settings({ mode: 'Unknown', renderConcurrency: 2 }));
  assert.throws(() => settings({ mode: 'Manual', renderConcurrency: '2' }));
});

test('projects can be created, listed, opened, saved, and reopened from disk', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-db-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'studio.sqlite');
  let db = new StudioDatabase(path);
  t.after(() => db.close());

  assert.deepEqual(db.list(), []);
  const first = db.create(input);
  const second = db.create({ ...input, title: "Today's software", category: 'Software' });
  const saved = db.save({ ...second, notes: 'Updated.' });
  assert.deepEqual(db.open(saved.id), saved);
  assert.equal(saved.revision, 2);
  assert.deepEqual(new Set(db.list().map(({ id }) => id)), new Set([first.id, second.id]));
  assert.throws(() => db.save(second), /changed/);
  assert.throws(() => db.open('missing'), /found/);
  assert.deepEqual({ ...db.getSettings() }, { mode: 'Approval', renderConcurrency: 2 });
  db.saveSettings({ mode: 'Manual', renderConcurrency: 1 });
  db.close();

  db = new StudioDatabase(path);
  assert.deepEqual(db.open(second.id), saved);
  assert.deepEqual({ ...db.getSettings() }, { mode: 'Manual', renderConcurrency: 1 });
});

test('health reports real hardware and a result for each dependency', async () => {
  const health = await inspectSystem(tmpdir());
  assert.ok(health.logicalCpus > 0);
  assert.ok(health.freeStorage > 0);
  assert.ok(health.totalMemory >= health.freeMemory);
  assert.ok(health.dependencies.some(({ name }) => name === 'FFmpeg'));
  assert.ok(health.dependencies.some(({ name, version }) => name === 'Embedded Node.js' && version));
});
