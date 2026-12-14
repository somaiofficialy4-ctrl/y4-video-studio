import { OwnerSocial } from '../src/main/growth/social.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { CredentialStore } from '../src/main/credentials.ts';
import { GrowthService } from '../src/main/growth/service.ts';
import { csvCell, parseGrowthCsv } from '../src/main/growth/ingest.ts';
import { engagement, growthSeries, monthlyChange, postingHypotheses } from '../src/growth-math.ts';
import { YouTubeAnalytics } from '../src/main/growth/youtube.ts';

const window = { from: '2026-11-01', to: '2026-11-30' };
const head = 'day,post,metric,value,unit,status,basis\n';
const csv = head + '2026-11-01,,views,5,,observed,daily\n2026-11-02,,views,,,withheld,daily';

test('growth CSV is bounded, preserves withheld values, rejects ambiguity and escapes spreadsheet formulas', () => {
  assert.equal(parseGrowthCsv(csv)[1].value, null);
  assert.equal(parseGrowthCsv(head + '2026-11-01,"a,b",views,0,,observed,daily')[0].post, 'a,b');
  assert.throws(() => parseGrowthCsv(csv + '\n2026-11-01,,views,2,,observed,daily'), /Duplicate observation/);
  assert.throws(() => parseGrowthCsv(head + '2026-02-30,,views,1,,observed,daily'), /valid YYYY-MM-DD/);
  assert.equal(csvCell('=2+2'), '"\'=2+2"');
});

test('growth owner data is isolated and remains available offline after reopen and import rollback', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'y4-growth-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  let studio = new StudioDatabase(join(path, 'studio.sqlite'));
  let service = new GrowthService(studio);
  const account = service.account({ platform: 'YouTube', label: 'A' }).id;
  const other = service.account({ platform: 'YouTube', label: 'B' }).id;
  const query = { ...window, account };
  const entry = { day: window.from, post: '', metric: 'views', value: 0, unit: '', status: 'observed', basis: 'daily' };
  service.manual({ account, fact: entry });
  service.target({ account, metric: 'views', day: window.from, target: 10 });
  service.postingTest({ account, native: 'post', cohort: 'Somali tech', published: '2026-11-01T09:30', views: 0, evidence: 'Owner report' });
  const request = { account, csv, confirmed: true };
  const preview = service.preview(request);
  assert.equal(preview.corrections, 1);
  assert.throws(() => service.import(request), /approval is missing or outdated/);
  assert.throws(() => service.import({ ...request, account: other, token: preview.token }), /outdated/);
  assert.throws(() => service.import({ ...request, csv: csv.replace('views,5', 'views,6'), token: preview.token }), /outdated/);

  service.manual({ account, fact: { ...entry, value: 1 } });
  assert.throws(() => service.import({ ...request, token: preview.token }), /outdated/);
  service.manual({ account, fact: entry });

  const approved = { ...request, token: service.preview(request).token };
  assert.equal(service.import(approved), 2);
  assert.throws(() => service.import(approved), /outdated/);
  assert.equal(service.import({ ...request, token: service.preview(request).token }), 0);
  studio.close();
  studio = new StudioDatabase(join(path, 'studio.sqlite'));
  try {
    service = new GrowthService(studio);
    const view = service.view(query);
    assert.deepEqual(view.targets, [{ metric: 'views', day: window.from, target: 10, actual: 5, observedDay: window.from }]);
    assert.equal(view.postingTests[0].views, 0);
    assert.deepEqual(view.facts.map(({ value }) => value), [5, null]);
    assert.equal(service.view({ ...query, account: other }).facts.length, 0);
    assert.match(service.csv(query), /"withheld"/);
    service.rollback({ account: other, id: view.batches[0].id, confirmed: true });
    assert.equal(service.view(query).facts.length, 2);
    service.rollback({ account, id: view.batches[0].id, confirmed: true });
    assert.equal(service.view(query).facts[0].value, 0);
  } finally { studio.close(); }
});

