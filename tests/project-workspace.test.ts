import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { newWorkflow } from '../src/contracts.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { workflow } from '../src/main/validation.ts';

test('workspace migration and restart preserve project stage, mode, archive state and existing briefs', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'y4-workflow-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'studio.sqlite');
  const previous = new StudioDatabase(path);
  const original = previous.create({ title: 'Existing project', category: 'Technology', notes: 'Saved brief' });
  previous.db.exec('DROP TABLE IF EXISTS publishing_queue; DROP TABLE project_workflows; PRAGMA user_version=20;');
  previous.close();
  const migrated = new StudioDatabase(path);
  assert.deepEqual(migrated.open(original.id), original);
  assert.deepEqual(migrated.workflows(), {});
  const other = migrated.create({ title: 'Another project', category: 'AI', notes: '' });
  const saved = workflow({ ...newWorkflow, format: 'portrait', mode: 'Automatic', stage: 7, paused: true, automaticStarted: true });
  migrated.saveWorkflow(original.id, saved);
  migrated.saveWorkflow(other.id, { ...newWorkflow, archived: true });
  migrated.close();
  const reopened = new StudioDatabase(path);
  try {
    assert.deepEqual(reopened.workflows()[original.id], saved);
    assert.equal(reopened.workflows()[other.id].archived, true);
    assert.deepEqual(reopened.open(original.id), original);
    assert.throws(() => workflow({ ...newWorkflow, stage: 9 }), /Invalid workspace/);
    assert.throws(() => workflow({ ...newWorkflow, paused: 'true' }), /Invalid workspace/);
    assert.throws(() => workflow({ ...newWorkflow, automaticStarted: 'true' }), /automatic production state/);
  } finally { reopened.close(); }
});
