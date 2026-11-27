import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { CredentialStore } from '../src/main/credentials.ts';
import { backUp, fileHash, inspectArchive, restoreArchive } from '../src/main/operations/archive.ts';
import { decryptArchive, encryptArchive, encryptedArchive } from '../src/main/operations/encryption.ts';
import { DriveClient, quotaCheck } from '../src/main/operations/drive.ts';
import { desktopClient, DriveAuth } from '../src/main/operations/oauth.ts';
import { defaultProvider, enforceProvider } from '../src/main/operations/providers.ts';
import { Operations } from '../src/main/operations/service.ts';

const noProgress = () => {};
const alive = () => new AbortController().signal;
const publicConfig = { installed: { client_id: 'desktop.apps.googleusercontent.com', client_secret: 'fixture-config-secret' } };
const json = (value: object, status = 200) => Response.json(value, { status });
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');

test('SQLite backup and staged restore retain project assets and exclude credentials and cloud state', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'y4-backup-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const active = join(root, 'active');
  await mkdir(join(active, 'media', 'fixture'), { recursive: true });
  await writeFile(join(active, 'gemini.credential'), 'secret fixture excluded');
  await writeFile(join(active, 'drive.credential'), 'secret fixture excluded');
  await writeFile(join(active, 'youtube-publishing.credential'), 'secret fixture excluded');
  await writeFile(join(active, 'media', 'fixture', 'source.video'), 'approved original bytes');
  const db = new StudioDatabase(join(active, 'studio.sqlite'));
  const project = db.create({ title: 'Known project', category: 'AI', notes: 'Saved' });
  db.db.prepare("INSERT INTO ops_settings VALUES ('schedule','{}')").run();
  db.db.prepare(`INSERT INTO publishing_queue (id,project,version,channel,master,title,status,scheduledAt,visibility,
    madeForKids,synthetic,created,updated,detail) VALUES ('fixture',?,1,'channel','master','Test upload',
    'scheduled',?,'private',0,0,1,1,'Scheduled fixture')`).run(project.id, Date.now() + 3_600_000);
  const file = join(root, 'fixture.y4archive');
  try {
    await backUp(db, active, file, true, alive(), noProgress);
    const savedBytes = await readFile(file);
    await assert.rejects(backUp(db, active, file, true, alive(), noProgress), /EEXIST/);
    assert.deepEqual(await readFile(file), savedBytes);
    const cancel = new AbortController();
    const stopped = join(root, 'stopped.y4archive');
    await assert.rejects(backUp(db, active, stopped, true, cancel.signal, (step) => {
      if (step === 'Writing archive') cancel.abort();
    }));
    await assert.rejects(access(stopped));
  } finally { db.close(); }
  const manifest = await inspectArchive(file, alive());
  assert.deepEqual(manifest.manifest.entries.map(({ name }) => name), ['studio.sqlite', 'media/fixture/source.video']);
  assert.doesNotMatch((await readFile(file)).toString(), /secret fixture excluded/);
  const restored = await restoreArchive(file, root, alive(), noProgress);
  assert.notEqual(restored, active);
  const restoredDb = new StudioDatabase(join(restored, 'studio.sqlite'));
  try {
    assert.deepEqual(restoredDb.open(project.id), project);
    assert.equal(restoredDb.db.prepare('SELECT count(*) AS count FROM ops_settings').get()?.count, 0);
    assert.equal(restoredDb.db.prepare('SELECT status FROM publishing_queue').get()?.status, 'needs review');
    await assert.rejects(access(join(restored, 'youtube-publishing.credential')));
  } finally { restoredDb.close(); }
  assert.equal(await readFile(join(restored, 'media', 'fixture', 'source.video'), 'utf8'), 'approved original bytes');
  assert.equal(await readFile(join(active, 'media', 'fixture', 'source.video'), 'utf8'), 'approved original bytes');
  const corrupt = await readFile(file);
  corrupt[corrupt.length - 1] ^= 1;
  const damaged = join(root, 'corrupted.y4archive');
  await writeFile(damaged, corrupt);
  await assert.rejects(restoreArchive(damaged, root, alive(), noProgress), /SHA-256/);
  assert.equal((await readdir(root)).some((name) => name.startsWith('.y4-restore-')), false);
  const traversal = Buffer.from(JSON.stringify({ kind: 'studio', entries: [{ name: '../studio.sqlite', bytes: 1, hash: 'a'.repeat(64) }] }));
  const size = Buffer.alloc(4); size.writeUInt32BE(traversal.length);
  await writeFile(damaged, Buffer.concat([Buffer.from('Y4ARCH01'), size, traversal, Buffer.from('x')]));
  await assert.rejects(restoreArchive(damaged, root, alive(), noProgress), /unsafe file entry/);
});

