import { AnalyticsThumbnails } from '../src/main/growth/thumbnail-preview.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { CredentialStore } from '../src/main/credentials.ts';
import { YouTubeAnalytics } from '../src/main/growth/youtube.ts';

const id = 'UC' + 'a'.repeat(22);
const from = '2026-11-01';
const to = '2026-11-27';

async function fixture(t: { after: (action: () => Promise<void>) => void }) {
  const path = await mkdtemp(join(tmpdir(), 'y4-youtube-reliability-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const store = new CredentialStore(join(path, 'youtube.credential'), {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (message) => Buffer.from(message), decryptString: (value) => value.toString(),
  }, 'YouTube', (value) => value);
  store.replace(JSON.stringify({ client: { id: 'fixture.apps.googleusercontent.com', secret: 'secret-fixture' },
    grants: [{ id, label: 'Fixture', refresh: 'refresh-0' }] }));
  return store;
}

test('YouTube retries transient stages, coalesces identical reads and saves rotated refresh tokens without exposing credentials', async (t) => {
  const store = await fixture(t);
  const waits: number[] = [];
  let tokenCalls = 0;
  let channelCalls = 0;
  let dailyCalls = 0;
  let channelRejected = false;
  const client = new YouTubeAnalytics(store, async (url, init) => {
    const route = new URL(String(url));
    const bearer = new Headers(init?.headers).get('authorization');
    if (route.hostname === 'oauth2.googleapis.com') {
      tokenCalls++;
      const form = init?.body as URLSearchParams;
      assert.equal(form.get('grant_type'), 'refresh_token');
      assert.equal(form.get('refresh_token'), tokenCalls < 3 ? 'refresh-0' : 'refresh-1');
      if (tokenCalls === 1) throw new TypeError('secret-fixture', { cause: { code: 'ECONNRESET' } });
      return Response.json({ access_token: 'access-' + tokenCalls, refresh_token: 'refresh-' + (tokenCalls - 1), expires_in: 3600 });
    }
    if (route.pathname.endsWith('/channels')) {
      channelCalls++;
      if (channelRejected && bearer === 'Bearer access-2') return Response.json({}, { status: 401 });
      return Response.json({ items: [{ id, snippet: { title: 'Fixture' }, statistics: { subscriberCount: '0' } }] });
    }
    dailyCalls++;
    if (dailyCalls < 3) return Response.json({}, { status: 503 });
    return Response.json({ columnHeaders: ['day', 'views', 'estimatedMinutesWatched', 'likes', 'comments', 'shares', 'subscribersGained', 'subscribersLost']
      .map((name) => ({ name })), rows: [[from, 0, null, 2, null, 0, 1, 0]] });
  }, undefined, async (milliseconds) => { waits.push(milliseconds ?? 0); });
  const [first, duplicate] = await Promise.all([client.sync(id, from, to), client.sync(id, from, to)]);
  assert.deepEqual(first, duplicate);
  assert.equal(first.channel.subscribers, 0);
  assert.deepEqual(first.rows, [[from, 0, null, 2, null, 0, 1, 0]]);
  assert.equal(tokenCalls, 2);
  assert.equal(channelCalls, 1);
  assert.equal(dailyCalls, 3);
  assert.ok(waits[2] > waits[1]);
  channelRejected = true;
  const next = await client.sync(id, from, to);
  assert.equal(channelCalls, 3);
  assert.equal(tokenCalls, 3);
  assert.doesNotMatch(JSON.stringify(next), /refresh-|secret-fixture|access-3/);
  assert.match(store.read(), /refresh-2/);
});

