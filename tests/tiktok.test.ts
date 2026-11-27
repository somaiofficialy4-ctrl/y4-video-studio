import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CredentialStore } from '../src/main/credentials.ts';
import { diagnosticText, providerDiagnostic } from '../src/main/growth/tiktok/diagnostics.ts';
import { createTikTokBroker } from '../src/main/growth/tiktok/broker.ts';
import { authorizeTikTok, TikTokBrokerClient } from '../src/main/growth/tiktok/client.ts';
import { TikTokAnalytics } from '../src/main/growth/tiktok/service.ts';
import { tiktokRedirectPath, tiktokScopes } from '../src/tiktok-contracts.ts';

test('TikTok broker launcher loads its TypeScript entry without native type stripping', () => {
  const result = spawnSync(process.execPath, ['scripts/run-tiktok-broker.mjs', 'sandbox'],
    { encoding: 'utf8', timeout: 10_000, env: { ...process.env, NODE_OPTIONS: '' } });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage: npm run tiktok:broker -- sandbox/);
});

test('TikTok Desktop OAuth uses official hex PKCE and rejects invalid state and duplicate callback fields', async () => {
  let challenge: string | null = null;
  const authorization = await authorizeTikTok('sandbox-key', async (target) => {
    const request = new URL(target);
    assert.equal(request.origin + request.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
    assert.equal(request.searchParams.get('scope'), tiktokScopes.join(','));
    assert.equal(request.searchParams.get('code_challenge_method'), 'S256');
    challenge = request.searchParams.get('code_challenge');
    const state = request.searchParams.get('state')!;
    const redirect = new URL(request.searchParams.get('redirect_uri')!);
    assert.equal(redirect.hostname, '127.0.0.1');
    assert.equal(redirect.pathname, tiktokRedirectPath);
    const wrong = await fetch(redirect + '?state=' + '0'.repeat(64) + '&code=fixture');
    assert.equal(wrong.status, 400);
    await wrong.body?.cancel();
    const duplicate = await fetch(redirect + '?state=' + state + '&state=' + state + '&code=fixture');
    assert.equal(duplicate.status, 400);
    await duplicate.body?.cancel();
    const valid = await fetch(redirect + '?state=' + state + '&code=sample%2Bcode');
    assert.equal(valid.status, 200);
    assert.doesNotMatch(await valid.text(), /sample\+code/);
  }, AbortSignal.timeout(5_000));
  assert.equal(authorization.code, 'sample+code');
  assert.equal(challenge, createHash('sha256').update(authorization.verifier).digest('hex'));
});

test('TikTok Sandbox routes exchange and refresh through broker, then preserves grants after failed revocation', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-tiktok-fixture-'));
  const socket = join(folder, 'broker.sock');
  const store = new CredentialStore(join(folder, 'tiktok.credential'), {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value) => Buffer.from(value, 'utf8'), decryptString: (value) => value.toString('utf8'),
  }, 'TikTok', (value) => value);
  let now = Date.now();
  let rotated = 0;
  let revokeDenied = true;
  let scope = tiktokScopes.join(',');
  let account = 'tiktok-open-id';
  let limit = false;
  let denyStats = false;
  let exchangeFailure: string | undefined;
  const diagnostics: string[] = [];
  const broker = createTikTokBroker({ key: 'sandbox-key', secret: 'fixture-client-secret', environment: 'sandbox' }, async (url, options) => {
    const route = new URL(String(url));
    const form = new URLSearchParams(String(options?.body));
    assert.equal(route.origin, 'https://open.tiktokapis.com');
    assert.equal(options?.redirect, 'error');
    assert.equal(form.get('client_secret'), 'fixture-client-secret');
    assert.equal(form.get('client_key'), 'sandbox-key');
    if (route.pathname.endsWith('/revoke/')) {
      assert.equal(form.get('token'), 'access-' + rotated);
      return revokeDenied ? Response.json({ error: 'invalid_request', error_description: 'fixture-client-secret' }, { status: 400 }) : new Response(null, { status: 204 });
    }
    if (form.get('grant_type') === 'refresh_token') {
      assert.equal(form.get('refresh_token'), 'refresh-' + rotated);
      rotated++;
    } else {
      assert.equal(form.get('grant_type'), 'authorization_code');
      assert.equal(form.get('code'), 'fixture+code=%2B');
      assert.equal(new Headers(options?.headers).get('content-type'), 'application/x-www-form-urlencoded');
      if (exchangeFailure) return Response.json({ error: exchangeFailure,
        error_description: 'redirect_uri mismatch: fixture-client-secret fixture+code=%2B', log_id: 'fixture-refresh-secret' });

      assert.equal(form.get('redirect_uri'), 'http://127.0.0.1:4567' + tiktokRedirectPath);
      assert.equal(form.get('code_verifier'), 'v'.repeat(48));
    }
    return Response.json({ access_token: 'access-' + rotated, refresh_token: 'refresh-' + rotated, open_id: account,
      expires_in: 3600, refresh_expires_in: 604_800, scope, token_type: 'Bearer' });
  }, (message) => diagnostics.push(message));
  t.after(async () => {
    broker.closeAllConnections();
    await new Promise<void>((resolve) => broker.close(() => resolve()));
    await rm(folder, { force: true, recursive: true });
  });
  await new Promise<void>((resolve, reject) => { broker.once('error', reject); broker.listen(socket, resolve); });
  const pipe = new TikTokBrokerClient(async () => socket);
  await assert.rejects(pipe.send('/refresh', { key: 'sandbox-key', environment: 'production', refresh: 'fixture' }), /environment/);
  let reads = 0;
  let videoReads = 0;
  const connector = new TikTokAnalytics(store, pipe, async (url, options) => {
    reads++;
    const route = new URL(String(url));
    assert.equal(route.origin, 'https://open.tiktokapis.com');
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer access-' + rotated);
    if (limit) return Response.json({}, { status: 429, headers: { 'retry-after': '120' } });
    if (denyStats && route.searchParams.get('fields')?.includes('following_count')) {
      return Response.json({ code: 'scope_not_authorized' }, { status: 401 });
    }
    if (route.pathname.endsWith('/user/info/')) return Response.json({ data: { user: { open_id: account, display_name: 'Owner',
      follower_count: 0, following_count: 6, likes_count: 12, video_count: 1 } }, error: { code: 'ok' } });
    videoReads++;
    return Response.json({ data: { videos: [{ id: '123', title: 'One public video', create_time: 1, view_count: 9, like_count: 0 }], has_more: false } });
  }, async () => ({ code: 'fixture+code=%2B', redirect: 'http://127.0.0.1:4567' + tiktokRedirectPath, verifier: 'v'.repeat(48) }), () => now);
  exchangeFailure = 'invalid_client';
  await assert.rejects(connector.connect(async () => {}), /broker credentials.*exchange · HTTP 200 · invalid_client · check redirect_uri/);
  assert.equal(store.exists(), false);
  assert.deepEqual(diagnostics, ['TikTok rejected a broker request (exchange · HTTP 200 · invalid_client · check redirect_uri)']);
  exchangeFailure = undefined;
  const state = await connector.connect(async () => {});
  const id = state.channels[0].id;
  assert.equal(state.broker, 'sandbox');
  assert.doesNotMatch(JSON.stringify(state), /fixture-client-secret|access-0|refresh-0|tiktok-open-id/);
  assert.doesNotMatch(store.read(), /fixture-client-secret/);

  const report = await connector.sync(id);
  assert.deepEqual(report.profile, { label: 'Owner', followers: 0, following: 6, likes: 12, videos: 1 });
  assert.deepEqual(report.videos[0], { id: '123', title: 'One public video', published: '1970-01-01T00:00:01.000Z',
    views: 9, likes: 0, comments: null, shares: null });
  assert.doesNotMatch(JSON.stringify(report), /access-0|refresh-0|tiktok-open-id/);
  denyStats = true;
  const limitedProfile = await connector.sync(id);
  assert.equal(limitedProfile.profile.followers, null);
  assert.equal(limitedProfile.videos.length, 1);
  assert.equal(rotated, 0);
  denyStats = false;
  limit = true;
  await assert.rejects(connector.sync(id), /rate-limited/);
  const before = reads;
  await assert.rejects(connector.sync(id), /paused/);
  assert.equal(reads, before);
  limit = false;

  now += 3600_000;
  scope = 'user.info.basic';
  const previousVideos = videoReads;
  const partial = await connector.sync(id);
  assert.equal(rotated, 1);
  assert.match(store.read(), /refresh-1/);
  assert.doesNotMatch(store.read(), /refresh-0/);
  assert.equal(partial.profile.followers, null);
  assert.equal(partial.videoStatus, 'scopeRequired');
  assert.equal(videoReads, previousVideos);

  account = 'wrong-open-id';
  await assert.rejects(connector.sync(id), /different or invalid account/);
  account = 'tiktok-open-id';
  await assert.rejects(connector.disconnect(id, true), (error: Error) => /rejected/.test(error.message) && !error.message.includes('fixture-client-secret'));
  assert.equal((await connector.state()).channels.length, 1);
  revokeDenied = false;
  assert.equal((await connector.disconnect(id, true)).channels.length, 0);
  assert.equal(store.exists(), false);
});

test('TikTok diagnostics omit unknown payload strings and constrain diagnostic hints', () => {
  const info = providerDiagnostic(400, { error: 'private-string', error_description: 'code_verifier invalid: private-string', log_id: 'private-string' });
  assert.equal(diagnosticText('exchange', info), ' (exchange · HTTP 400 · check pkce)');
  assert.equal(diagnosticText('profile read', providerDiagnostic(403, { error: { code: 'scope_not_authorized', message: 'private-string' } })),
    ' (profile read · HTTP 403 · scope_not_authorized)');
  assert.equal(diagnosticText('exchange', { status: 400, code: 'private-string', hint: 'private-string' }), ' (exchange · HTTP 400)');
});
