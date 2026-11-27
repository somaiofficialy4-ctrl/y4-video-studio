import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, openSync } from 'node:fs';
import { analyticsRetentionDays, intervals, millisecondsPerDay, type AnalyticsSnapshot, type LiveAccount, type LivePlatform,
  type OwnerSnapshot, type UnifiedAccount, type UnifiedView } from '../../unified-analytics.ts';
import { AnalyticsReadError } from './live-error.ts';
import type { OwnerSocial } from './social.ts';
import type { YouTubeAnalytics } from './youtube.ts';

export const livePlatforms = ['YouTube', 'Facebook', 'Instagram'] as const;
type Adapter = { state: () => { secure: boolean; channels: LiveAccount[] }; load: (id: string, previous?: AnalyticsSnapshot) => Promise<OwnerSnapshot> };
type Settings = Pick<UnifiedView, 'enabled' | 'automatic' | 'minutes'>;
type Attempt = { status: UnifiedAccount['status']; next: number; failures: number; problem?: string };
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const cacheFloor = 5 * 60_000;

export function liveAdapters(youtube: YouTubeAnalytics, owners: OwnerSocial): Record<LivePlatform, Adapter> {
  const meta = (platform: 'Facebook' | 'Instagram'): Adapter => ({
    state: () => owners.state(platform),
    async load(id) {
      const report = await owners.sync(platform, id, true);
      const rows = report.observations.flatMap((row) => row.periodEnd ? [{ metric: row.metric, value: row.value,
        day: row.periodEnd, from: row.periodStart, basis: row.periodStart ? 'interval' as const : 'day' as const }] : []);
      const days = rows.map((row) => row.day.slice(0, 10)).sort();
      return { audience: report.channel.followers, rows, posts: report.posts, postBasis: 'recent post totals',
        from: days[0] ?? report.observed.slice(0, 10), to: days.at(-1) ?? report.observed.slice(0, 10) };
    },
  });
  return {
    YouTube: { state: () => youtube.state(), async load(id, previous) {
      const to = utcDay(Date.now());
      const from = utcDay(Date.now() - 89 * millisecondsPerDay);
      const result = await youtube.sync(id, from, to, true, previous?.issues);
      return { audience: result.channel.subscribers, posts: result.top, from, to, postBasis: 'period views', issues: result.issues, rankingAvailable: result.rankingAvailable,
        rows: result.rows.flatMap(([day, ...values]) => values.flatMap((value, index) =>
          typeof day === 'string' && (value === null || typeof value === 'number' && value >= 0)
            ? [{ day, value, metric: result.columns[index + 1], basis: 'day' as const }] : [])) };
    } },
    Facebook: meta('Facebook'), Instagram: meta('Instagram'),
  };
}

export class UnifiedAnalytics {
  private readonly db: DatabaseSync;
  private active?: string;
  private generation = 0;
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private closed = false;
  private lastPrune = Number.NEGATIVE_INFINITY;