test('YouTube preserves subscriber totals on denied reports and keeps optional stage cooldown independent', async (t) => {
  const store = await fixture(t);
  let daily = 0;
  let rankings = 0;
  let dataCalls = 0;
  const client = new YouTubeAnalytics(store, async (url) => {
    const route = new URL(String(url));
    if (route.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'access-fixture', expires_in: 3600 });
    if (route.pathname.endsWith('/channels')) {
      dataCalls++;
      return Response.json({ items: [{ id, snippet: { title: 'Fixture' }, statistics: { subscriberCount: '100' } }] });
    }
    if (route.searchParams.get('dimensions') === 'day') {
      daily++;
      return Response.json({ error: { message: 'secret-fixture', errors: [{ reason: 'insufficientPermissions' }] } }, { status: 403 });
    }
    rankings++;
    return Response.json({}, { status: 429, headers: { 'Retry-After': '3600' } });
  });
  const first = await client.sync(id, from, to, true);
  assert.equal(first.channel.subscribers, 100);
  assert.equal(first.rankingAvailable, false);
  assert.equal(first.rows.length, 0);
  assert.match(first.issues[0].message, /daily analytics.*HTTP 403/);
  assert.doesNotMatch(JSON.stringify(first), /secret-fixture/);
  assert.ok(first.issues[1].retryAt! > Date.now() + 3500_000);
  const next = await client.sync(id, from, to, true, first.issues);
  assert.equal(next.channel.subscribers, 100);
  assert.equal(dataCalls, 2);
  assert.equal(daily, 2);
  assert.equal(rankings, 1);
});

test('YouTube exhausted network failures are stage-specific and do not erase the saved grant', async (t) => {
  const store = await fixture(t);
  let calls = 0;
  const client = new YouTubeAnalytics(store, async () => {
    calls++;
    throw new TypeError('secret-fixture', { cause: { code: 'ENETUNREACH' } });
  }, undefined, async () => {});
  await assert.rejects(client.sync(id, from, to), (error: Error) =>
    /token renewal.*ENETUNREACH/.test(error.message) && !error.message.includes('secret-fixture'));
  assert.equal(calls, 3);
  assert.match(store.read(), /refresh-0/);
});

test('YouTube renewal timeouts share a cooldown and invalid grants request reconnection', async (t) => {
  const store = await fixture(t);
  let requests = 0;
  const timingOut = new YouTubeAnalytics(store, async () => {
    requests++;
    throw new TypeError('timeout fixture', { cause: { code: 'ETIMEDOUT' } });
  }, undefined, async () => {});
  const calls = await Promise.allSettled([timingOut.sync(id, from, to), timingOut.sync(id, from, to)]);
  assert.ok(calls.every((call) => call.status === 'rejected' && /ETIMEDOUT/.test(String(call.reason))));
  assert.equal(requests, 3);
  assert.ok(timingOut.state().retryAt > Date.now());
  await assert.rejects(timingOut.sync(id, from, '2026-11-26'), /wait before refreshing/);
  assert.equal(requests, 3);
  assert.match(store.read(), /refresh-0/);

  const revoked = new YouTubeAnalytics(store, async () => {
    requests++;
    return Response.json({ error: 'invalid_grant' }, { status: 400 });
  });
  await assert.rejects(revoked.sync(id, from, to), /invalid_grant.*Reconnect/);
  assert.equal(requests, 4);
});

test('YouTube preview accepts only cached authorized thumbnail IDs and a bounded JPEG', async () => {
  const id = 'abcdefghijk';
  let permitted = true;
  let requests = 0;
  const bytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
  const thumbnails = new AnalyticsThumbnails((value) => value === id && permitted, async (url, options) => {
    requests++;
    assert.equal(url, 'https://i.ytimg.com/vi/abcdefghijk/default.jpg');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.headers, undefined);
    return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
  });
  assert.equal((await thumbnails.response('../outside')).status, 404);
  assert.deepEqual(new Uint8Array(await (await thumbnails.response(id)).arrayBuffer()), bytes);
  assert.equal((await thumbnails.response(id)).status, 200);
  permitted = false;
  assert.equal((await thumbnails.response(id)).status, 404);
  assert.equal(requests, 1);
});