test('password protection authenticates archived bytes and rejects an incorrect passphrase', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-encrypted-fixture-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const source = join(folder, 'plain');
  const target = join(folder, 'locked');
  const output = join(folder, 'unlocked');
  const payload = 'Media fixture without credentials'.repeat(100);
  await writeFile(source, payload);
  await encryptArchive(source, target, 'correct lengthy passphrase', alive());
  assert.equal(await encryptedArchive(target), true);
  assert.doesNotMatch((await readFile(target)).toString(), /Media fixture/);
  const wrong = join(folder, 'wrong');
  await assert.rejects(decryptArchive(target, wrong, 'incorrect lengthy phrase', alive()), /authenticate/);
  await assert.rejects(access(wrong));
  await decryptArchive(target, output, 'correct lengthy passphrase', alive());
  assert.equal(await readFile(output, 'utf8'), payload);
});

test('desktop OAuth accepts installed clients only, hides tokens, and reports invalid grants', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-oauth-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  let secure = true;
  const keyring = new CredentialStore(join(folder, 'drive.credential'), {
    isEncryptionAvailable: () => secure, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value) => Buffer.from(Buffer.from(value).map((byte) => byte ^ 0xff)),
    decryptString: (buffer) => buffer.map((byte) => byte ^ 0xff).toString(),
  }, 'Drive', (input) => input);
  assert.throws(() => desktopClient({ web: publicConfig.installed }), /Desktop app/);
  const endpoints: string[] = [];
  const fetcher: typeof fetch = async (url) => {
    endpoints.push(String(url));
    if (String(url).endsWith('/token')) return json({ access_token: 'fixture-token', refresh_token: 'fixture-refresh', expires_in: 3600 });
    if (String(url).includes('/about?')) return json({
      user: { permissionId: 'account-1', emailAddress: 'fixture@example.test' }, storageQuota: { limit: '1000', usage: '500' },
    });
    return new Response(null, { status: 200 });
  };
  const grant = async () => ({ code: 'fixture-code', redirect: 'http://127.0.0.1:12345/oauth2callback', verifier: 'fixture-verifier' });
  const auth = new DriveAuth(keyring, fetcher, grant);
  auth.configure(publicConfig);
  await auth.connect(async () => {}, alive());
  assert.equal(auth.state().active, 'account-1');
  assert.equal(auth.state().accounts[0].used, 500);
  assert.doesNotMatch(JSON.stringify(auth.state()), /fixture-token|fixture-refresh|fixture-config-secret/);
  assert.doesNotMatch((await readFile(join(folder, 'drive.credential'))).toString(), /fixture-refresh/);
  const expired = new DriveAuth(keyring, async () => json({ error: 'invalid_grant' }, 400), grant);
  await assert.rejects(expired.access(alive()), /Reconnect the account/);
  assert.throws(() => quotaCheck(auth.state().accounts[0], 501), /available Google Drive storage/);
  assert.doesNotThrow(() => quotaCheck(auth.state().accounts[0], 500));
  secure = false;
  assert.equal(auth.state().active, undefined);
  await assert.rejects(auth.connect(async () => {}, alive()), /OS keyring/);
  secure = true;
  await auth.disconnect(true, alive());
  assert.equal(auth.state().active, undefined);
  assert.ok(endpoints.includes('https://oauth2.googleapis.com/revoke'));
});

