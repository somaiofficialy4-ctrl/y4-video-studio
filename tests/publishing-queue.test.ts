import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { CredentialStore } from '../src/main/credentials.ts';
import { PublishingQueue } from '../src/main/publishing/queue.ts';
import { YouTubeUpload, uploadSession } from '../src/main/publishing/youtube-upload.ts';

const channel = 'UC' + 'p'.repeat(22);
const video = 'mockvideo01';
const upload = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=fixture';
const size = 2 * 1024 * 1024 + 17;
const backend = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (data: string) => Buffer.from(data), decryptString: (data: Buffer) => data.toString(),
};

test('YouTube checks upload scope and channel, resumes acknowledged bytes and reports the private video ID', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'y4-upload-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'master.mp4');
  const thumbnail = join(directory, 'cover.jpg');
  await writeFile(file, Buffer.alloc(size, 17));
  await writeFile(thumbnail, Buffer.from([255, 216, 255, 217]));
  const store = new CredentialStore(join(directory, 'fixture.credential'), backend, 'fixture', (value) => value);
  const progress: number[] = [];
  const waits: number[] = [];
  let requests = 0;
  let wrong = false;
  let deny = true;
  const fetcher: typeof fetch = async (input, options) => {
    const url = String(input);
    assert.equal(options?.redirect, 'manual');
    if (url.includes('oauth2.googleapis.com')) {
      const body = options?.body as URLSearchParams;
      const scope = 'https://www.googleapis.com/auth/youtube.readonly' + (deny ? '' : ' https://www.googleapis.com/auth/youtube.upload');
      assert.equal(body.get('grant_type'), store.exists() ? 'refresh_token' : 'authorization_code');
      return Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', scope });
    }
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer fixture-access');
    if (url.includes('channels?')) return Response.json({ items: [{ id: wrong ? 'UC' + 'z'.repeat(22) : channel, snippet: { title: 'Fixture channel' } }] });
    if (url.includes('thumbnails/set')) return new Response(null, { status: 200 });
    requests++;
    if (requests === 1) {
      assert.match(url, /uploadType=resumable/);
      const payload = JSON.parse(String(options?.body));
      assert.equal(payload.status.privacyStatus, 'private');
      assert.equal(payload.status.selfDeclaredMadeForKids, false);
      return new Response(null, { status: 200, headers: { Location: upload } });
    }
    assert.equal(url, upload);
    const range = new Headers(options?.headers).get('content-range');
    if (requests === 2) {
      assert.equal(range, 'bytes 0-2097151/' + size);
      assert.equal((options?.body as Uint8Array).length, 2097152);
      throw new Error('interrupted fixture');
    }
    if (requests === 3) assert.equal(range, 'bytes */' + size);
    if (requests === 3) return new Response(null, { status: 308, headers: { Range: 'bytes=0-2097151' } });
    assert.equal(range, 'bytes 2097152-' + (size - 1) + '/' + size);
    return Response.json({ id: video, status: { privacyStatus: 'private' } }, { status: 201 });
  };
  const adapter = new YouTubeUpload(store, fetcher, async (_client, _browser, _signal, scope) => {
    assert.match(scope ?? '', /youtube.upload/);
    return { code: 'fixture-code', redirect: 'http://127.0.0.1:23456', verifier: 'fixture-verifier' };
  }, async (ms) => { waits.push(ms); });
  const config = { installed: { client_id: 'mock.apps.googleusercontent.com', client_secret: 'fixture-secret' } };
  await assert.rejects(() => adapter.connect(config, async () => {}), /Approve both/);
  assert.equal(store.exists(), false);
  deny = false;
  await adapter.connect(config, async () => {});
  assert.deepEqual(adapter.state(), { secure: true, channel: { id: channel, label: 'Fixture channel' } });
  const input = { job: 'job', channel, file, thumbnail, title: 'Example', description: '', keywords: [], madeForKids: false,
    synthetic: false, visibility: 'private' as const, signal: AbortSignal.timeout(5000), progress: (bytes: number) => progress.push(bytes) };
  wrong = true;
  await assert.rejects(() => adapter.upload(input), /different YouTube channel/);
  wrong = false;
  const result = await adapter.upload(input);
  assert.equal(result.id, video);
  assert.equal(result.visibility, 'private');
  assert.equal(await result.thumbnail(), true);
  adapter.clearSession('job');
  assert.deepEqual(progress, [2097152, size]);
  assert.deepEqual(waits, [500]);
  assert.throws(() => uploadSession('https://www.googleapis.com.evil.invalid/upload/youtube/v3/videos?upload_id=fixture'), /supported resumable/);
});

