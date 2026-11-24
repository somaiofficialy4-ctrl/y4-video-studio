import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { AiService } from '../src/main/ai-service.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { ScriptEngine } from '../src/main/research/scripts.ts';
import { MediaService } from '../src/main/media/service.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import { commonsTerms, readCommons } from '../src/main/media/discovery.ts';
import { prepareVideo } from '../src/main/media/video.ts';
import { muuse } from '../src/voice-contracts.ts';
import { HttpRateLimit, retryTime } from '../src/main/http-rate-limit.ts';
import { requestWithCooldown } from '../src/main/media/throttle.ts';
import { capturePage } from '../src/main/media/record.ts';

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

test('rate limiting honors Retry-After, retries once, and keeps a shared cooldown', async () => {
  let now = Date.parse('2026-11-24T12:00:00Z');
  let until = 0;
  let attempts = 0;
  const cooldown = { read: () => until, save: (next: number) => { until = next; } };
  const sleep = async (ms?: number) => { now += ms ?? 0; };
  assert.equal(retryTime('Tue, 24 Nov 2026 12:00:11 GMT', now, 5000), now + 11_000);
  assert.equal(retryTime('3', now, 5000), now + 3000);
  assert.equal(retryTime('broken', now, 5000), now + 5000);
  await assert.rejects(requestWithCooldown(async () => {
    attempts++;
    throw new HttpRateLimit(attempts === 1 ? '2' : '3600');
  }, cooldown, () => now, sleep), /HTTP 429.*13:00:02/);
  assert.equal(attempts, 2);
  await assert.rejects(requestWithCooldown(async () => { attempts++; }, cooldown, () => now, sleep), /HTTP 429/);
  assert.equal(attempts, 2);
  now = until;
  assert.equal(await requestWithCooldown(async () => 'ok', cooldown, () => now, sleep), 'ok');
});

test('scene discovery retains project anchors and ranks scene-specific Commons matches', () => {
  assert.deepEqual(commonsTerms('Google Gemini AI', 'Ma ogtahay Gemini iyo Android?'), ['google', 'gemini', 'android']);
  const file = (name: string) => ({
    title: 'Google Gemini ' + name,
    imageinfo: [{
      url: 'https://upload.wikimedia.org/' + name + '.webm',
      descriptionurl: 'https://commons.wikimedia.org/wiki/File:' + name + '.webm',
      mime: 'video/webm', extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
    }],
  });
  const body = JSON.stringify({ query: { pages: [file('Desktop'), file('Android')] } });
  assert.equal(readCommons(body, 'Google Gemini', 'Android')[0]?.title, 'Google Gemini Android');
});

test('sandboxed Chrome captures a loaded page in native Full HD at 30 FPS', {
  skip: process.env.Y4_VERIFY_RECORDING !== '1', timeout: 150_000,
}, async (t) => {
  const run = promisify(execFile);
  const dir = mkdtempSync(join(tmpdir(), 'y4-full-hd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const markup = `<!doctype html><title>Native capture fixture</title>
    <link rel="stylesheet" href="/demo.css">
    ${Array.from({ length: 10 }, (_, i) => `<section style="background:hsl(${120 + i * 35} 85% 45%)">
      <h1>Section ${i + 1}</h1><p>Readable material for the scrolling website recording fixture.</p></section>`).join('')}`;
  const transport = {
    robots: async () => {},
    response: async (url: string) => ({
      url, status: 200, csp: undefined, type: url.endsWith('.css') ? 'text/css' : 'text/html',
      bytes: Buffer.from(url.endsWith('.css') ? 'body{margin:0}section{height:90vh;padding:20px}' : markup),
    }),
  };
  for (const [orientation, width, height] of [['landscape', 1920, 1080], ['portrait', 1080, 1920]] as const) {
    const folder = join(dir, orientation);
    mkdirSync(folder);
    const result = await capturePage('https://fixture.org/', orientation, folder, '', transport);
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=width,height,avg_frame_rate,nb_frames', '-of', 'json', result.path]);
    const [stream] = JSON.parse(stdout).streams;
    t.diagnostic(`${orientation}: ${stream.width}x${stream.height} at ${stream.avg_frame_rate}, ${stream.nb_frames} frames`);
    assert.deepEqual([stream.width, stream.height, stream.avg_frame_rate], [width, height, '30/1']);
    assert.ok(Number(stream.nb_frames) >= 215 && Number(stream.nb_frames) < 360,
      "fixture duration should follow the scrolling demonstration and finish below the capture cap");
    const first = await run('ffmpeg', ['-v', 'error', '-threads', '1', '-i', result.path, '-frames:v', '1', '-filter_threads', '1',
      '-vf', 'crop=2:2:100:100', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { encoding: 'buffer' });
    assert.ok(first.stdout[1] > first.stdout[0] + 80 && first.stdout[1] > first.stdout[2] + 80,
      'first frame should show the rendered green opening section');
    await prepareVideo(result.path, join(folder, 'preview.mp4'));
  }
});

test('Wikimedia download cooldown survives service restart and successful downloads reuse their local provenance', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-download-'));
  const db = new StudioDatabase(join(dir, 'studio.sqlite'));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const project = db.create({ title: 'Google Gemini', category: 'AI', notes: '' });
  const candidate = { id: 'candidate', title: 'Google Gemini demo', license: 'CC BY 4.0', attribution: 'Creator',
    page: 'https://commons.wikimedia.org/wiki/File:Demo.webm', download: 'https://upload.wikimedia.org/demo.webm' };
  let requests = 0;
  let limited = true;
  let progressSeen = false;
  const service = () => {
    const media = new MediaService(db, join(dir, 'clips'), async () => { throw new Error('Unexpected recording'); },
      async (_source, preview) => {
        writeFileSync(preview, 'preview');
        return { duration: 2, width: 1920, height: 1080, codec: 'h264' };
      }, {
        search: async () => [candidate],
        robots: async () => {},
        response: async (url, _size, _allow, _type, progress) => {
          requests++;
          if (limited) throw new HttpRateLimit('120');
          progress?.(123, 200);
          progressSeen = media.progress(project.id)?.received === 123;
          return { status: 200, url, bytes: Buffer.from('fixture'), type: 'video/webm' };
        },
      });
    return media;
  };
  const media = service();
  await media.discover(project.id);
  await assert.rejects(media.download(project.id, candidate.id, null, '', ''), /HTTP 429.*UTC/);
  const restarted = service();
  await assert.rejects(restarted.download(project.id, candidate.id, null, '', ''), /HTTP 429/);
  assert.equal(requests, 1);
  new ResearchData(db.db).cache('media-throttle:wikimedia', Date.now() - 1, Date.now());
  limited = false;
  const asset = await restarted.download(project.id, candidate.id, null, '', '');
  assert.equal(asset.status, 'pending');
  assert.equal(asset.rights, 'open-license');
  assert.equal(asset.license, 'CC BY 4.0 · Creator');
  assert.ok(progressSeen);
  assert.equal((await service().download(project.id, candidate.id, null, '', '')).id, asset.id);
  assert.equal(requests, 2);
});
