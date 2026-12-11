import { demoFocus, demoLinks } from '../src/main/media/demonstration.ts';
import { officialFootageSources } from '../src/main/media/automation.ts';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { Duplex } from 'node:stream';
import { randomUUID } from "node:crypto";
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { findStock, readStock } from '../src/main/media/stock.ts';
import { MediaProviderCredentials } from '../src/main/media/provider-credentials.ts';
import { mediaMaxHeaderSize, publicResponse } from '../src/main/media/network.ts';
import { footageQueries, footageTopic, sceneFootageQueries } from '../src/main/media/search-terms.ts';
import { rankFootage } from '../src/main/media/search-results.ts';
import { clipRelevance, suggestClips, sceneKey } from '../src/main/media/plan.ts';

test('scene assignments use approved narration, persist across reopen, and preserve manual edits', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-media-test-'));
  const databaseFile = join(dir, 'projects.sqlite');
  const db = new StudioDatabase(databaseFile);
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
  assert.ok(initial.scenes.every((scene) => !scene.clips.length));
  // Legacy plans contained timings and orientation placeholders, with no saved clip choices.
  db.db.prepare('UPDATE media_plans SET payload=? WHERE project=?').run(JSON.stringify(initial.scenes.map(
    ({ index, start, end, narration }) => ({ index, start, end, narration, landscape: null, portrait: null })
  )), project.id);
  const path = join(dir, 'landscape.mp4');
  writeFileSync(path, 'landscape');
  const a = await media.importVideo(project.id, path, 'Gemini demo', null, '');
  assert.throws(() => media.review(project.id, a.id, true, ''), /permission/);
  media.review(project.id, a.id, true, 'Owned fixture');
  const suggested = media.state(project.id);
  assert.deepEqual(suggested.scenes[0].suggestions.map(({ assetId }) => assetId), [a.id]);
  assert.equal(suggested.scenes[0].clips.length, 0);
  assert.equal(suggested.scenes[2].suggestions.length, 0);
  const planned = media.plan(project.id);
  const first = planned.scenes[0];
  assert.deepEqual(first.clips, [{ assetId: a.id, edit: 'detail', cutFrames: Math.round(first.end * 30), sourceIn: 0, duration: first.end - first.start,
    framing: { landscape: 'cover', portrait: 'contain' } }]);
  assert.equal(first.covered, first.end - first.start);
  assert.equal((await media.importVideo(project.id, path, 'Gemini demo', null, '')).id, a.id);
  assert.equal(readFileSync(path, 'utf8'), 'landscape');
  const portrait = join(dir, 'portrait.mp4');
  writeFileSync(portrait, 'portrait');
  const b = await media.importVideo(project.id, portrait, 'Gemini portrait', null, 'Owned fixture');
  const edit = { project: project.id, voice: take.id, scene: 0 };
  assert.throws(() => media.assign({ ...edit, assets: [b.id] }), /approved/);
  media.review(project.id, b.id, true, '');
  const manual = media.assign({ ...edit, assets: [b.id, a.id] }).scenes[0];
  assert.equal(manual.mode, 'manual');
  assert.deepEqual(manual.clips.map(({ assetId }) => assetId), [b.id, a.id]);
  assert.deepEqual(manual.clips[0].framing, { landscape: 'contain', portrait: 'cover' });
  assert.equal(manual.covered, first.covered);
  assert.deepEqual(media.plan(project.id).scenes[0].clips, manual.clips);
  const reopened = new StudioDatabase(databaseFile);
  try {
    const restarted = new MediaService(reopened, join(dir, 'clips'), async () => { throw new Error('Unexpected recording'); });
    assert.deepEqual(restarted.state(project.id).scenes[0], media.state(project.id).scenes[0]);
  } finally { reopened.close(); }
  const other = db.create({ title: 'Other project', category: 'AI', notes: '' });
  const foreign = await media.importVideo(other.id, portrait, 'Gemini portrait', null, 'Owned fixture');
  media.review(other.id, foreign.id, true, '');
  assert.throws(() => media.assign({ ...edit, assets: [foreign.id] }), /from this project/);
  media.review(project.id, b.id, false, '');
  const partial = media.state(project.id).scenes[0];
  assert.ok(partial.covered > 0 && partial.covered < first.covered);
  media.review(project.id, b.id, true, '');
  assert.deepEqual(media.state(project.id).scenes[0].clips, partial.clips);
  assert.equal(media.assign({ ...edit, assets: [] }).scenes[0].covered, 0);
  assert.equal(media.plan(project.id).scenes[0].covered, 0, 'Replanning honors a manual removal');
  assert.equal(media.assign({ ...edit, assets: null }).scenes[0].mode, 'automatic');
  media.assign({ ...edit, scene: 1, assets: [a.id] });
  const reserved = media.plan(project.id).scenes;
  assert.deepEqual(reserved[0].clips, [], 'A later manual assignment reserves the only matching demo');
  assert.deepEqual(reserved[1].clips.map(({ assetId }) => assetId), [a.id]);
  scripts.save(project.id, approved.revision, script);
  assert.deepEqual(media.state(project.id).scenes, []);
  assert.throws(() => media.assign({ ...edit, assets: [a.id] }), /plan changed/);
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
  let state = { until: 0, failures: 0 };
  let attempts = 0;
  const cooldown = { read: () => state, save: (next: typeof state) => { state = next; } };
  const sleep = async (ms?: number) => { now += ms ?? 0; };
  assert.equal(retryTime('Tue, 24 Nov 2026 12:00:11 GMT', now, 5000), now + 11_000);
  assert.equal(retryTime('3', now, 5000), now + 3000);
  assert.equal(retryTime('broken', now, 5000), now + 5000);
  await assert.rejects(requestWithCooldown(async () => {
    attempts++;
    throw new HttpRateLimit(attempts === 1 ? '2' : '3600');
  }, cooldown, () => now, sleep), /HTTP 429.*13:00:05/);
  assert.equal(attempts, 2);
  await assert.rejects(requestWithCooldown(async () => { attempts++; }, cooldown, () => now, sleep), /HTTP 429/);
  assert.equal(attempts, 2);
  now = state.until;
  await assert.rejects(requestWithCooldown(async () => { throw new HttpRateLimit(); }, cooldown, () => now, sleep), /HTTP 429/);
  assert.equal(state.until, now + 20_000);
  now = state.until;
  assert.equal(await requestWithCooldown(async () => 'ok', cooldown, () => now, sleep), 'ok');
  assert.deepEqual(state, { until: 0, failures: 0 });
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
    <button role="tab" onclick="document.getElementById('probe').src='/tab-probe.png'">Feature</button>
    <img id="probe" alt="">
    <a href="https://elsewhere.example/demo">External demo</a><a href="/account/demo">Private demo</a>
    <a href="/restricted/demo">Robots-restricted demo</a><a href="/demo">Public demo</a>
    ${Array.from({ length: 10 }, (_, i) => `<section style="background:hsl(${120 + i * 35} 85% 45%)">
      <h1>Section ${i + 1}</h1><p>Readable material for the scrolling website recording fixture.</p></section>`).join('')}`;
  const visited: string[] = [];
  const transport = {
    robots: async (target: URL) => {
      if (target.pathname === '/restricted/demo') throw new Error('Disallowed by robots fixture');
    },
    response: async (url: string) => {
      visited.push(url);
      if (url.endsWith('/tab-probe.png')) return { url, status: 200, type: 'image/png', bytes: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jg1sAAAAASUVORK5CYII=', 'base64') };
      return {
        url, status: 200, csp: undefined, type: url.endsWith('.css') ? 'text/css' : 'text/html',
        bytes: Buffer.from(url.endsWith('.css') ? 'body{margin:0}section{height:90vh;padding:20px}' : markup),
      };
    },
  };
  for (const [orientation, width, height] of [['landscape', 1920, 1080], ['portrait', 1080, 1920]] as const) {
    const folder = join(dir, orientation);
    mkdirSync(folder);
    const result = await capturePage('https://fixture.org/', orientation, folder, orientation === 'landscape' ? 'Feature' : '', transport,
      orientation === 'portrait', undefined, orientation === 'landscape' ? { seconds: 8, zoom: 120, signal: new AbortController().signal } : undefined);
    if (orientation === 'landscape') assert.ok(visited.includes('https://fixture.org/tab-probe.png'), 'The public tab click reached the fixture');
    assert.equal(visited.includes('https://fixture.org/demo'), orientation === 'portrait');
    assert.ok(!visited.some((url) => url.includes('elsewhere.example') || url.includes('/account/') || url.includes('/restricted/')));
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

test('stock discovery validates provider hosts, licenses and scene metadata before returning a bounded MP4', () => {
  const good = {
    duration: 12, url: 'https://www.pexels.com/video/forest-waterfall-44/', user: { name: 'Creator' },
    video_files: [
      { link: 'https://videos.pexels.com/too-large.mp4', width: 3840, height: 2160, file_type: 'video/mp4' },
      { link: 'https://elsewhere.org/video.mp4', width: 1280, height: 720, file_type: 'video/mp4' },
      { link: 'https://videos.pexels.com/video.mp4', width: 1280, height: 720, file_type: 'video/mp4' },
    ],
  };
  const [pexels] = readStock('Pexels', JSON.stringify({ videos: [good,
    { ...good, url: 'https://www.pexels.com/video/forest-road-45/' },
    { ...good, url: 'https://elsewhere.org/video/forest-waterfall-46/' },
  ] }), 'forest waterfall');
  assert.equal(pexels?.license, 'Pexels License');
  assert.equal(pexels?.attribution, 'Creator on Pexels');
  assert.equal(pexels?.download, 'https://videos.pexels.com/video.mp4');
  assert.equal(readStock('Pexels', JSON.stringify({ videos: [good] }), 'forest road').length, 0);
  const [pixabay] = readStock('Pixabay', JSON.stringify({ hits: [{
    pageURL: 'https://pixabay.com/videos/id-125/', tags: 'flowers, yellow, blossom', duration: 12,
    user: 'Coverr-Free-Footage', videos: { medium: {
      url: 'https://cdn.pixabay.com/video/example.mp4', width: 1280, height: 720, size: 3562083,
    } },
  }] }), 'yellow flowers');
  assert.equal(pixabay?.license, 'Pixabay Content License');
  assert.equal(pixabay?.width, 1280);
});

test('Wikimedia download 429 falls back to a licensed stock clip pending review and stays on cooldown', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-fallback-'));
  const db = new StudioDatabase(':memory:');
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const project = db.create({ title: 'Forest waterfall', category: 'Technology', notes: '' });
  const requested = { id: 'original', title: 'Forest waterfall', page: 'https://commons.wikimedia.org/wiki/File:Waterfall.webm',
    download: 'https://upload.wikimedia.org/waterfall.webm', license: 'CC BY 4.0', attribution: 'Creator',
    provider: 'Wikimedia Commons' as const, width: 1280, height: 720, duration: 12 };
  const alternative = { ...requested, id: 'alternate', page: 'https://pixabay.com/videos/id-125/',
    download: 'https://cdn.pixabay.com/waterfall.mp4', license: 'Pixabay Content License',
    attribution: 'Creator on Pixabay', provider: 'Pixabay' as const };
  const calls: string[] = [];
  const media = new MediaService(db, join(dir, 'clips'), async () => { throw new Error('Unexpected recording'); },
    async (_source, preview) => {
      writeFileSync(preview, 'preview');
      return { duration: 12, width: 1280, height: 720, codec: 'h264' };
    }, {
      search: async () => [requested],
      enabled: () => true,
      stock: async (provider, query) => {
        calls.push(provider + ':' + query);
        return { items: provider === 'Pixabay' ? [{ ...alternative, width: 720, height: 1280 }, alternative] : [] };
      },
      robots: async () => {},
      response: async (url) => {
        calls.push(new URL(url).hostname);
        if (url === requested.download) throw new HttpRateLimit('120');
        return { status: 200, url, bytes: Buffer.from('fallback'), type: 'video/mp4' };
      },
    });
  await media.discover(project.id);
  const asset = await media.download(project.id, requested.id, null, '', '');
  assert.equal(asset.source, alternative.page);
  assert.equal(asset.status, 'pending');
  assert.equal(asset.rights, 'provider-license');
  assert.equal(asset.license, 'Pixabay Content License · Creator on Pixabay');
  assert.deepEqual(calls, ['Pexels:forest waterfall', 'Pixabay:forest waterfall', 'upload.wikimedia.org', 'cdn.pixabay.com']);
  assert.equal((await media.download(project.id, requested.id, null, '', '')).id, asset.id);
  await assert.rejects(media.download(project.id, null, requested.download, 'Direct', 'Authorized'), /HTTP 429/);
  assert.equal(calls.length, 4);
});

test('an exhausted stock API quota skips later network searches until the advertised reset', async (t) => {
  const db = new StudioDatabase(':memory:');
  t.after(() => db.close());
  const projects = ['forest', 'ocean'].map((title) => db.create({ title, category: 'Technology', notes: '' }));
  let lookups = 0;
  let resetHint = 0;
  const media = new MediaService(db, tmpdir(), async () => { throw new Error('Unexpected recording'); }, undefined, {
    search: async () => [],
    enabled: (provider) => provider === 'Pexels',
    stock: async (_provider, _query, knownReset) => {
      lookups++;
      resetHint = knownReset ?? 0;
      return { items: [], quota: { resetAt: Date.now() + 120_000, exhausted: true } };
    },
    robots: async () => { throw new Error('Unexpected robots request'); },
    response: async () => { throw new Error('Unexpected download request'); },
  });
  await media.discover(projects[0].id);
  assert.equal(resetHint, 0);
  assert.match((await media.discover(projects[1].id)).note, /Pexels: HTTP 429/);
  assert.equal(lookups, 1);
});

test('provider keys are encrypted separately, reload, replace and remove without exposing key values', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-provider-keys-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const backend = testKeyring();
  const keys = new MediaProviderCredentials(dir, backend, { Pexels: 'launch-pexels' });
  assert.equal(keys.status('Pexels').keySource, 'environment');
  assert.equal(keys.status('Pixabay').keySource, null);
  assert.throws(() => keys.save('Pixabay', 'two words'), /without spaces/);
  assert.equal(keys.save('Pixabay', '  fixture-pixabay  ').keySource, 'saved');
  assert.ok(!readFileSync(join(dir, 'pixabay.credential')).includes('fixture-pixabay'));
  assert.equal(lstatSync(join(dir, 'pixabay.credential')).mode & 0o777, 0o600);
  const restarted = new MediaProviderCredentials(dir, backend, {});
  assert.equal(restarted.read('Pixabay'), 'fixture-pixabay');
  assert.ok(!JSON.stringify(restarted.statuses()).includes('fixture-pixabay'));
  const original = restarted.testVersion('Pixabay');
  restarted.save('Pixabay', 'replacement');
  assert.notEqual(restarted.testVersion('Pixabay'), original);
  assert.equal(restarted.remove('Pixabay').keySource, null);
  assert.equal(keys.read('Pexels'), 'launch-pexels');
  assert.equal(keys.remove('Pexels').keySource, null);
  const insecure = new MediaProviderCredentials(dir, { ...backend, getSelectedStorageBackend: () => 'basic_text' }, {});
  assert.throws(() => insecure.save('Pexels', 'fixture-key'), /secure desktop keyring/);
  assert.equal(insecure.status('Pexels').keySource, null);
});

function testKeyring() {
  const encrypted = new Map<string, string>();
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString(value: string) {
      const id = randomUUID();
      encrypted.set(id, value);
      return Buffer.from(id);
    },
    decryptString(value: Buffer) {
      const result = encrypted.get(value.toString());
      if (!result) throw new Error('Unavailable encrypted fixture');
      return result;
    },
  };
}

test('Pixabay key enables connection check and search; a validated download awaits approval', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-pixabay-integration-'));
  const db = new StudioDatabase(':memory:');
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const keys = new MediaProviderCredentials(dir, testKeyring(), {});
  const project = db.create({ title: 'Yellow flowers', category: 'Technology', notes: '' });
  const run = promisify(execFile);
  const sample = join(dir, 'sample.mp4');
  const live = process.env.Y4_VERIFY_PIXABAY === '1';
  if (!live) await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2',
    '-c:v', 'libx264', '-threads', '1', sample]);
  const url = 'https://cdn.pixabay.com/video/2015/08/08/125-135736646_medium.mp4';
  const body = JSON.stringify({ hits: [{
    pageURL: 'https://pixabay.com/videos/id-125/', tags: 'flowers, yellow, blossom', duration: 12,
    user: 'Coverr-Free-Footage', videos: { medium: { url, width: 1280, height: 720, size: 3562083 } },
  }] });
  const requests: string[] = [];
  const root = join(dir, 'clips');
  const media = new MediaService(db, root, async () => { throw new Error('Unexpected recording'); }, undefined, {
    search: async () => [],
    robots: async () => { throw new Error('Stock downloads use the API rendition'); },
    response: live ? publicResponse : async (value, _limit, allow) => {
      assert.equal(value, url);
      assert.ok(allow(new URL(url)));
      assert.equal(allow(new URL('https://other.org/redirect.mp4')), false);
      return { status: 200, url, bytes: readFileSync(sample), type: 'video/mp4' };
    },
    stock: (provider, query, reset, verify) => findStock(provider, query, keys.read(provider), reset, verify,
      async (name, params, key) => {
        assert.equal(name, 'Pixabay');
        assert.equal(key, 'test-credential');
        assert.equal(params.has('key'), false);
        assert.equal(params.get('safesearch'), 'true');
        requests.push(params.get('q') + ':' + params.get('per_page'));
        return { body, quota: undefined };
      }),
  }, keys);
  await assert.rejects(media.testProvider('Pixabay'), /Configure/);
  keys.save('Pixabay', 'test-credential');
  assert.equal((await media.testProvider('Pixabay')).cached, false);
  assert.equal((await media.testProvider('Pixabay')).cached, true);
  const [item] = (await media.discover(project.id)).items;
  assert.deepEqual(requests, ['nature:3', 'yellow flowers:12']);
  assert.equal(item.provider, 'Pixabay');
  const asset = await media.download(project.id, item.id, null, '', '');
  assert.equal(asset.status, 'pending');
  assert.equal(asset.license, 'Pixabay Content License · Coverr-Free-Footage on Pixabay');
  assert.equal(asset.source, item.page);
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,codec_name', '-of', 'csv=p=0', join(root, asset.id, 'source.video')]);
  assert.equal(stdout.trim(), live ? 'h264,1280,720' : 'h264,320,180');
  if (live) t.diagnostic('Live Pixabay CDN download verified with FFprobe: ' + stdout.trim());
  keys.remove('Pixabay');
  await assert.rejects(media.testProvider('Pixabay'), /Configure/);
});

test('Somali scenes generate ordered exact and English visual searches, with a manual override', () => {
  assert.deepEqual(footageQueries('Google Gemini AI', 'Codka iyo sawirrada Gemini').map(({ text, kind }) => [text, kind]), [
    ['Google Gemini', 'exact'], ['image generation', 'broader'], ['microphone recording', 'broader'],
  ]);
  assert.deepEqual(footageQueries('Sida loo sameeyo', 'La wadaag asxaabta', '', 'Gaming').map(({ text }) => text),
    ['video gaming', 'game controller']);
  assert.deepEqual(footageQueries('Gemini', 'Telefoonka', 'smartphone app').map(({ text, kind }) => [text, kind]),
    [['smartphone app', 'manual']]);
});

test('search keeps product evidence distinct from generic stock and skips throttled providers', async (t) => {
  const db = new StudioDatabase(':memory:');
  t.after(() => db.close());
  const project = db.create({ title: 'Google Gemini AI', category: 'AI', notes: '' });
  const base = { page: 'https://pixabay.com/videos/id-125/', download: 'https://cdn.pixabay.com/sample.mp4',
    license: 'Pixabay Content License', attribution: 'Creator on Pixabay', provider: 'Pixabay' as const };
  const calls: string[] = [];
  const media = new MediaService(db, tmpdir(), async () => { throw new Error('Unexpected recording'); }, undefined, {
    search: async (query) => { calls.push('Commons:' + query); throw new HttpRateLimit('120'); },
    enabled: (provider) => provider === 'Pixabay',
    stock: async (_provider, query) => {
      calls.push('Pixabay:' + query);
      const comparison = { ...base, id: 'mention', title: 'Google Gemini AI logo' };
      const unrelated = { ...base, id: 'stars', title: 'Gemini constellation' };
      const stock = { ...base, id: 'stock', title: 'Artificial intelligence computer background' };
      return { items: query === 'Google Gemini' ? [comparison, unrelated, stock] : [stock] };
    },
    robots: async () => { throw new Error('Unexpected robots request'); },
    response: async () => { throw new Error('Unexpected download request'); },
  });
  const result = await media.discover(project.id);
  assert.deepEqual(calls, ['Commons:Google Gemini', 'Pixabay:Google Gemini', 'Pixabay:artificial intelligence', 'Pixabay:chatbot']);
  assert.deepEqual(result.items, []);
  assert.equal(result.diagnostics[1].rejected['No matching product interface demonstration in the available metadata.'], 3);
  assert.ok(result.diagnostics[1].rejectedClips?.some(({ title }) => title === 'Gemini constellation'));
  assert.match(result.diagnostics[0].message ?? '', /HTTP 429/);
  assert.equal((await media.discover(project.id)).diagnostics[1].status, 'cached');
  assert.equal(calls.length, 4);
  const manual = await media.discover(project.id, undefined, 'computer background');
  assert.equal(manual.items[0]?.footageKind, 'stock');
  assert.equal(manual.diagnostics.at(-1)?.tier, 'manual');
  assert.equal(calls.at(-1), 'Pixabay:computer background');
  const demo = rankFootage({ items: [{ ...base, id: 'demo', title: 'Google Gemini screen recording tutorial' }],
    received: 1, rejected: {} }, { text: 'Google Gemini', kind: 'exact', product: 'Google Gemini' }, 0);
  assert.equal(demo.items[0]?.footageKind, 'product-demo');
});

test('local scene matching combines shorter relevant stock clips and ignores unrelated targeted footage', () => {
  const scene = { index: 0, start: 0, end: 19, narration: 'Telefoonka cusub wuxuu leeyahay codka dabiiciga ah.' };
  const asset = { id: 'stock', project: 'fixture', title: 'Smartphone footage',
    source: 'https://pixabay.com/videos/id-125/', kind: 'download' as const, rights: 'provider-license' as const,
    license: 'Pixabay Content License', footageKind: 'stock' as const, status: 'approved' as const,
    width: 1280, height: 720, duration: 15, codec: 'h264', sceneTargets: [sceneKey(scene)] };
  const unrelated = { ...asset, id: 'unrelated', title: 'Forest and river' };
  const related = { ...asset, source: 'https://pixabay.com/videos/id-126/', id: 'microphone', title: 'Studio footage', description: 'Microphone recording', duration: 5 };
  assert.deepEqual(suggestClips(scene, [{ ...asset, status: 'pending' }, unrelated]), []);
  assert.deepEqual(suggestClips(scene, [asset]).map(({ duration }) => duration), [15]);
  const clips = suggestClips(scene, [asset, unrelated, related]);
  assert.deepEqual(clips.map(({ assetId, duration }) => [assetId, duration]), [['stock', 14], ['microphone', 5]]);
  assert.deepEqual(suggestClips({ ...scene, narration: 'La wadaag asxaabta.' }, [asset, related]), []);
  const candidate = { id: 'short', title: asset.title, page: asset.source, download: asset.source,
    duration: 4, license: asset.license, attribution: 'Fixture' };
  assert.equal(rankFootage({ items: [candidate], received: 1, rejected: {} },
    { text: 'smartphone', kind: 'broader' }, 19).items[0]?.id, 'short');
});

test('all-scenes discovery stages relevant footage, honors source permission, and assigns an approved batch', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'y4-footage-batch-'));
  const db = new StudioDatabase(':memory:');
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  const project = db.create({ title: 'Google Gemini and microphone', category: 'AI', notes: '' });
  const ai = new AiService(db, { read: () => '', exists: () => false, secure: () => false }, {
    models: async () => [], stream: async function* () { throw new Error('Unexpected Gemini request'); },
  });
  const scripts = new ScriptEngine(db, new ResearchData(db.db), ai);
  const voice = new VoiceService(db, join(directory, 'voice'), {
    check: async () => ({ voice: muuse, available: true, ffmpeg: true, ffprobe: true, message: 'fixture' }),
    synthesize: async (_input, output) => { writeFileSync(output, 'audio'); },
    process: async (_input, wav, mp3) => { writeFileSync(wav, 'audio'); writeFileSync(mp3, 'audio'); return 12; },
  });
  scripts.save(project.id, 0, { narration: { hook: 'Ma ogtahay Google Gemini?', body: 'Codka dabiiciga ahi wuu shaqaynayaa.',
    close: 'La wadaag asxaabta.' }, onScreen: 'Y4 Follow Me', citations: { hook: [], body: [], close: [] } });
  const revision = scripts.review(project.id, 1, 'approved').revision;
  const take = await voice.generate(project.id, revision, false);
  voice.review(project.id, take.id, 'approved');
  const recordings: string[] = [];
  const requests: string[] = [];
  const media = new MediaService(db, join(directory, 'clips'), async (url, format, folder, _demo, navigate, _update, options) => {
    assert.equal(format, 'landscape');
    assert.equal(navigate, true);
    recordings.push(url);
    const path = join(folder, 'record.mp4');
    if (options?.focus) {
      assert.deepEqual(options.focus.features, ['upload files documents']);
      writeFileSync(path, 'feature recording');
      return { path, title: 'Gemini Help', heading: 'Upload PDF files', recordedPage: new URL('/docs/files', url).href };
    }
    writeFileSync(path, 'recording');
    return { path, title: 'Fixture' };
  }, async (source, preview) => {
    const value = readFileSync(source, 'utf8');
    writeFileSync(preview, 'preview');
    return { duration: value.includes('promo') ? 2 : 3, width: 1280, height: 720, codec: 'h264' };
  }, {
    search: async () => { throw new HttpRateLimit('120'); },
    robots: async () => {},
    response: async (url, _limit, allow, mime) => {
      assert.ok(allow(new URL(url)));
      requests.push(url);
      if (url.includes('/products/gemini/')) {
        assert.ok(mime?.('text/html'));
        return { url, status: 200, type: 'text/html', bytes: Buffer.from(
          '<a download href="https://other.example/cross.mp4">Promo</a><a download href="/promo.mp4">Download promotional trailer</a>') };
      }
      assert.ok(mime?.('video/mp4'));
      return { url, status: 200, type: 'video/mp4', bytes: Buffer.from(url) };
    },
    enabled: () => true,
    stock: async (provider, query) => {
      requests.push(`${provider}:${query}`);
      const pixel = provider === 'Pixabay';
      const title = query === 'Google Gemini' && pixel ? 'Google Gemini screen recording tutorial' :
        query === 'microphone recording' ? 'Microphone narration studio' : '';
      const page = pixel ? 'https://pixabay.com/videos/id-125/' : 'https://www.pexels.com/video/studio-123/';
      const download = pixel ? 'https://cdn.pixabay.com/video/1/' + query.replaceAll(' ', '-') + '.mp4' :
        'https://videos.pexels.com/video-files/studio.mp4';
      const items = title ? [{ id: provider + query, title, page, download, license: 'Fixture license',
        attribution: 'Fixture producer', provider, duration: 3 }] : [];
      return { items, received: items.length, rejected: {} };
    },
  });
  const choices = media.state(project.id).officialSources;
  assert.ok(choices.length >= 2);
  await assert.rejects(media.findAll(project.id, take.id, [{ sourceId: choices[0].id, permission: '', allowPromo: false }]), /Confirm/);
  await assert.rejects(media.findAll(project.id, randomUUID(), []), /narration changed/);

  const discovering = media.findAll(project.id, take.id, []);
  await assert.rejects(media.findAll(project.id, take.id, []), /Wait for/);
  const discovered = await discovering;
  assert.equal(recordings.length, 0);
  assert.ok(requests.includes('Pixabay:Google Gemini demo'));
  assert.ok(requests.includes('Pexels:microphone recording'));
  assert.ok(discovered.scenes[2].notes.some((note) => /still need/.test(note)));
  assert.deepEqual(discovered.state.scenes.map(({ covered }) => covered), [0, 0, 0]);
  assert.equal(discovered.state.assets.length, 2);
  assert.ok(discovered.state.assets.every(({ status }) => status === 'pending'));
  const demo = discovered.state.assets.find(({ footageKind }) => footageKind === 'product-demo');
  assert.ok(demo);
  assert.ok(discovered.state.assets.some(({ footageKind }) => footageKind === 'stock'));
  const calls = requests.length;
  await media.findAll(project.id, take.id, []);
  assert.equal(requests.length, calls, 'Repeated search and acquisition use persisted provider and file caches');
  const rejected = media.reviewBatch(project.id, take.id, [demo.id], false);
  assert.equal(rejected.assets.find(({ id }) => id === demo.id)?.status, 'rejected');

  const authorized = await media.findAll(project.id, take.id, choices.filter(({ url }) => /blog.google|ai.google.dev/.test(url)).map(({ id, url }) => ({
    sourceId: id, permission: 'Publisher permission and attribution fixture', allowPromo: url.includes('/products/gemini/'),
  })));
  assert.equal(recordings.length, 1);
  assert.ok(requests.includes('https://blog.google/promo.mp4'));
  assert.ok(!requests.some((request) => request.includes('other.example')));
  const staged = authorized.state.reviewClips.map(({ id }) => id);
  assert.equal(staged.length, 3);
  assert.throws(() => media.reviewBatch(project.id, take.id, [...staged, demo.id], true), /recommendations/);
  assert.ok(staged.every((id) => media.state(project.id).assets.find((asset) => asset.id === id)?.status === 'pending'));
  const final = media.reviewBatch(project.id, take.id, staged, true);
  assert.ok(Math.abs(final.scenes[0].covered - (final.scenes[0].end - final.scenes[0].start)) < 0.000001);
  assert.ok(final.scenes[1].covered < final.scenes[1].end - final.scenes[1].start);
  assert.equal(final.scenes[2].clips.length, 0);
  assert.equal(final.reviewClips.length, 0);
  assert.equal(final.scenes[0].clips.length, 2);
  assert.deepEqual(final.scenes[0].clips.map(({ assetId }) => final.assets.find(({ id }) => assetId === id)?.footageKind).sort(),
    ['authorized-promo', 'official-recording']);
  assert.deepEqual(final.scenes[0].clips[0].framing, { landscape: 'cover', portrait: 'contain' });
  assert.equal(final.scenes[1].clips.length, 1);
  assert.deepEqual(media.state(project.id).scenes, final.scenes);
  media.assign({ project: project.id, voice: take.id, scene: 1, assets: [] });
  const manual = (await media.findAll(project.id, take.id, [])).state.scenes[1];
  assert.equal(manual.mode, 'manual');
  assert.equal(manual.clips.length, 0);
  assert.deepEqual(suggestClips({ index: 0, start: 0, end: 4, narration: 'Ma ogtahay Gemini?' },
    [{ ...final.assets[0], title: 'Gemini constellation tour' }, { ...final.assets[0], title: 'Artificial intelligence abstract' }]), []);
  assert.deepEqual(sceneFootageQueries('La wadaag asxaabta.', 'Google Gemini'), []);
  scripts.save(project.id, revision, { narration: { hook: 'Ma ogtahay Google Gemini?', body: 'U dir dukumentiyada.',
    close: 'La wadaag asxaabta.' }, onScreen: 'Y4 Follow Me', citations: { hook: [], body: [], close: [] } });
  const next = scripts.review(project.id, revision + 1, 'approved');
  const second = await voice.generate(project.id, next.revision, false);
  voice.review(project.id, second.id, 'approved');
  const source = media.plan(project.id).officialSources.find(({ url }) => url.includes('ai.google.dev'))!;
  media.assign({ project: project.id, voice: second.id, scene: 0, assets: [] });
  const grant = { sourceId: source.id, permission: 'Publisher permission and attribution fixture', allowPromo: false };
  await assert.rejects(media.findAll(project.id, second.id, [{ ...grant, permission: '' }]), /permission/);
  const batch = await media.findAll(project.id, second.id, [grant]);
  const captured = batch.state.assets.find(({ recordedPage }) => recordedPage === 'https://ai.google.dev/docs/files')!;
  assert.equal(captured.status, 'pending');
  assert.equal(captured.source, source.url);
  assert.equal(captured.license, grant.permission);
  assert.match(captured.description!, /Upload PDF files/);
  assert.deepEqual(batch.state.scenes[1].clips, []);
  const assigned = media.reviewBatch(project.id, second.id, [captured.id], true);
  assert.deepEqual(assigned.scenes[0].clips, []);
  assert.equal(assigned.scenes[1].clips[0].assetId, captured.id);
});

test('search ranks all configured providers, accepts meaningful smartphone matches and filters unrelated or rejected clips', async (t) => {
  const db = new StudioDatabase(':memory:');
  t.after(() => db.close());
  const root = mkdtempSync(join(tmpdir(), 'y4-search-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = db.create({ title: 'Smartphone AI assistant', category: 'AI', notes: '' }).id;
  const candidate = (id: string, title: string, provider?: 'Pixabay' | 'Pexels') => ({
    id, title, page: `https://example.org/${id}`, download: `https://example.org/${id}.mp4`,
    license: 'Fixture license', attribution: 'Fixture creator', provider, duration: 10,
  });
  const device = candidate('phone', 'Handset, touchscreen, user', 'Pixabay');
  const demo = candidate('assist', 'Mobile phone voice assistant chat interface', 'Pexels');
  const factory = candidate('factory', 'Smartphone manufacturing factory assembly line');
  const shallow = candidate('commons', 'Smartphone footage');
  const queries: string[] = [];
  const media = new MediaService(db, root, async () => { throw new Error('Unexpected recording'); },
    async (_file, preview) => { writeFileSync(preview, 'proxy'); return { duration: 10, width: 1280, height: 720, codec: 'h264' }; }, {
      search: async (query) => { queries.push('Commons:' + query); return [factory, shallow]; },
      robots: async () => { throw new Error('Unexpected robots check'); },
      response: async () => { throw new Error('Unexpected download'); },
      enabled: () => true,
      stock: async (provider, query) => {
        queries.push(provider + ':' + query);
        return { items: provider === 'Pixabay' ? [device] : [demo] };
      },
    });
  const first = await media.discover(project, undefined, 'smartphone AI assistant');
  assert.equal(queries.length, 3);
  assert.equal(first.items[0].id, demo.id);
  assert.ok(first.items.some(({ id }) => id === device.id));
  assert.ok(!first.items.some(({ id }) => id === factory.id));
  assert.ok(first.alternatives?.includes('mobile phone screen'));
  const local = join(root, 'clip.mp4');
  writeFileSync(local, 'source');
  const imported = await media.importVideo(project, local, 'Unusable handset clip', device.page, 'Fixture reuse permission');
  media.review(project, imported.id, false, '');
  const retry = await media.discover(project, undefined, 'mobile phone screen');
  assert.ok(!retry.items.some(({ id }) => id === device.id));
  assert.ok(retry.diagnostics.some(({ rejected }) => rejected['Previously rejected in this project'] === 1));
  const unrelated = candidate('chatbird', 'Tropical bird with computer background');
  assert.equal(rankFootage({ items: [unrelated], received: 1, rejected: {} }, { text: 'chatbot', kind: 'manual' }, 0).items.length, 0);
});