test('Drive transfer acknowledges chunks and resumes after interrupted network delivery', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-drive-transfer-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const bytes = Buffer.alloc(5 * 1024 ** 2, 0x71);
  const path = join(folder, 'input');
  await writeFile(path, bytes);
  const output = { id: 'id1', name: 'fixture', version: '1', size: String(bytes.length), sha256Checksum: hash(bytes) };
  const ranges: string[] = [];
  let fails = true;
  let sessions = 0;
  const client = new DriveClient(async (_url, options) => {
    if (options?.method === 'POST') {
      sessions++;
      return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=session' } });
    }
    const range = new Headers(options?.headers).get('Content-Range')!;
    ranges.push(range);
    if (/^bytes (?:0-|\*)/.test(range)) return new Response(null, { status: 308, headers: { range: 'bytes=0-4194303' } });
    if (fails) { fails = false; throw new Error('mock connection loss'); }
    return json(output);
  });
  const item = { id: 'id1', logical: 'c'.repeat(64), name: 'fixture', path, bytes: bytes.length, hash: hash(bytes), kind: 'backup' };
  await assert.rejects(client.upload(item, 'key', alive(), noProgress), /could not be reached/);
  assert.deepEqual(await client.upload(item, 'key', alive(), noProgress), output);
  assert.equal(sessions, 1);
  assert.ok(ranges.includes(`bytes */${bytes.length}`));
  assert.equal(ranges.filter((value) => value.startsWith('bytes 0-')).length, 1);
});

test('Drive download retries no writes outside its destination and validates full checksum', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-drive-download-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const data = Buffer.alloc(4 * 1024 ** 2 + 2, 'A');
  const client = new DriveClient(async (_url, options) => {
    const value = new Headers(options?.headers).get('range')!;
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(value)!;
    return new Response(data.subarray(+from, +to + 1) as unknown as BodyInit, {
      status: 206, headers: { 'content-range': `bytes ${from}-${to}/${data.length}` },
    });
  });
  const output = join(folder, 'download');
  await client.download({ id: 'remote', name: 'fixture', size: String(data.length), sha256Checksum: hash(data) }, output, 'token', alive(), noProgress);
  assert.equal((await fileHash(output, alive())).hash, hash(data));
});

test('offline backup schedules persist, duplicate uploads are reused, and Drive changes trigger conflicts', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'y4-operations-workspace-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'workspace');
  await mkdir(root);
  const studio = new StudioDatabase(join(root, 'studio.sqlite'));
  t.after(() => studio.close());
  studio.create({ title: 'Offline fixture', category: 'AI', notes: '' });
  const account = { id: 'account', label: 'Fixture', used: 0, limit: 10 ** 9 };
  const connection: { active?: string } = {};
  const auth = {
    state: () => ({ configured: true, secure: true, accounts: [account], active: connection.active }),
    access: async () => { assert.equal(connection.active, account.id); return { id: account.id, token: 'fixture-transport' }; },
    quota: async () => account,
  } as unknown as DriveAuth;
  const files = new Map<string, { id: string; name: string; version: string; size: string; sha256Checksum: string }>();
  let calls = 0;
  const client = {
    get: async (id: string) => files.get(id) ?? null, list: async () => [],
    allocate: async () => 'remote-' + (files.size + 1),
    upload: async (item: { id: string; name: string; bytes: number; hash: string }) => {
      calls++;
      const row = { id: item.id, name: item.name, size: String(item.bytes), sha256Checksum: item.hash, version: '1' };
      files.set(row.id, row);
      return row;
    },
  } as unknown as DriveClient;
  const dashboard = { state: () => [], limits: () => ({}) } as never;
  const operations = new Operations(studio, root, auth, client, dashboard, {} as never, false);
  const scheduled = await operations.schedule(6, parent, true, false);
  await operations.tick(scheduled.schedule!.next! + 1);
  const saved = operations.state();
  assert.ok(saved.archive && saved.schedule?.last);
  assert.equal(calls, 0);
  connection.active = account.id;
  await assert.rejects(operations.schedule(6, parent, true, true, 'other-account'), /selected Drive account changed/);
  await operations.upload('backup');
  await operations.upload('backup');
  assert.equal(calls, 1);
  const original = files.get('remote-1')!;
  files.set(original.id, { ...original, sha256Checksum: 'f'.repeat(64), version: '2' });
  await assert.rejects(operations.upload('backup'), /Synchronization conflict/);
  const row = operations.state().transfers[0];
  assert.equal(row.status, 'conflict');
  await operations.retry(row.id, true);
  assert.equal(calls, 2);
  assert.equal(files.get('remote-1')?.sha256Checksum, 'f'.repeat(64));
  assert.equal(operations.state().transfers[0].status, 'complete');
});

