import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AnalyticsReadError } from '../src/main/growth/live-error.ts';
import { UnifiedAnalytics } from '../src/main/growth/unified.ts';
import { analyticsRetentionDays, audiencePeriods, metricInRange, millisecondsPerDay, netAudience, type LiveAccount, type OwnerSnapshot } from '../src/unified-analytics.ts';

const start = Date.parse('2026-11-02T12:00:00Z');
const report = (audience: number | null): OwnerSnapshot => ({
  audience, from: '2026-11-01', to: '2026-11-02', postBasis: 'recent post totals', posts: [],
  rows: [{ metric: 'reach', value: null, day: '2026-11-01', basis: 'day' }],
});

test('local unified analytics history is opt-in, survives reopening, isolates accounts, and respects cache and retry deadlines', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'y4-unified-cache-'));
  t.after(() => rm(parent, { force: true, recursive: true }));
  let now = start;
  let audience: number | null = 0;
  let failure: AnalyticsReadError | undefined;
  let reads = 0;
  const instagram: LiveAccount[] = [{ id: 'owner-1', label: 'One' }, { id: 'owner-2', label: 'Two' }];
  const inactive = { state: () => ({ secure: true, channels: [] }), load: async () => report(null) };
  const connected = { state: () => ({ secure: true, channels: instagram }), async load(id: string) {
    reads++;
    if (id === 'owner-1' && failure) throw failure;
    return report(id === 'owner-1' ? audience : null);
  } };
  const adapters = { YouTube: inactive, Facebook: inactive, Instagram: connected };
  const path = join(parent, 'owner-analytics.sqlite');
  let analytics = new UnifiedAnalytics(path, adapters, true, () => now);
  t.after(() => analytics.close());
  await analytics.refresh('open');
  assert.equal(reads, 0);
  assert.equal(analytics.view().minutes, 30);

  analytics.configure({ enabled: true, automatic: true, minutes: 30 });
  await Promise.all([analytics.refresh('open'), analytics.refresh('scheduled'), analytics.refresh('manual', 'Instagram')]);
  assert.equal(reads, 2);
  assert.equal(analytics.view().accounts[0].snapshot?.audience, 0);
  assert.equal(analytics.view().accounts[1].snapshot?.audience, null);

  now += 29 * 60_000;
  await analytics.refresh('scheduled');
  assert.equal(reads, 2);
  now += 60_000;
  await analytics.refresh('scheduled');
  assert.equal(reads, 4);
  assert.equal(analytics.view().accounts[0].audience.length, 2);

  now += millisecondsPerDay;
  audience = 3;
  await analytics.refresh('manual');
  analytics.close();
  analytics = new UnifiedAnalytics(path, adapters, true, () => now);
  const first = analytics.view().accounts[0];
  assert.deepEqual(first.audience.map(({ value }) => value), [0, 0, 3]);
  assert.equal(first.snapshot?.rows[0]?.value, null);
  assert.equal(first.snapshot?.rows.length, 1);

  now += 30 * 60_000;
  failure = new AnalyticsReadError('throttled', 'throttled', now + 60 * 60_000);
  await analytics.refresh('scheduled');
  assert.equal(analytics.view().accounts[0].status, 'throttled');
  analytics.close();
  analytics = new UnifiedAnalytics(path, adapters, true, () => now);
  const duringCooldown = reads;
  await analytics.refresh('manual', 'Instagram');
  assert.equal(reads, duringCooldown);
  assert.equal(analytics.view().accounts[0].snapshot?.audience, 3);

  now += 60 * 60_000;
  failure = new AnalyticsReadError('revoked', 'authorization');
  await analytics.refresh('manual', 'Instagram');
  assert.equal(analytics.view().accounts[0].status, 'reauthorize');
  assert.equal(analytics.view().accounts[0].snapshot, undefined);
  assert.deepEqual(analytics.view().accounts[0].audience, []);
  failure = undefined;
  analytics.reconnected('Instagram', 'owner-1');
  await analytics.refresh('manual', 'Instagram');
  assert.equal(analytics.view().accounts[0].snapshot?.audience, 3);

  now += analyticsRetentionDays * millisecondsPerDay;
  assert.ok(analytics.view().accounts.every((account) => account.audience.length === 0 && !account.snapshot));
  instagram.splice(0, 1);
  analytics.remove('Instagram', 'owner-1');
  assert.deepEqual(analytics.view().accounts.map(({ id }) => id), ['owner-2']);
  analytics.configure({ enabled: false, automatic: false, minutes: 60 });
  await analytics.refresh('open');
  assert.equal(analytics.view().enabled, false);
});

test('audience comparisons distinguish unavailable measurements, zero baseline and aligned periods', () => {
  assert.deepEqual(netAudience(0, 7), { net: 7, percent: null });
  assert.deepEqual(netAudience(10, 9), { net: -1, percent: -10 });
  assert.equal(netAudience(null, 9), undefined);
  const points = [{ observed: start, value: 0 }, { observed: start + 2 * millisecondsPerDay, value: 3 }];
  assert.equal(audiencePeriods(points, 'weekly')[0].observedDays, 2);
  assert.equal(audiencePeriods(points, 'daily')[1].previous?.value, 0);
  assert.equal(audiencePeriods(points, 'monthly')[0].key, '2026-11');
  assert.equal(audiencePeriods(points, 'yearly')[0].key, '2026');
  assert.equal(metricInRange({ metric: 'reach', value: 0, basis: 'interval', from: '2026-11-01', day: '2026-11-08' }, '2026-11-02', '2026-11-09'), false);
});

test('partial YouTube refresh preserves earlier report and ranking while replacing the subscriber total', async (t) => {
  let now = start;
  let partial = false;
  const rank = { id: 'abcdefghijk', label: 'Authorized fixture', views: 17, thumbnail: true };
  const youtube = { state: () => ({ secure: true, channels: [{ id: 'youtube-fixture', label: 'Owner' }] }),
    async load(): Promise<OwnerSnapshot> {
      if (!partial) return { ...report(11), posts: [rank], postBasis: 'period views', rankingAvailable: true };
      return { ...report(12), rows: [], issues: [{ stage: 'top videos', message: 'Provider unavailable' }],
        rankingAvailable: false, from: '2026-11-02', to: '2026-11-03', postBasis: 'period views' };
    } };
  const inactive = { state: () => ({ secure: true, channels: [] }), load: async () => report(null) };
  const service = new UnifiedAnalytics(':memory:', { YouTube: youtube, Facebook: inactive, Instagram: inactive }, true, () => now);
  t.after(() => service.close());
  service.configure({ enabled: true, automatic: true, minutes: 30 });
  await service.refresh('open', 'YouTube');
  assert.equal(service.hasYouTubeThumbnail(rank.id), true);
  partial = true;
  now += millisecondsPerDay;
  await service.refresh('scheduled', 'YouTube');
  const snapshot = service.view().accounts[0].snapshot;
  assert.equal(snapshot?.audience, 12);
  assert.deepEqual(snapshot?.posts, [rank]);
  assert.equal(snapshot?.from, '2026-11-01');
  assert.equal(snapshot?.rows.length, 1);
  assert.equal(snapshot?.rankingObserved, start);
  now = start + analyticsRetentionDays * millisecondsPerDay;
  assert.deepEqual(service.view().accounts[0].snapshot?.posts, []);
  assert.equal(service.hasYouTubeThumbnail(rank.id), false);
});