test('queue holds missed schedules for approval and preserves another project result after an upload fails', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'y4-queue-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'studio.sqlite');
  let now = 80_000_000;
  let studio = new StudioDatabase(path);
  const first = studio.create({ title: 'First', category: 'Technology', notes: '' });
  const other = studio.create({ title: 'Second', category: 'Technology', notes: '' });
  const assets = { uploadInput(project: string, version: number) {
    assert.equal(version, 3);
    return { master: project, title: 'Fixture', file: 'not-read', thumbnail: 'not-read', description: '', keywords: [] };
  }, plans: () => [] };
  let calls = 0;
  const adapter = { state: () => ({ secure: true, channel: { id: channel, label: 'Fixture' } }),
    async upload() { if (++calls === 1) throw new Error('fixture failure'); return { id: video, visibility: 'private' as const, thumbnail: async () => false }; },
    clearSession() {} };
  let queue = new PublishingQueue(studio, assets, adapter, true, () => now);
  const input = { project: first.id, version: 3, channel, scheduledAt: now + 60_000, madeForKids: false, synthetic: false, visibility: 'private' as const, confirmed: true };
  assert.throws(() => queue.enqueue({ ...input, confirmed: false }), /Explicitly approve/);
  assert.throws(() => queue.enqueue({ ...input, visibility: 'public' }), /Local scheduling/);
  const job = queue.enqueue(input);
  assert.equal(job.status, 'scheduled');
  assert.throws(() => queue.enqueue(input), /already exists/);
  await queue.close();
  studio.close();
  now += 70_000;
  studio = new StudioDatabase(path);
  queue = new PublishingQueue(studio, assets, adapter, true, () => now);
  try {
    assert.equal(queue.get(job.id).status, 'needs review');
    assert.equal(calls, 0);
    queue.change(job.id, 'retry', true);
    await tick();
    assert.equal(queue.get(job.id).status, 'needs review');
    const second = queue.enqueue({ ...input, project: other.id, scheduledAt: null });
    await tick();
    assert.equal(queue.get(second.id).result, 'https://www.youtube.com/watch?v=' + video);
    assert.equal(queue.get(job.id).result, null);
    assert.throws(() => queue.change(second.id, 'retry', true), /cannot be resumed/);
    const history = studio.db.prepare(`SELECT project,platform,action,at,detail
      FROM publication_history ORDER BY rowid`).all();
    assert.equal(history.length, 1);
    assert.equal(history[0].project, other.id);
    assert.equal(history[0].platform, 'youtube');
    assert.equal(history[0].action, 'youtube upload accepted');
    assert.equal(history[0].detail, queue.get(second.id).result);
    assert.equal(history[0].at, now);
    assert.equal(studio.db.prepare(`SELECT COUNT(*) AS count FROM publication_history
      WHERE action='manually recorded'`).get()?.count, 0);
  } finally { await queue.close(); studio.close(); }
});

test('scheduled private uploads wait for the approved time and cancel locally without clearing other jobs', async () => {
  const studio = new StudioDatabase(':memory:');
  let now = 100_000_000;
  const project = studio.create({ title: 'Scheduled fixture', category: 'Technology', notes: '' });
  const approved = { master: 'exported-pair', title: 'Fixture upload', file: 'not-read', thumbnail: 'not-read', description: '', keywords: [] };
  let attempts = 0;
  const adapter = {
    state: () => ({ secure: true, channel: { id: channel, label: 'Fixture channel' } }),
    async upload({ signal }: Parameters<YouTubeUpload['upload']>[0]) {
      if (++attempts === 1) await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      return { id: video, visibility: 'private' as const, thumbnail: async () => true };
    },
    clearSession() {},
  };
  const queue = new PublishingQueue(studio, { uploadInput: () => approved, plans: () => [] }, adapter, true, () => now);
  try {
    const job = queue.enqueue({ project: project.id, channel, version: 1, visibility: 'private', scheduledAt: now + 60_000,
      madeForKids: false, synthetic: false, confirmed: true });
    queue.pump();
    assert.equal(attempts, 0);
    now += 60_000;
    queue.pump();
    assert.equal(attempts, 1);
    assert.equal(queue.get(job.id).status, 'uploading');
    assert.throws(() => queue.change(job.id, 'cancel', false), /Confirm/);
    queue.change(job.id, 'cancel', true);
    await tick();
    assert.equal(queue.get(job.id).status, 'cancelled');
    assert.equal(queue.get(job.id).result, null);
    queue.change(job.id, 'retry', true);
    await tick();
    assert.equal(queue.get(job.id).status, 'uploaded');
    assert.equal(attempts, 2);
  } finally { await queue.close(); studio.close(); }
});