test('local provider limits use UTC attempt counts and allow disabling a fallback', () => {
  const studio = new StudioDatabase(':memory:');
  try {
    const settings = studio.db.prepare('INSERT OR REPLACE INTO ops_providers VALUES (?,?,?)');
    const now = Date.UTC(2026, 10, 27, 8);
    settings.run('Muuse Neural', JSON.stringify({ ...defaultProvider, daily: 1, monthly: 2 }), now);
    enforceProvider(studio, 'Muuse Neural', now, true);
    assert.throws(() => enforceProvider(studio, 'Muuse Neural', now + 100, true), /request budget/);
    enforceProvider(studio, 'Muuse Neural', now + 86400000, true);
    assert.throws(() => enforceProvider(studio, 'Muuse Neural', now + 172800000, true), /request budget/);
    settings.run('Pixabay', JSON.stringify({ ...defaultProvider, enabled: false }), now);
    assert.throws(() => enforceProvider(studio, 'Pixabay', now, true), /disabled/);
    assert.equal(studio.db.prepare('SELECT COUNT(*) AS count FROM ops_usage').get()?.count, 2);
  } finally { studio.close(); }
});

test('Drive streams a 144 MiB backup with slow chunks, a redirect and exact resume after interruption', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-drive-slow-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const chunk = Buffer.alloc(1024 ** 2, 123);
  const total = 144 * chunk.length;
  const digest = createHash('sha256');
  for (let i = 0; i < 144; i++) digest.update(chunk);
  const checksum = digest.digest('hex');
  const ranges: string[] = [];
  let attempts = 0;
  let paused = false;
  const client = new DriveClient(async (url, options) => {
    const headers = new Headers(options?.headers);
    if (new URL(String(url)).hostname === 'www.googleapis.com') {
      assert.equal(headers.get('authorization'), 'Bearer token');
      return new Response(null, { status: 302, headers: { location: 'https://download.googleusercontent.com/fixture' } });
    }
    assert.equal(headers.has('authorization'), false);
    const range = headers.get('range')!;
    ranges.push(range);
    const start = Number(/^bytes=(\d+)-/.exec(range)![1]);
    const fail = attempts++ === 0;
    let sent = start;
    return new Response(new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 3));
        if (fail && sent === 6 * chunk.length) controller.error(new TypeError('simulated broken socket'));
        else if (sent === total) controller.close();
        else {
          controller.enqueue(chunk);
          sent += chunk.length;
        }
      },
    }), { status: 206, headers: { 'content-range': `bytes ${start}-${total - 1}/${total}` } });
  }, { headers: 150, idle: 1000, transfer: 15_000, backoff: 1 });
  const destination = join(folder, 'download');
  await client.download({ id: 'fixture', name: 'backup', size: String(total), sha256Checksum: checksum }, destination, 'token', alive(),
    (done, bytes, speed, detail) => {
      assert.equal(bytes, total);
      assert.ok(done <= total && speed >= 0);
      if (detail?.includes('Retrying')) paused = true;
    });
  assert.ok(paused);
  assert.deepEqual(ranges, [`bytes=0-${total - 1}`, `bytes=${6 * chunk.length}-${total - 1}`]);
  assert.equal((await fileHash(destination, alive())).hash, checksum);
});

test('Drive retries a stalled response, refreshes a rejected token, and recognizes cancellation and checksum failure', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-drive-errors-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const data = Buffer.from('backup');
  const file = { id: 'backup', name: 'backup', size: String(data.length), sha256Checksum: hash(data) };
  let calls = 0;
  const client = new DriveClient(async (_url, options) => {
    calls++;
    if (calls === 1) return new Response(new ReadableStream({
      start(controller) {
        options?.signal?.addEventListener('abort', () => controller.error(options.signal?.reason), { once: true });
      },
    }));
    if (new Headers(options?.headers).get('authorization') === 'Bearer expired') return json({}, 401);
    return new Response('wrong!');
  }, { headers: 1000, idle: 20, transfer: 3000, backoff: 1 });
  await assert.rejects(client.download(file, join(folder, 'bad'), 'expired', alive(), noProgress, async (rejected) => {
    assert.equal(rejected, 'expired');
    return 'refreshed';
  }), /SHA-256 checksum/);
  assert.equal(calls, 3);
  const cancel = new AbortController();
  const backup = new DriveClient(async () => new Response('backup'));
  await assert.rejects(backup.download(file, join(folder, 'cancelled'), 'token', cancel.signal, (done) => {
    if (done) cancel.abort();
  }), { name: 'AbortError' });
});