test('growth charts separate snapshots and event flows, currency and coverage, and weight engagement', () => {
  const values = parseGrowthCsv(head + [
    '2026-11-01,,views,10,,observed,daily', '2026-11-02,,views,20,,observed,daily',
    '2026-11-01,,views,40,,observed,snapshot', '2026-11-02,,views,50,,observed,snapshot',
    '2026-11-01,,likes,2,,observed,daily', '2026-11-01,,comments,0,,observed,daily', '2026-11-01,,shares,1,,observed,daily',
    '2026-11-01,,estimated_revenue,5,USD,observed,daily', '2026-11-01,,estimated_revenue,5,EUR,observed,daily',
  ].join('\n')).map((row) => ({ ...row, source: 'csv' as const, recorded: '' }));
  assert.deepEqual(growthSeries(values.filter(({ metric }) => metric === 'views'), 'month').map(({ value }) => value), [30, 50]);
  assert.equal(growthSeries(values.filter(({ metric }) => metric === 'estimated_revenue'), 'year').length, 2);
  assert.deepEqual(engagement(values), { views: 10, interactions: 3, days: 1, percent: 30 });
  assert.equal(engagement(values.filter(({ metric }) => metric !== 'shares')), undefined);
  const first = values[0];
  assert.equal(monthlyChange([first, { ...first, day: '2026-12-02', value: 20 }]), undefined);
  assert.equal(monthlyChange([first, { ...first, day: '2026-12-01', value: 20 }])?.percent, 100);
  assert.equal(monthlyChange([{ ...first, value: 0 }, { ...first, day: '2026-12-01', value: 20 }])?.percent, null);
  const tests = [0, 1, 2, 3, 4, 5].map((i) => ({ native: String(i), cohort: 'Somali tech', evidence: 'Owner report',
    published: i < 3 ? '2026-11-01T08:30' : '2026-11-02T16:30', views: i < 3 ? 20 + i : i }));
  assert.deepEqual(postingHypotheses(tests.slice(0, 5)), []);
  assert.equal(postingHypotheses(tests)[0].leading.hour, 8);
});

test('YouTube uses least-privilege desktop grants, checks account identity, and pauses on throttling', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'y4-growth-oauth-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const account = 'UC' + 'x'.repeat(22);
  const store = new CredentialStore(join(path, 'youtube.credential'), {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value) => Buffer.from(value, 'utf8'), decryptString: (value) => value.toString('utf8'),
  }, 'YouTube', (value) => value);
  const config = { installed: { client_id: 'fixture.apps.googleusercontent.com', client_secret: 'fixture' } };
  let different = false;
  let throttled = false;
  let calls = 0;
  const connector = new YouTubeAnalytics(store, async (url, options) => {
    calls++;
    const target = new URL(String(url));
    const path = target.pathname;
    if (path === '/token') return Response.json({ access_token: 'token-fixture', refresh_token: 'refresh-fixture', refresh_token_expires_in: 90 });
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer token-fixture');
    if (path.endsWith('/channels')) return Response.json({ items: [{ id: different ? 'UC' + 'y'.repeat(22) : account, snippet: { title: 'Fixture' } }] });
    if (throttled) return Response.json({}, { status: 429, headers: { 'Retry-After': '120' } });
    if (target.searchParams.get('dimensions') === 'video') {
      assert.equal(target.searchParams.get('sort'), '-views');
      return Response.json({ columnHeaders: [{ name: 'video' }, { name: 'views' }], rows: [['AbcdEfGH123', 17]] });
    }
    const columns = ['day', 'views', 'estimatedMinutesWatched', 'likes', 'comments', 'shares', 'subscribersGained', 'subscribersLost'];
    return Response.json({ columnHeaders: columns.map((name) => ({ name })), rows: [['2026-11-01', 1, 2, 3, 4, 5, 6, 7]] });
  }, async (_config, _browser, _signal, scope) => {
    assert.equal(scope?.split(' ').length, 2);
    assert.ok(scope?.includes('yt-analytics.readonly'));
    return { code: 'fixture', redirect: 'http://127.0.0.1:1234/oauth2callback', verifier: 'verifier' };
  });
  const connected = await connector.connect(config, async () => {});
  assert.equal(JSON.stringify(connected).includes('refresh-fixture'), false);
  assert.equal((await connector.sync(account, window.from, window.to)).rows.length, 1);
  assert.ok((connected.channels[0].expires ?? 0) > Date.now());
  assert.deepEqual((await connector.sync(account, window.from, window.to, true)).top, [{ id: 'AbcdEfGH123', views: 17 }]);
  different = true;
  await assert.rejects(connector.sync(account, window.from, window.to), /different YouTube channel/);
  different = false;
  throttled = true;
  const limited = await connector.sync(account, window.from, window.to);
  assert.match(limited.issues[0].message, /daily analytics.*HTTP 429/);
  const before = calls;
  const paused = await connector.sync(account, window.from, window.to);
  assert.match(paused.issues[0].message, /temporarily paused/);
  assert.equal(calls, before + 2); // Unknown access expiry means renew, then read channel; skip the cooled-down report.
  assert.equal(connector.disconnect(account).channels.length, 0);
});

