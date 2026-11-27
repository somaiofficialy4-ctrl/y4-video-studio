import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { CredentialStore } from '../src/main/credentials.ts';
import { OwnerSocial } from '../src/main/growth/social.ts';
import { liveAdapters, UnifiedAnalytics } from '../src/main/growth/unified.ts';
import { YouTubeAnalytics } from '../src/main/growth/youtube.ts';
import { analyticsRetentionDays, audiencePeriods, millisecondsPerDay, netAudience } from '../src/unified-analytics.ts';

const minute = 60_000;
const baseline = Date.parse('2026-11-27T09:00:00Z');
const storage = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (message: string) => Buffer.from(message), decryptString: (value: Buffer) => value.toString(),
};

test('Meta refresh records real same-day zero/decreases and isolates optional errors, cooldowns, and reconnects', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'y4-meta-refresh-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const store = new CredentialStore(join(directory, 'social.credential'), storage, 'Meta', (value) => value);
  const youtube = new YouTubeAnalytics(new CredentialStore(join(directory, 'yt.credential'), storage));
  let now = baseline;
  let facebook: number | undefined = 0;
  let instagram = 100;
  let fbOptional: (() => Response) | undefined;
  let igOptional: (() => Response) | undefined;
  let fbIdentity: (() => Response) | undefined;
  let igIdentity: (() => Response) | undefined;
  const reads = { fb: 0, ig: 0, fbOptional: 0, igOptional: 0 };
  const igTokens = new Set<string | null>();
  const owners = new OwnerSocial(store, async (url, init) => {
    const target = new URL(String(url));
    assert.equal(target.origin, 'https://graph.facebook.com');
    assert.equal(init?.method, 'GET');
    const token = new Headers(init?.headers).get('authorization');
    const ig = target.searchParams.get('fields')?.includes('instagram_business_account') || target.pathname.startsWith('/v26.0/456/');
    if (ig) igTokens.add(token);
    if (target.pathname.endsWith('/me')) {
      if (ig) {
        reads.ig++;
        return igIdentity ? igIdentity() : Response.json({ id: '123',
          instagram_business_account: { id: '456', username: 'fixture_ig', followers_count: instagram } });
      }
      reads.fb++;
      return fbIdentity ? fbIdentity() : Response.json({ id: '123', name: 'Fixture Page', followers_count: facebook });
    }
    if (ig) reads.igOptional++; else reads.fbOptional++;
    const error = ig ? igOptional : fbOptional;
    return error ? error() : Response.json({ data: [] });
  }, () => now);
  const analytics = new UnifiedAnalytics(join(directory, 'owner-analytics.sqlite'), liveAdapters(youtube, owners), true, () => now);
  t.after(() => analytics.close());
  const account = (platform: 'Facebook' | 'Instagram') => analytics.view().accounts.find((entry) => entry.platform === platform)!;
  await owners.connect('Facebook', 'shared-page-fixture');
  await owners.connect('Instagram', 'shared-page-fixture');
  analytics.configure({ enabled: true, automatic: true, minutes: 30 });
  await analytics.refresh('open');
  assert.equal(account('Facebook').snapshot?.audience, 0);
  assert.equal(account('Instagram').snapshot?.audience, 100);

  facebook = 1;
  instagram = 99;
  now += 3 * minute;
  await analytics.refresh('manual', 'Facebook');
  assert.deepEqual(account('Facebook').deferred, { reason: 'cache', until: baseline + 5 * minute });
  assert.equal(account('Facebook').snapshot?.audience, 0);
  now += 2 * minute;
  fbOptional = () => Response.json({ error: { code: 190, error_subcode: 463, message: 'shared-page-fixture' } }, { status: 400 });
  igOptional = () => Response.json({ error: { code: 200, message: 'shared-page-fixture' } }, { status: 401 });
  await analytics.refresh('manual');
  assert.equal(account('Facebook').snapshot?.audience, 1);
  assert.equal(account('Instagram').snapshot?.audience, 99);
  assert.equal(account('Facebook').status, 'connected');
  assert.equal(account('Instagram').status, 'connected');
  assert.match(account('Facebook').snapshot?.issues?.[0].message ?? '', /insights.*code 190\/463/);
  assert.doesNotMatch(JSON.stringify(analytics.view()), /shared-page-fixture/);
  igOptional = undefined;
  assert.deepEqual(netAudience(0, 1), { net: 1, percent: null });
  assert.deepEqual(netAudience(100, 99), { net: -1, percent: -1 });
  assert.equal(audiencePeriods(account('Facebook').audience, 'daily')[0].observedDays, 1);

  facebook = 0;
  now += 30 * minute;
  fbOptional = () => Response.json({ error: { code: 32 } }, { status: 429, headers: { 'Retry-After': '3600' } });
  const beforeOptional = reads.fbOptional;
  await analytics.refresh('scheduled');
  assert.equal(reads.fbOptional, beforeOptional + 1);
  assert.deepEqual(account('Facebook').audience.map((point) => point.value), [0, 1, 0]);
  assert.deepEqual(account('Instagram').audience.map((point) => point.value), [100, 99, 99]);
  assert.equal(account('Facebook').snapshot?.audience, 0);
  assert.equal(account('Facebook').audience.at(-1)?.observed, now);
  assert.deepEqual(netAudience(1, 0), { net: -1, percent: -100 });
  assert.deepEqual(netAudience(99, 99), { net: 0, percent: 0 });

  now += 5 * minute;
  facebook = undefined;
  await analytics.refresh('manual', 'Facebook');
  assert.equal(reads.fbOptional, beforeOptional + 1, 'cooldown skips only optional reports');
  assert.equal(account('Facebook').snapshot?.audience, null);
  assert.deepEqual(account('Facebook').audience.map((point) => point.value), [0, 1, 0, null]);

  now += 5 * minute;
  fbIdentity = () => { throw new TypeError('shared-page-fixture'); };
  await analytics.refresh('manual', 'Facebook');
  assert.equal(account('Facebook').status, 'unavailable');
  assert.equal(account('Facebook').audience.length, 4);
  assert.match(account('Facebook').problem ?? '', /account verification could not reach/);
  const lastRead = reads.fb;
  await analytics.refresh('manual', 'Facebook');
  assert.equal(reads.fb, lastRead);
  assert.equal(account('Facebook').deferred?.reason, 'cooldown');

  now += 5 * minute;
  fbIdentity = () => Response.json({ error: { code: 190, error_subcode: 463 } }, { status: 400 });
  await analytics.refresh('manual', 'Facebook');
  assert.equal(account('Facebook').status, 'reauthorize');
  assert.match(account('Facebook').problem ?? '', /190\/463/);
  assert.equal(account('Facebook').snapshot, undefined);
  assert.equal(owners.state('Facebook').channels.length, 1);
  assert.equal(account('Instagram').status, 'connected');

  facebook = 0;
  fbIdentity = undefined;
  const verified = await owners.connect('Facebook', 'replacement-page-fixture');
  analytics.reconnected('Facebook', verified.verified.id, verified.verified);
  assert.equal(account('Facebook').audience.at(-1)?.value, 0);
  assert.equal(account('Instagram').snapshot?.audience, 99);
  now += minute;
  facebook = 1;
  const panel = await owners.sync('Facebook', '123');
  analytics.recordMetaReport('Facebook', panel);
  assert.equal(account('Facebook').snapshot?.audience, 1);
  assert.equal(account('Facebook').audience.at(-1)?.observed, now);
  assert.deepEqual(account('Facebook').audience.map((row) => row.value), [0, 1]);
  const saved = JSON.parse(store.read()) as { platform: string; token: string }[];
  assert.equal(saved.find((row) => row.platform === 'Instagram')?.token, 'shared-page-fixture');
  assert.equal(saved.find((row) => row.platform === 'Facebook')?.token, 'replacement-page-fixture');
  assert.deepEqual([...igTokens], ['Bearer shared-page-fixture']);

  now += 5 * minute;
  igIdentity = () => Response.json({}, { status: 401 });
  await analytics.refresh('manual', 'Instagram');
  assert.equal(account('Instagram').status, 'unavailable');
  assert.equal(account('Instagram').snapshot?.audience, 99);
  now += 5 * minute;
  igIdentity = () => Response.json({ error: { code: 190, error_subcode: 467 } }, { status: 401 });
  await analytics.refresh('manual', 'Instagram');
  assert.equal(account('Instagram').status, 'reauthorize');
  assert.match(account('Instagram').problem ?? '', /190\/467/);
  assert.equal(account('Facebook').status, 'connected');
  assert.equal(owners.state('Instagram').channels.length, 1);

  now += analyticsRetentionDays * millisecondsPerDay;
  assert.equal(account('Facebook').audience.length, 0);
});