test('cloud restore publishes a separate verified workspace and cleans up cancelled or corrupt downloads', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'y4-cloud-restore-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'active');
  await mkdir(root);
  const studio = new StudioDatabase(join(root, 'studio.sqlite'));
  t.after(() => studio.close());
  studio.create({ title: 'Original project', category: 'AI', notes: 'Preserve me' });
  const archive = join(parent, 'offline.y4archive');
  await backUp(studio, root, archive, false, alive(), noProgress);
  const data = await readFile(archive);
  const file = { id: 'backup', name: 'backup', size: String(data.length), sha256Checksum: hash(data), appProperties: { y4Kind: 'backup' } };
  let mode = 'cancel';
  let checksum = file.sha256Checksum;
  const drive = new DriveClient(async (url) => {
    if (!String(url).includes('alt=media')) return json({ ...file, sha256Checksum: checksum });
    const payload = Buffer.from(data);
    if (mode === 'corrupt') payload[payload.length - 1] ^= 1;
    if (mode === 'cancel') operations.cancel();
    return new Response(new Uint8Array(payload));
  });
  const auth = { access: async () => ({ id: 'fixture', token: 'token' }),
    state: () => ({ configured: true, secure: true, accounts: [], active: 'fixture' }) } as unknown as DriveAuth;
  const operations = new Operations(studio, root, auth, drive, { state: () => [], limits: () => ({}) } as never, {} as never, false);
  assert.equal((await operations.download('backup', parent)).status, 'cancelled');
  mode = 'corrupt';
  await assert.rejects(operations.download('backup', parent), /Drive SHA-256/);
  const corrupt = Buffer.from(data);
  corrupt[corrupt.length - 1] ^= 1;
  checksum = hash(corrupt);
  await assert.rejects(operations.download('backup', parent), /archive file failed its SHA-256/);
  assert.deepEqual((await readdir(parent)).sort(), ['active', 'offline.y4archive']);
  mode = 'valid';
  checksum = file.sha256Checksum;
  const result = await operations.download('backup', parent);
  assert.equal(result.status, 'restored');
  if (result.status !== 'restored') return;
  assert.notEqual(result.workspace, root);
  const restored = new StudioDatabase(join(result.workspace, 'studio.sqlite'));
  try {
    assert.equal(restored.db.prepare('SELECT title FROM projects').get()?.title, 'Original project');
    assert.equal(studio.db.prepare('SELECT notes FROM projects').get()?.notes, 'Preserve me');
  } finally { restored.close(); }
});

test('Drive backs off after a header timeout and restarts cleanly when a range is ignored', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-drive-restart-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const data = Buffer.from('abcdef');
  const file = { id: 'backup', name: 'backup', size: String(data.length), sha256Checksum: hash(data) };
  const ranges: (string | null)[] = [];
  const client = new DriveClient(async (_url, options) => {
    ranges.push(new Headers(options?.headers).get('range'));
    if (ranges.length === 1) {
      return new Promise<Response>((_, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
      });
    }
    if (ranges.length === 2) return json({}, 503);
    if (ranges.length === 3) return new Response('abc');
    return new Response('abcdef');
  }, { headers: 25, idle: 300, transfer: 2000, backoff: 1 });
  const output = join(folder, 'backup');
  await client.download(file, output, 'token', alive(), noProgress);
  assert.deepEqual(ranges, ['bytes=0-5', 'bytes=0-5', 'bytes=0-5', 'bytes=3-5']);
  assert.deepEqual(await readFile(output), data);

  const unsafe = new DriveClient(async () => new Response(null, { status: 302, headers: { location: 'https://example.com' } }));
  await assert.rejects(unsafe.download(file, join(folder, 'unexpected'), 'token', alive(), noProgress), /unapproved download destination/);
  const denied = new DriveClient(async () => json({}, 401));
  await assert.rejects(denied.download(file, join(folder, 'denied'), 'token', alive(), noProgress), /authorization expired or was revoked/);
});
