import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { AiService } from '../src/main/ai-service.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { ScriptEngine } from '../src/main/research/scripts.ts';
import { MediaService } from '../src/main/media/service.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import { readCommons } from '../src/main/media/discovery.ts';
import { prepareVideo } from '../src/main/media/video.ts';
import { muuse } from '../src/voice-contracts.ts';

test('scene plan tracks measured approved narration, rights, dimensions, and missing clips', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-media-test-'));
  const db = new StudioDatabase(':memory:');
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const project = db.create({ title: 'Gemini AI', category: 'AI', notes: '' });
  const ai = new AiService(db, { read: () => '', exists: () => false, secure: () => false }, {
    models: async () => [], stream: async function* () { throw new Error('Unexpected Gemini request'); },
  });
  const scripts = new ScriptEngine(db, new ResearchData(db.db), ai);
  const voice = new VoiceService(db, join(dir, 'voice'), {
    check: async () => ({ voice: muuse, available: true, ffmpeg: true, ffprobe: true, message: 'fixture' }),
    synthesize: async (_input, output) => { writeFileSync(output, 'audio'); },
    process: async (_input, wav, mp3) => { writeFileSync(wav, 'audio'); writeFileSync(mp3, 'audio'); return 12; },
  });
  const media = new MediaService(db, join(dir, 'clips'), async () => { throw new Error('Unexpected browser launch'); },
    async (source, preview) => {
      const portrait = readFileSync(source, 'utf8') === 'portrait';
      writeFileSync(preview, 'preview');
      return { duration: 7, width: portrait ? 480 : 854, height: portrait ? 854 : 480, codec: 'h264' };
    });
  assert.throws(() => media.plan(project.id), /Approve/);
  const script = { narration: { hook: 'Ma ogtahay Gemini?', body: 'Gemini ayaa qabta shaqo.', close: 'La wadaag asxaabta.' },
    onScreen: 'Y4 Follow Me', citations: { hook: [], body: [], close: [] } };
  scripts.save(project.id, 0, script);
  const approved = scripts.review(project.id, 1, 'approved');
  const take = await voice.generate(project.id, approved.revision, false);
  assert.throws(() => media.plan(project.id), /Approve/);
  voice.review(project.id, take.id, 'approved');
  const initial = media.plan(project.id);
  assert.equal(initial.scenes.length, 3);
  assert.equal(initial.scenes.at(-1)?.end, 12);
  assert.ok(initial.scenes.every((scene) => !scene.landscape && !scene.portrait));
  const path = join(dir, 'landscape.mp4');
  writeFileSync(path, 'landscape');
  const a = await media.importVideo(project.id, path, 'Gemini demo', null, '');
  assert.throws(() => media.review(project.id, a.id, true, ''), /permission/);
  media.review(project.id, a.id, true, 'Owned fixture');
  assert.equal(media.state(project.id).scenes[0].landscape, a.id);
  assert.equal(media.state(project.id).scenes[0].portrait, null);
  assert.equal((await media.importVideo(project.id, path, 'Gemini demo', null, '')).id, a.id);
  assert.equal(readFileSync(path, 'utf8'), 'landscape');
  const portrait = join(dir, 'portrait.mp4');
  writeFileSync(portrait, 'portrait');
  const b = await media.importVideo(project.id, portrait, 'Gemini portrait', null, 'Owned fixture');
  media.review(project.id, b.id, true, '');
  assert.equal(media.state(project.id).scenes[0].portrait, b.id);
  scripts.save(project.id, approved.revision, script);
  assert.deepEqual(media.state(project.id).scenes, []);
});

test('discovery accepts only relevant Commons videos with listed reusable licenses', () => {
  const item = (title: string, license: string, url = 'https://upload.wikimedia.org/example.webm') => ({
    title, imageinfo: [{ url, descriptionurl: 'https://commons.wikimedia.org/wiki/File:Example.webm',
      mime: 'video/webm', extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<b>Creator</b>' } } }],
  });
  const results = readCommons(JSON.stringify({ query: { pages: [
    item('Gemini AI demo', 'CC BY-SA 4.0'), item('Gemini AI demo', 'All rights reserved'),
    item('Unrelated landscape', 'CC BY-SA 4.0'), item('Gemini AI demo', 'CC BY 4.0', 'https://127.0.0.1/a.webm'),
  ] } }), 'Gemini AI');
  assert.equal(results.length, 1);
  assert.equal(results[0].attribution, 'Creator');
});

test('FFmpeg produces a playable preview for actual motion and rejects static video', async (t) => {
  const run = promisify(execFile);
  const dir = mkdtempSync(join(tmpdir(), 'y4-video-filter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, filter] of [['moving', 'testsrc2=s=320x180:d=2'], ['still', 'color=c=blue:s=320x180:d=2']]) {
    await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', filter, '-c:v', 'libx264', '-threads', '1', join(dir, name + '.mp4')]);
  }
  const preview = join(dir, 'preview.mp4');
  assert.equal((await prepareVideo(join(dir, 'moving.mp4'), preview)).width, 320);
  await run('ffmpeg', ['-v', 'error', '-i', preview, '-f', 'null', '-']);
  await assert.rejects(prepareVideo(join(dir, 'still.mp4'), join(dir, 'never.mp4')), /No meaningful motion/);
});