test('legacy Meta reconnect states are rechecked and daily SQLite samples migrate intact', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'y4-meta-legacy-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const path = join(directory, 'owner-analytics.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE audience (platform TEXT, owner TEXT, day TEXT, observed INTEGER, value INTEGER, PRIMARY KEY(platform,owner,day)) STRICT;
    CREATE TABLE attempts (platform TEXT, owner TEXT, status TEXT, next INTEGER, failures INTEGER, problem TEXT, PRIMARY KEY(platform,owner)) STRICT;
    INSERT INTO attempts VALUES ('Facebook','page','reauthorize',0,0,NULL),('Instagram','ig','reauthorize',0,0,'confirmed');
  `);
  db.prepare('INSERT INTO audience VALUES (?,?,?,?,?)').run('Facebook', 'page', '2026-11-27', baseline, 1);
  db.close();
  const snapshot = { audience: 0, rows: [], posts: [], postBasis: 'recent post totals' as const, from: '2026-11-27', to: '2026-11-27' };
  const adapter = (id?: string) => ({ state: () => ({ secure: true, channels: id ? [{ id, label: id }] : [] }), load: async () => snapshot });
  const analytics = new UnifiedAnalytics(path, { YouTube: adapter(), Facebook: adapter('page'), Instagram: adapter('ig') }, true, () => baseline + minute);
  t.after(() => analytics.close());
  analytics.configure({ enabled: true, automatic: true, minutes: 30 });
  assert.equal(analytics.view().accounts[0].status, 'connected');
  assert.equal(analytics.view().accounts[1].status, 'reauthorize');
  await analytics.refresh('manual', 'Facebook');
  assert.deepEqual(analytics.view().accounts[0].audience.map((point) => point.value), [1, 0]);
});