test('AI scenes reject underwater and military clips even with copied topic keywords', () => {
  const base = { id: 'fixture', project: 'fixture', source: null, title: '', kind: 'local' as const,
    rights: 'user-authorized' as const, status: 'approved' as const, license: 'Fixture', duration: 20, width: 1280, height: 720, codec: 'h264' };
  const scene = { index: 0, start: 0, end: 10, narration: 'Ma ogtahay Google Gemini iyo AI ganacsi?' };
  const fish = { ...base, id: 'fish', title: 'Underwater fish, artificial intelligence, Gemini' };
  const military = { ...base, id: 'army', title: 'Military classroom AI briefing, Google Gemini business' };
  const product = { ...base, id: 'demo', title: 'Google Gemini screen recording demo', footageKind: 'product-demo' as const };
  assert.deepEqual(suggestClips(scene, [fish, military, product]).map(({ assetId }) => assetId), ['demo']);
});

test('software footage rejects the live regression categories before download and deduplicates viable demos', () => {
  const base = { page: 'https://fixture.org/clip', download: 'https://fixture.org/clip.mp4', license: 'Fixture reuse', attribution: 'Fixture' };
  const subjects = [
    'Google Gemini AI conference 2016 with people', 'Google Gemini demo aerial forest and river',
    'Gemini AI data center servers', 'Gemini demo AI-generated server warehouse',
    'Google Gemini AI demo with a woman in a futuristic city', 'Gemini abstract AI background',
    'Google Gemini interface screen recording', 'Google Gemini interface screen recording',
  ];
  const items = subjects.map((title, i) => ({ ...base, title, id: String(i) }));
  const ranked = rankFootage({ items, received: items.length, rejected: {} },
    { text: 'Google Gemini demo', kind: 'exact', product: 'Google Gemini' }, 12);
  assert.deepEqual(ranked.items.map(({ id, footageKind }) => [id, footageKind]), [['6', 'product-demo']]);
  assert.equal(ranked.rejectedClips.length, 7);
  assert.equal(ranked.rejected['Duplicate candidate title'], 1);
});