test('official TikTok and Meta reads use isolated owner tokens, omit secrets, and preserve missing observations', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'y4-owner-social-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const store = new CredentialStore(join(folder, 'social.credential'), {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value) => Buffer.from(value), decryptString: (value) => value.toString(),
  }, 'Social', (value) => value);
  const client = new OwnerSocial(store, async (url, init) => {
    const target = new URL(String(url));
    const token = new Headers(init?.headers).get('authorization');
    if (target.hostname === 'open.tiktokapis.com') {
      assert.equal(token, 'Bearer tiktok-fixture');
      if (target.pathname.includes('user/info')) return Response.json({ data: { user: { open_id: 'owner', display_name: 'Creator', follower_count: 0 } } });
      assert.equal(init?.method, 'POST');
      assert.match(target.pathname, /video\/list/);
      return Response.json({ data: { videos: [{ id: '1234', view_count: 4 }] } });
    }
    assert.equal(target.hostname, 'graph.facebook.com');
    if (token === 'Bearer facebook-fixture') {
      if (target.pathname.endsWith('/me')) return Response.json({ id: '123', name: 'Page' });
      if (target.pathname.endsWith('/published_posts')) {
        assert.match(target.searchParams.get('fields') ?? '', /reactions/);
        return Response.json({ data: [{ id: '123_12', created_time: '2026-11-02T08:00:00Z',
          reactions: { summary: { total_count: 0 } }, comments: { summary: { total_count: 2 } } }] });
      }
      assert.equal(target.pathname, '/v26.0/123/insights');
      return Response.json({ data: [{ name: target.searchParams.get('metric'), values: [{ end_time: '2026-11-02T08:00:00+0000', value: 3 }] }] });
    }
    assert.equal(token, 'Bearer instagram-fixture');
    if (target.pathname.endsWith('/me')) return Response.json({ instagram_business_account: { id: '456', username: 'Professional' } });
    if (target.pathname.endsWith('/media')) return Response.json({ data: [{ id: '999', like_count: 1, comments_count: 0 }] });
    assert.equal(target.pathname, '/v26.0/456/insights');
    if (target.searchParams.get('metric_type') === 'total_value') {
      assert.match(target.searchParams.get('metric') ?? '', /total_interactions/);
      return Response.json({ data: [{ name: 'total_interactions', total_value: { value: 4 } }, { name: 'reach', total_value: { value: 0 } }] });
    }
    return Response.json({ data: [{ name: 'reach', values: [{ end_time: '2026-11-02T08:00:00+0000', value: 8 }] }] });
  });
  assert.doesNotMatch(JSON.stringify(await client.connect('TikTok', 'tiktok-fixture')), /tiktok-fixture/);
  await client.connect('Facebook', 'facebook-fixture');
  await client.connect('Instagram', 'instagram-fixture');
  await assert.rejects(client.sync('Instagram', '123'), /Choose a connected account/);
  const tiktok = await client.sync('TikTok', 'owner');
  assert.equal(tiktok.channel.followers, 0);
  assert.deepEqual(tiktok.observations.map(({ value }) => value), [4, null, null, null]);
  assert.equal((await client.sync('Facebook', '123')).observations[0].value, 3);
  assert.equal((await client.sync('Instagram', '456')).observations[0].value, 8);
  const facebook = await client.sync('Facebook', '123', true);
  assert.deepEqual(facebook.observations.map(({ metric }) => metric), ['page_total_actions', 'page_media_view', 'page_total_media_view_unique']);
  assert.equal(facebook.posts[0].reactions, 0);
  assert.equal(facebook.posts[0].shares, null);
  const instagram = await client.sync('Instagram', '456', true);
  assert.equal(instagram.observations[2].value, 0);
  assert.ok(instagram.observations[2].periodStart);
  assert.equal(instagram.posts[0].comments, 0);
  assert.equal((await client.disconnect('TikTok', 'owner')).channels.length, 0);
  assert.equal(client.state('Facebook').channels.length, 1);
});