  constructor(path: string, private readonly adapters: Record<LivePlatform, Adapter>,
    private readonly live: boolean, private readonly now = Date.now) {
    if (path !== ':memory:') {
      closeSync(openSync(path, 'a', 0o600));
      chmodSync(path, 0o600);
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA trusted_schema=OFF;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER, automatic INTEGER, minutes INTEGER) STRICT;
      INSERT OR IGNORE INTO preferences VALUES (1,0,1,30);
      CREATE TABLE IF NOT EXISTS snapshots (
        platform TEXT, owner TEXT, observed INTEGER, payload TEXT, PRIMARY KEY(platform,owner)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS attempts (
        platform TEXT, owner TEXT, status TEXT, next INTEGER, failures INTEGER, problem TEXT, PRIMARY KEY(platform,owner)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS facts (
        platform TEXT, owner TEXT, metric TEXT, basis TEXT, day TEXT, start TEXT, observed INTEGER, value REAL,
        PRIMARY KEY(platform,owner,metric,basis,day,start)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS audience (
        platform TEXT, owner TEXT, day TEXT, observed INTEGER, value INTEGER, PRIMARY KEY(platform,owner,day)
      ) STRICT;
    `);
    if (!this.db.prepare('PRAGMA table_info(attempts)').all().some((column) => column.name === 'problem')) {
      this.db.exec('ALTER TABLE attempts ADD COLUMN problem TEXT');
    }
    this.prune();
    if (live) this.timer = setInterval(() => { void this.refresh('scheduled').catch(() => {}); }, 60_000).unref();
  }

  private settings(): Settings {
    const row = this.db.prepare('SELECT enabled,automatic,minutes FROM preferences WHERE id=1').get()!;
    return { enabled: row.enabled === 1, automatic: row.automatic === 1, minutes: Number(row.minutes) };
  }

  configure(config: Settings) {
    if (!intervals.some((value) => value === config.minutes)) throw new Error('Choose a supported analytics refresh interval.');
    if (!this.live && config.enabled) throw new Error('Live analytics are unavailable in this session.');
    this.db.prepare('UPDATE preferences SET enabled=?,automatic=?,minutes=? WHERE id=1')
      .run(Number(config.enabled), Number(config.automatic), config.minutes);
    if (!config.enabled) {
      this.generation++;
      this.db.exec('BEGIN; DELETE FROM snapshots; DELETE FROM audience; DELETE FROM facts; DELETE FROM attempts; COMMIT;');
    }
    return this.view();
  }

  private list() {
    const locked: LivePlatform[] = [];
    const accounts = livePlatforms.flatMap((platform) => {
      try {
        const state = this.adapters[platform].state();
        if (state.secure) return state.channels.map((account) => ({ ...account, platform }));
      } catch { /* Keep unrelated providers and the local dashboard available. */ }
      locked.push(platform);
      return [];
    });
    return { locked, accounts };
  }

  reconnected(platform: LivePlatform, id: string) {
    this.db.prepare('DELETE FROM attempts WHERE platform=? AND owner=?').run(platform, id);
  }

  authorizationLost(platform: LivePlatform, id: string) {
    this.remove(platform, id);
    if (this.settings().enabled) this.recordFailure(platform, id, { status: 'reauthorize', next: 0, failures: 0 });
  }

  private attempt(platform: LivePlatform, id: string) {
    return this.db.prepare('SELECT status,next,failures,problem FROM attempts WHERE platform=? AND owner=?').get(platform, id) as Attempt | undefined;
  }

  private recordFailure(platform: LivePlatform, id: string, attempt: Attempt) {
    this.db.prepare(`INSERT INTO attempts VALUES (?,?,?,?,?,?)
      ON CONFLICT(platform,owner) DO UPDATE SET status=excluded.status,next=excluded.next,failures=excluded.failures,problem=excluded.problem`)
      .run(platform, id, attempt.status, attempt.next, attempt.failures, attempt.problem ?? null);
  }

  remove(platform: LivePlatform, id: string) {
    this.db.prepare('DELETE FROM snapshots WHERE platform=? AND owner=?').run(platform, id);
    this.db.prepare('DELETE FROM audience WHERE platform=? AND owner=?').run(platform, id);
    this.db.prepare('DELETE FROM facts WHERE platform=? AND owner=?').run(platform, id);
    this.reconnected(platform, id);
  }

  private prune() {
    const now = this.now();
    if (now - this.lastPrune < 60_000) return;
    this.lastPrune = now;
    const cutoff = now - analyticsRetentionDays * millisecondsPerDay;
    this.db.prepare('DELETE FROM snapshots WHERE observed<=?').run(cutoff);
    this.db.prepare('DELETE FROM audience WHERE observed<=?').run(cutoff);
    this.db.prepare('DELETE FROM facts WHERE observed<=?').run(cutoff);
    const { accounts, locked } = this.list();
    const retained = this.db.prepare('SELECT platform, owner FROM snapshots UNION SELECT platform,owner FROM audience UNION SELECT platform,owner FROM facts UNION SELECT platform,owner FROM attempts').all();
    for (const { platform, owner } of retained) {
      if (typeof platform === 'string' && typeof owner === 'string' && livePlatforms.includes(platform as LivePlatform) &&
          !locked.includes(platform as LivePlatform) && !accounts.some((entry) => entry.platform === platform && entry.id === owner)) {
        this.remove(platform as LivePlatform, owner);
      }
    }
  }

  view(): UnifiedView {
    this.prune();
    const { locked, accounts } = this.list();
    const view = this.settings();
    return { ...view, locked, busy: !!this.running, accounts: accounts.map((entry) => {
      const { platform, id } = entry;
      const attempt = this.attempt(platform, id);
      const expired = entry.expires !== undefined && entry.expires <= this.now();
      const status = expired ? 'reauthorize' : this.active === platform + ':' + id ? 'refreshing' : attempt?.status ?? 'connected';
      const cutoff = this.now() - analyticsRetentionDays * millisecondsPerDay;
      const saved = view.enabled && status !== 'reauthorize' ?
        this.db.prepare('SELECT payload FROM snapshots WHERE platform=? AND owner=? AND observed>?').get(platform, id, cutoff) : undefined;
      const audience = view.enabled && status !== 'reauthorize' ?
        this.db.prepare('SELECT observed,value FROM audience WHERE platform=? AND owner=? AND observed>? ORDER BY day').all(platform, id, cutoff) : [];
      const snapshot = saved ? JSON.parse(String(saved.payload)) as AnalyticsSnapshot : undefined;
      if (snapshot) {
        if (snapshot.rankingObserved !== undefined && snapshot.rankingObserved <= cutoff) snapshot.posts = [];
        snapshot.rows = this.db.prepare(`SELECT metric,basis,day,NULLIF(start,'') AS "from",value,observed
          FROM facts WHERE platform=? AND owner=? AND observed>? ORDER BY day DESC,metric LIMIT 1200`)
          .all(platform, id, cutoff).reverse() as AnalyticsSnapshot['rows'];
      }
      return { ...entry, status, retryAt: attempt && attempt.next > this.now() ? attempt.next : undefined,
        snapshot, problem: attempt?.problem ?? undefined,
        audience: audience as UnifiedAccount['audience'] };
    }) };
  }

  hasYouTubeThumbnail(id: string) {
    if (this.closed || !this.settings().enabled || !/^[\w-]{11}$/.test(id)) return false;
    const threshold = this.now() - analyticsRetentionDays * millisecondsPerDay;
    return this.list().accounts.some((account) => {
      if (account.platform !== 'YouTube' || this.attempt('YouTube', account.id)?.status === 'reauthorize' ||
          (account.expires !== undefined && account.expires <= this.now())) return false;
      const row = this.db.prepare('SELECT observed,payload FROM snapshots WHERE platform=? AND owner=? AND observed>?').get('YouTube', account.id, threshold);
      if (typeof row?.payload !== 'string') return false;
      const snapshot = JSON.parse(row.payload) as AnalyticsSnapshot;
      return (snapshot.rankingObserved ?? snapshot.observed) > threshold && snapshot.posts.some((post) => post.id === id && post.thumbnail);
    });
  }

  private save(platform: LivePlatform, id: string, payload: OwnerSnapshot) {
    const observed = this.now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO snapshots VALUES (?,?,?,?) ON CONFLICT(platform,owner) DO UPDATE SET observed=excluded.observed,payload=excluded.payload')
        .run(platform, id, observed, JSON.stringify({ ...payload, rows: [], observed }));
      this.db.prepare(`INSERT INTO audience VALUES (?,?,?,?,?) ON CONFLICT(platform,owner,day)
        DO UPDATE SET observed=excluded.observed,value=excluded.value`).run(platform, id, utcDay(observed), observed, payload.audience);
      const insert = this.db.prepare(`INSERT INTO facts VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(platform,owner,metric,basis,day,start)
        DO UPDATE SET observed=excluded.observed,value=excluded.value`);
      for (const row of payload.rows) insert.run(platform, id, row.metric, row.basis, row.day, row.from ?? '', observed, row.value);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  async refresh(reason: 'scheduled' | 'open' | 'manual', platform?: LivePlatform) {
    if (this.closed) return;
    this.prune();
    const settings = this.settings();
    if (!this.live || !settings.enabled || (reason !== 'manual' && !settings.automatic)) return;
    if (this.running) {
      await this.running;
      if (reason === 'manual') await this.refresh(reason, platform);
      return;
    }
    const wait = reason === 'manual' ? cacheFloor : settings.minutes * 60_000;
    this.running = this.collect(wait, this.generation, platform);
    try { await this.running; }
    finally { this.running = undefined; }
  }

  private async collect(wait: number, generation: number, platform?: LivePlatform) {
    for (const entry of this.list().accounts) {
      if (this.closed || this.generation !== generation || !this.settings().enabled) break;
      if (platform && entry.platform !== platform) continue;
      const { id, platform: provider } = entry;
      if (entry.expires !== undefined && entry.expires <= this.now()) { this.remove(provider, id); continue; }
      const key = provider + ':' + id;
      const previous = this.attempt(provider, id);
      if (previous && (previous.status === 'reauthorize' || previous.next > this.now())) continue;
      const saved = this.db.prepare('SELECT observed,payload FROM snapshots WHERE platform=? AND owner=?').get(provider, id);
      if (typeof saved?.observed === 'number' && this.now() - saved.observed < wait) continue;
      this.active = key;
      try {
        const prior = typeof saved?.payload === 'string' ? JSON.parse(saved.payload) as AnalyticsSnapshot : undefined;
        const snapshot = await this.adapters[provider].load(id, prior);
        if (snapshot.rankingAvailable === true) snapshot.rankingObserved = this.now();
        if (snapshot.rankingAvailable === false && prior && prior.posts.length) {
          const rankedAt = prior.rankingObserved ?? prior.observed;
          if (rankedAt > this.now() - analyticsRetentionDays * millisecondsPerDay) {
            Object.assign(snapshot, { posts: prior.posts, from: prior.from, to: prior.to, rankingObserved: rankedAt });
          }
        }
        if (!this.closed && this.generation === generation && this.settings().enabled &&
          this.list().accounts.some((account) => account.id === id && account.platform === provider)) {
          this.save(provider, id, snapshot);
          this.reconnected(provider, id);
        }
      } catch (error) {
        if (this.closed || this.generation !== generation || !this.settings().enabled) break;
        const failure = error instanceof AnalyticsReadError ? error : undefined;
        const failures = (previous?.failures ?? 0) + 1;
        const status = failure?.kind === 'authorization' ? 'reauthorize' : failure?.kind === 'throttled' ? 'throttled' : 'unavailable';
        if (status === 'reauthorize') this.authorizationLost(provider, id);
        else this.recordFailure(provider, id, { status, failures, problem: failure?.message, next: Math.max(failure?.retryAt ?? 0,
          this.now() + Math.min(120, 5 * 2 ** Math.min(failures - 1, 5)) * 60_000) });
      } finally { this.active = undefined; }
    }
  }

  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.db.close();
  }
}