test('website recording reaches the authorized recorder, cancels staging, and permits a successful retry', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'y4-record-workflow-'));
  const db = new StudioDatabase(':memory:');
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  const project = db.create({ title: 'Google Gemini', category: 'AI', notes: '' }).id;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => { entered = resolve; });
  let calls = 0;
  const media = new MediaService(db, directory, async (_url, _orientation, folder, _demo, _navigate, _progress, options) => {
    assert.equal(options?.seconds, 5);
    assert.equal(options?.zoom, 135);
    if (++calls === 1) {
      entered();
      await new Promise<void>((_resolve, reject) => options?.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }));
    }
    const path = join(folder, 'source.mp4');
    writeFileSync(path, 'fixture recording');
    return { path, title: 'Google Gemini screen recording' };
  }, async (_source, preview) => {
    writeFileSync(preview, 'fixture preview');
    return { width: 1920, height: 1080, duration: 5, codec: 'h264' };
  });
  const record = () => media.record(project, 'https://fixture.org/demo', 'landscape', 'Authorized demonstration', '', 5, 135);
  const first = record();
  await ready;
  await assert.rejects(record(), /Wait for/);
  media.cancelRecording(project);
  await assert.rejects(first, /No new asset was saved/);
  assert.equal(media.state(project).assets.length, 0);
  assert.equal((await record()).status, 'pending');
  assert.equal(media.state(project).assets.length, 1);
});

