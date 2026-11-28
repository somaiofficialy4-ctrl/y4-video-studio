import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { narrationEstimate } from '../src/main/voice/estimate.ts';
import { speechHash, speechStyle } from '../src/main/voice/speech-profile.ts';
import { spokenNarration } from '../src/main/voice/pronunciation.ts';
import { defaultGeminiVoice, geminiTtsModel } from '../src/voice-contracts.ts';
import { estimatedSeconds, wordCount } from '../src/research-contracts.ts';

test('Narration calibration learns from distinct approved Charon takes with compatible delivery', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-calibration-'));
  const studio = new StudioDatabase(join(dir, 'studio.sqlite'));
  t.after(() => { studio.close(); rmSync(dir, { recursive: true, force: true }); });
  const project = (title: string) => studio.create({ title, category: 'AI', notes: '' }).id;
  const target = project('Current project');
  const similar = project('Compatible project');
  const research = new ResearchData(studio.db);
  const style = speechStyle(defaultGeminiVoice, false);
  const profile = speechHash('Charon', '', style, false);
  let index = 0;
  function take(id: string, speed: number, { status = 'preview', approved = true, voice = 'Charon',
    styleKey = profile, legacy = false }: { status?: string; approved?: boolean; voice?: string;
    styleKey?: string | null; legacy?: boolean } = {}) {
    const n = ++index;
    const script = research.addVersion(id, research.versions(id)[0]?.revision ?? 0, {
      narration: { hook: 'Ma ogtahay?', body: 'tusaale '.repeat(93).trim(), close: 'Waa dhammaad.' },
      citations: { hook: [], body: [], close: [] }, onScreen: 'Follow Me',
    }, 'approved', 'review');
    const text = spokenNarration(script);
    const duration = wordCount(text) * 60 / speed;
    const asset = 'asset-' + n;
    studio.db.prepare(`INSERT INTO voice_assets(project,hash,asset,duration,provider,model,voice,calibrationProfile)
      VALUES (?,?,?,?,'gemini',?,?,?)`).run(id, legacy ? speechHash('Charon', text, style, false) : 'hash-' + n,
      asset, duration, geminiTtsModel, voice, legacy ? null : styleKey);
    studio.db.prepare(`INSERT INTO voice_versions(id,project,scriptRevision,asset,rate,status,created,calibrationApprovedAt)
      VALUES (?,?,?,?,0,?,?,?)`).run('take-' + n, id, script.revision, asset, status, n, approved ? n : null);
    return { asset, script, duration };
  }
  assert.equal(narrationEstimate(studio, target).wordsPerMinute, 126);
  const legacy = take(target, 110, { legacy: true, status: 'approved' });
  take(target, 170, { approved: false });
  take(target, 150, { status: 'rejected' });
  take(target, 145, { voice: 'Kore' });
  take(target, 140, { styleKey: 'different delivery' });
  take(target, 270);
  studio.db.prepare(`INSERT INTO voice_versions(id,project,scriptRevision,asset,rate,status,created,calibrationApprovedAt)
    VALUES ('cached-duplicate',?,?,?,0,'preview',100,100)`).run(target, legacy.script.revision, legacy.asset);
  assert.deepEqual(narrationEstimate(studio, target), {
    basis: 'fallback', samples: 1, wordsPerMinute: 126,
    measured: { duration: legacy.duration, revision: legacy.script.revision, voice: 'Charon' },
  });
  take(similar, 130);
  assert.equal(narrationEstimate(studio, target).basis, 'compatible');
  assert.equal(narrationEstimate(studio, target).wordsPerMinute, 120);
  const source = take(target, 104, { approved: false });
  studio.db.prepare(`INSERT INTO voice_versions(id,project,scriptRevision,asset,rate,status,created)
    VALUES ('approved-adjusted',?,?,?,0,'approved',101)`).run(target, source.script.revision, source.asset);
  studio.db.prepare(`INSERT INTO voice_adjustments(take,original,originalDuration,speed,target)
    VALUES ('approved-adjusted',?,?,1.01,58)`).run('take-' + index, source.duration);
  const calibrated = narrationEstimate(studio, target);
  assert.equal(calibrated.basis, 'project');
  assert.equal(calibrated.samples, 2);
  assert.equal(calibrated.wordsPerMinute, 107);
  assert.equal(estimatedSeconds(spokenNarration(legacy.script), calibrated.wordsPerMinute),
    Math.round(wordCount(spokenNarration(legacy.script)) * 60 / 107));
});

test('Schema v10 upgrades without losing an approved Charon take or rewriting its audio metadata', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-calibration-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'studio.sqlite');
  const old = new StudioDatabase(path);
  const project = old.create({ title: 'Legacy project', category: 'AI', notes: '' }).id;
  const script = new ResearchData(old.db).addVersion(project, 0, {
    narration: { hook: 'Ma ogtahay?', body: 'tusaale '.repeat(93).trim(), close: 'Waa dhammaad.' },
    citations: { hook: [], body: [], close: [] }, onScreen: 'Follow Me',
  }, 'approved', 'review');
  const hash = speechHash('Charon', spokenNarration(script), speechStyle(defaultGeminiVoice, false), false);
  old.db.exec(`DROP TABLE publishing_queue; DROP TABLE project_workflows; DROP TABLE content_claim_checks; DROP TABLE content_preview;
    DROP TABLE content_reviews; DROP TABLE content_sources;
    DROP TABLE timeline_heads; DROP TABLE timeline_versions;
    ALTER TABLE voice_assets DROP COLUMN calibrationProfile;
    ALTER TABLE voice_versions DROP COLUMN calibrationApprovedAt;
    PRAGMA user_version=10;`);
  old.db.prepare(`INSERT INTO voice_assets VALUES (?,?,'legacy-asset',58.25,'gemini',?,'Charon')`)
    .run(project, hash, geminiTtsModel);
  old.db.prepare(`INSERT INTO voice_versions VALUES ('legacy-take',?,?,'legacy-asset',0,'approved',28)`)
    .run(project, script.revision);
  old.close();

  const upgraded = new StudioDatabase(path);
  try {
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get()?.user_version, 23);
    assert.equal(upgraded.open(project).title, 'Legacy project');
    assert.equal(upgraded.db.prepare('SELECT status FROM voice_versions').get()?.status, 'approved');
    assert.equal(upgraded.db.prepare('SELECT hash FROM voice_assets').get()?.hash, hash);
    assert.equal(upgraded.db.prepare('SELECT count(*) AS count FROM timeline_heads').get()?.count, 0);
    assert.equal(narrationEstimate(upgraded, project).samples, 1);
    assert.equal(narrationEstimate(upgraded, project).measured?.duration, 58.25);
  } finally { upgraded.close(); }
});