test('HTTP parser rejects the default-sized header overflow, accepts 26 KiB within the media limit, and rejects excessive headers', async () => {
  async function readHeader(size: number, limit?: number) {
    return new Promise<number | undefined>((resolve, reject) => {
      const socket = new Duplex({
        read() {},
        write(_chunk, _encoding, done) {
          this.push('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nX-Fixture: ' + 'x'.repeat(size) + '\r\n\r\n');
          done();
        },
      });
      const req = httpRequest({ host: 'fixture.org', createConnection: () => socket, maxHeaderSize: limit }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
  }
  await assert.rejects(readHeader(26 * 1024), { code: 'HPE_HEADER_OVERFLOW' });
  assert.equal(await readHeader(26 * 1024, mediaMaxHeaderSize), 200);
  await assert.rejects(readHeader(65 * 1024, mediaMaxHeaderSize), { code: 'HPE_HEADER_OVERFLOW' });
  await assert.rejects(capturePage('https://fixture.org/', 'landscape', tmpdir(), '', {
    robots: async () => {},
    response: async () => { throw Object.assign(new Error('Parse Error: Header overflow'), { code: 'HPE_HEADER_OVERFLOW' }); },
  }), /more than 64 KiB/);
});

test('sandboxed website recorder rejects login, consent, error and blank pages before encoding', {
  skip: process.env.Y4_VERIFY_RECORDING !== '1', timeout: 90_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-web-rejection-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [html, error] of [
    ['<title>Log in</title><main>Please enter your email to continue to this private product account.</main>', /requires sign-in/],
    ['<title>Help</title><main><h1>502 Bad Gateway</h1>Our proxy could not reach the original site. Please try later.</main>', /error page/],
    ['<main style="opacity:0">This invisible article has enough words to look like an ordinary public help page.</main>', /enough readable/],
    ['<main>This page contains enough text to read but has no scroll range or visible movement.</main>', /static/],
    ['<title>Welcome</title><main><h1>Sign in</h1><input type=password></main>', /requires sign-in/],
    ['<title>Public page</title><dialog open>Cookie consent required</dialog>', /cookie or consent dialog/],
    ['<title>404 Not Found</title><main>Page not found.</main>', /displayed an error page/],
    ['<title>Public page</title><main> </main>', /enough readable public content/],
  ] as const) {
    await assert.rejects(capturePage('https://fixture.org/', 'landscape', dir, '', {
      robots: async () => {}, response: async (url) => ({ url, status: 200, bytes: Buffer.from(html), type: 'text/html' }),
    }), error);
    assert.throws(() => lstatSync(join(dir, 'source.mp4')), { code: 'ENOENT' });
  }
});

test('public website capture respects robots and verifies native output', {
  skip: process.env.Y4_VERIFY_PUBLIC_RECORDING !== '1', timeout: 90_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-public-recording-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const progress: string[] = [];
  const result = await capturePage('https://www.gnu.org/licenses/gpl-3.0.en.html', 'landscape', dir, '', undefined, false,
    (message) => progress.push(message));
  assert.ok(lstatSync(result.path).size > 0);
  assert.match(result.title, /GNU General Public License/i);
  assert.ok(progress.some((item) => item.includes('FFprobe')));
});

test('Gemini feature footage distinguishes document upload, image understanding, debugging and verification', () => {
  const queries = sceneFootageQueries('Waxaad u diri kartaa sawirro iyo dukumentiyo. Hubi xogta muhiimka ah. Fahamka khaladaadka code-kaaga.', 'What is Google Gemini AI');
  assert.ok(queries.some(({ text }) => /Gemini upload files documents demo/.test(text)));
  assert.ok(queries.some(({ text }) => /understand uploaded images/.test(text)));
  assert.ok(queries.some(({ text }) => /debug code errors/.test(text)));
  assert.ok(queries.some(({ text }) => /verify inaccurate responses/.test(text)));
  assert.ok(queries.every(({ text }) => !/data center|image generation/.test(text)));
});

test('only unambiguous verified research cited by the approved section supplies a missing feature subject', () => {
  const body = 'U dir dukumentiyada.';
  const url = 'https://fixture.org/files';
  const script = { state: 'approved' as const, origin: 'manual' as const, revision: 1, created: 1, onScreen: '',
    narration: { hook: '', body, close: '' }, citations: { hook: [], body: [url], close: [] } };
  const claim = { text: 'Gemini supports PDF files', status: 'user-verified' as const, sourceUrl: url };
  const report = { id: 'r', query: '', created: 1, notes: [], claims: [claim],
    sources: [{ url, kind: 'official' as const, title: '', excerpt: '', publisher: '', published: null }] };
  const topic = footageTopic(body, 'Y4', script, [report]);
  const scenes = [{ index: 0, start: 0, end: 8, narration: body }];
  const sources = [{ ...report.sources[0], title: 'Google Gemini file upload guide', url: url + '/other' },
    { ...report.sources[0], title: 'Google Gemini Help' }];
  const offers = officialFootageSources(scenes, [{ ...report, sources }], () => topic, script);
  assert.equal(offers[0].url, url, 'The verified citation outranks an uncited page with a keyword match');
  assert.equal(officialFootageSources(scenes, [{ ...report, sources, claims: [] }], () => topic, script)[0].url, url + '/other');
  assert.ok(offers.some(({ url }) => url.includes('support.google.com/gemini')));
  assert.match(sceneFootageQueries(body, topic)[0].text, /gemini upload files documents demo/i);
  assert.equal(footageTopic(body, 'Y4', { ...script, state: 'draft' }, [report]), 'Y4');
  for (const claims of [[{ ...claim, status: 'unverified' as const }], [{ ...claim, sourceUrl: url + '/other' }],
    [{ ...claim, text: 'Gemini can debug code' }], [claim, { ...claim, text: 'Claude supports PDF files' }]]) {
    assert.equal(footageTopic(body, 'Y4', script, [{ ...report, claims }]), 'Y4');
  }
});

test('fallback demo searches and local placement require the narrated feature and unique approved sources', () => {
  const scene = { index: 0, start: 0, end: 8, narration: 'Faham khaladaadka koodhka.' };
  const titles = ['Gemini demo', 'Gemini programming tutorial', 'Gemini image upload demo',
    'Gemini debug code demo', 'Gemini fix bugs walkthrough', 'Gemini debug tutorial'];
  const items = titles.map((title, i) => ({ title, id: String(i), page: 'https://fixture.org/' + i,
    download: 'https://fixture.org/' + (i === 5 ? 3 : i) + '.mp4', license: 'Owned', attribution: '' }));
  const query = sceneFootageQueries(scene.narration, 'Gemini').at(-1)!;
  const result = rankFootage({ items, received: items.length, rejected: {} }, query, 8, scene.narration);
  assert.deepEqual(result.items.map(({ id }) => id).sort(), ['3', '4']);
  const assets = items.map(({ id, title, page, download }) => ({ title, id, project: 'fixture', source: page,
    downloadSource: download, kind: 'local' as const, status: 'approved' as const, duration: 5,
    rights: 'user-authorized' as const, license: 'Owned', width: 1280, height: 720, codec: 'h264' }));
  assert.ok(clipRelevance(scene, assets[3], 'Gemini') > 0);
  assert.equal(clipRelevance(scene, assets[2], 'Gemini'), 0);
  assert.equal(clipRelevance(scene, assets[3], 'Claude'), 0);
  const clips = suggestClips(scene, assets, new Set(), 'Gemini');
  assert.deepEqual(clips.map(({ duration }) => duration), [4, 4]);
  assert.deepEqual(suggestClips(scene, [...assets].reverse(), new Set(), 'Gemini'), clips);
  assert.deepEqual(suggestClips(scene, assets, new Set(['3']), 'Gemini').map(({ assetId }) => assetId), ['4']);
  assert.deepEqual(suggestClips(scene, [{ ...assets[4], rights: 'unverified' }], new Set(), 'Gemini'), []);
  const short = Array.from({ length: 12 }, (_, i) => ({ ...assets[3], id: 's' + i, duration: 1,
    source: null, downloadSource: undefined, title: titles[3] + ' ' + i, footageKind: 'product-demo' as const }));
  const full = suggestClips({ ...scene, end: 16 }, [...short, assets[4]], new Set(), 'Gemini');
  assert.equal(full.length, 12);
  assert.equal(full.reduce((sum, clip) => sum + clip.duration, 0), 16);
});

test('feature navigation ranks matching same-origin guides and rejects account, generic and competing software links', () => {
  const url = new URL('https://fixture.org/');
  const focus = demoFocus('Gemini wuxuu fahmaa khaladaadka koodhka.', '');
  assert.ok(focus);
  const links = ['/demo', '/docs/upload-files', '/sign-in/debug', '/%61ccount/debug', '/docs/debug?next=private',
    'https://other.org/docs/debug', '/docs/claude-debug', '/debug', '/docs/gemini-debug'].map((path) =>
    ({ href: new URL(path, url).href, text: '' }));
  assert.deepEqual(demoLinks(url, links, focus).map(({ pathname }) => pathname), ['/docs/gemini-debug', '/debug']);
});

test('focused Chrome capture records the matching section and rejects unrelated public documentation', {
  skip: process.env.Y4_VERIFY_RECORDING !== '1', timeout: 100_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-focus-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const visited: string[] = [];
  const options = { seconds: 8, zoom: 120, signal: new AbortController().signal, focus: demoFocus('Gemini iyo dukumentiyada', '') };
  const record = (heading: string) => capturePage('https://fixture.org/', 'landscape', dir, '', {
    robots: async () => {},
    response: async (url) => {
      visited.push(url);
      const body = url.endsWith('/docs/files') ? '<h2>' + heading + '</h2>' :
        '<a href="/docs/debug">Debug demo</a><a href="/docs/files">Gemini file upload guide</a>';
      const html = '<title>Gemini Help</title><main><p style="height:1200px">Explore the public documentation for this product and its features.</p>' +
        body + '<div style="height:1800px;background:linear-gradient(green,blue)">Learn with a worked example.</div></main>';
      return { url, status: 200, type: 'text/html', bytes: Buffer.from(html) };
    },
  }, true, undefined, options);
  await assert.rejects(record('Debug code'), /no visible section/);
  const result = await record('Upload PDF files');
  const { stdout } = await promisify(execFile)('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', result.path
  ]);
  const duration = Number(stdout.trim());
  assert.ok(duration >= 7.9 && duration <= 8.5,
    `Unexpected focused recording duration: ${duration}`);
  assert.equal(result.heading, 'Upload PDF files');
  assert.equal(result.recordedPage, 'https://fixture.org/docs/files');
  assert.ok(!visited.some((url) => url.endsWith('/debug')));
  assert.ok(lstatSync(result.path).size > 0);
});

test('recordings of distinct features on one page remain independently assignable', () => {
  const base = {
    project: 'fixture',
    source: 'https://fixture.org/docs',
    recordedPage: 'https://fixture.org/docs',
    kind: 'recording' as const,
    status: 'approved' as const,
    rights: 'user-authorized' as const,
    footageKind: 'official-recording' as const,
    license: 'Owned',
    duration: 8,
    width: 1920,
    height: 1080,
    codec: 'h264'
  };
  const debug = { ...base, id: 'debug',
    title: 'Gemini debug code demo',
    description: 'Gemini debug code' };
  const upload = { ...base, id: 'upload',
    title: 'Gemini upload PDF files',
    description: 'Gemini upload PDF files' };
  const duplicate = { ...upload, id: 'duplicate' };
  const scene = { index: 1, start: 0, end: 8,
    narration: 'Gemini iyo dukumentiyada' };
  const assets = [debug, upload, duplicate];

  assert.equal(suggestClips(scene, assets,
    new Set(['debug']), 'Gemini').length, 1);
  assert.deepEqual(suggestClips(scene, assets,
    new Set(['debug', 'upload']), 'Gemini'), []);
});
