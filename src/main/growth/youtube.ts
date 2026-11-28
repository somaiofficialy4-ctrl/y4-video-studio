import type { AnalyticsIssue, LiveAccount, LivePost } from '../../unified-analytics.ts';
import { AnalyticsReadError } from './live-error.ts';
import { authorizeDesktop, desktopClient, type OAuthConfig } from '../operations/oauth.ts';
import type { CredentialStore } from '../credentials.ts';
import { day } from './ingest.ts';
import { reportStages, secondsDeadline, YouTubeAccessError, YouTubeRequests, type YouTubeStage } from './youtube-requests.ts';

const scopes = 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly';
const metrics = ['views', 'estimatedMinutesWatched', 'likes', 'comments', 'shares', 'subscribersGained', 'subscribersLost'];
const analytics = 'https://youtubeanalytics.googleapis.com/v2/reports?';
const data = 'https://www.googleapis.com/youtube/v3/';
const bearer = (value: string): RequestInit => ({ headers: { Authorization: 'Bearer ' + value } });
const isToken = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,4096}$/.test(value);
type Channel = { id: string; label: string };
type Grant = Channel & { refresh: string; refreshExpires?: number };
type Saved = { client?: OAuthConfig; grants: Grant[] };
type Access = { token: string; expires: number; grant: string };
type SyncResult = {
  channel: Channel & { subscribers: number | null }; columns: string[]; rows: (string | number | null)[][];
  top: LivePost[]; observed: string; issues: AnalyticsIssue[]; rankingAvailable: boolean;
};

export class YouTubeAnalytics {
  private busy = false;
  private readonly access = new Map<string, Access>();
  private readonly requests: YouTubeRequests;
  private readonly inFlight = new Map<string, Promise<SyncResult>>();
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: CredentialStore, fetcher: typeof fetch = fetch,
    private readonly authorize = authorizeDesktop, wait?: ConstructorParameters<typeof YouTubeRequests>[1]) {
    this.requests = new YouTubeRequests(fetcher, wait);
  }

  private saved(): Saved { return this.store.exists() ? JSON.parse(this.store.read()) as Saved : { grants: [] }; }

  private async exclusive<T>(action: (signal: AbortSignal) => Promise<T>) {
    if (this.busy) throw new Error('Wait for the current YouTube operation.');
    this.busy = true;
    try { return await action(AbortSignal.timeout(240_000)); }
    finally { this.busy = false; }
  }

  state(): { secure: boolean; channels: LiveAccount[]; retryAt: number } {
    const retryAt = this.requests.retryAt('token renewal', 'channel data', ...reportStages);
    if (!this.store.secure()) return { secure: false, channels: [], retryAt };
    return { secure: true, channels: this.saved().grants.map(({ id, label, refreshExpires }) => ({ id, label, expires: refreshExpires })), retryAt };
  }

  private async token(client: OAuthConfig, input: Record<string, string>, signal: AbortSignal, stage: 'token renewal' | 'authorization exchange') {
    const result = await this.requests.json(stage, 'https://oauth2.googleapis.com/token', signal, {
      method: 'POST', body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...input }),
    });
    if (!isToken(result.access_token)) throw new AnalyticsReadError('Google returned an invalid YouTube access token response.', 'unavailable');
    return { access: result.access_token, accessExpires: secondsDeadline(result.expires_in, 86_400) ?? 0,
      refreshExpires: secondsDeadline(result.refresh_token_expires_in, 3650 * 86_400),
      refresh: isToken(result.refresh_token) ? result.refresh_token : undefined };
  }

  private async channel(access: string, signal: AbortSignal) {
    const result = await this.requests.json('channel data',
      data + 'channels?part=snippet,statistics&mine=true&maxResults=2', signal, bearer(access));
    const items = result.items as { id?: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[] | undefined;
    const channel = items?.[0];
    if (!Array.isArray(items) || items.length !== 1 || !channel?.id || !/^UC[\w-]{22}$/.test(channel.id) || typeof channel.snippet?.title !== 'string') {
      throw new Error('Google did not return a single eligible YouTube channel. Check the selected channel in your Google account.');
    }
    const count = channel.statistics?.subscriberCount;
    return { id: channel.id, label: channel.snippet.title.slice(0, 180), subscribers: !channel.statistics?.hiddenSubscriberCount && typeof count === 'string' && /^\d{1,15}$/.test(count) ? Number(count) : null };
  }

  connect(configuration: unknown, browser: (url: string) => Promise<void>) {
    return this.exclusive(async (signal) => {
      if (!this.store.secure()) throw new Error('Unlock an OS-backed credential store first.');
      const selected = desktopClient(configuration);
      const existing = this.saved();
      if (existing.grants.length && (existing.client?.id !== selected.id || existing.client.secret !== selected.secret)) {
        throw new Error('Disconnect existing YouTube channels before changing OAuth clients.');
      }
      const code = await this.authorize(selected, browser, signal, scopes);
      const token = await this.token(selected, { grant_type: 'authorization_code', code: code.code, redirect_uri: code.redirect, code_verifier: code.verifier }, signal, 'authorization exchange');
      const channel = await this.channel(token.access, signal);
      const previous = existing.grants.find(({ id }) => id === channel.id);
      const refresh = token.refresh ?? previous?.refresh;
      if (!refresh) throw new Error('The consent flow did not grant offline access.');
      const grants = [...existing.grants.filter(({ id }) => id !== channel.id), { id: channel.id, label: channel.label, refresh,
        refreshExpires: token.refreshExpires ?? (!token.refresh ? previous?.refreshExpires : undefined) }];
      if (grants.length > 8) throw new Error('Disconnect a channel before adding another.');
      signal.throwIfAborted();
      this.store.replace(JSON.stringify({ client: selected, grants }));
      this.access.set(channel.id, { token: token.access, grant: refresh, expires: token.accessExpires });
      return this.state();
    });
  }

  disconnect(id: unknown) {
    if (this.busy) throw new Error('Wait for the current YouTube operation.');
    const saved = this.saved();
    const grants = saved.grants.filter((entry) => entry.id !== id);
    if (grants.length === saved.grants.length) throw new Error('Choose an authorized YouTube channel.');
    if (!grants.length) this.store.remove();
    else this.store.replace(JSON.stringify({ ...saved, grants }));
    if (typeof id === 'string') this.access.delete(id);
    return this.state();
  }

  private async accessToken(saved: Saved, grant: Grant, signal: AbortSignal, renew = false) {
    const cached = this.access.get(grant.id);
    if (!renew && cached?.grant === grant.refresh && cached.expires > Date.now() + 60_000) return { token: cached.token, reused: true };
    if (grant.refreshExpires !== undefined && grant.refreshExpires <= Date.now()) {
      throw new AnalyticsReadError('The saved YouTube refresh grant expired. Reconnect this channel.', 'authorization');
    }
    const token = await this.token(saved.client!, { grant_type: 'refresh_token', refresh_token: grant.refresh }, signal, 'token renewal');
    if (token.refresh || token.refreshExpires) {
      if (token.refresh) grant.refresh = token.refresh;
      grant.refreshExpires = token.refreshExpires ?? (token.refresh ? undefined : grant.refreshExpires);
      this.store.replace(JSON.stringify(saved));
    }
    this.access.set(grant.id, { token: token.access, grant: grant.refresh, expires: token.accessExpires });
    return { token: token.access, reused: false };
  }

  async sync(id: unknown, start: unknown, end: unknown, includeTop = false, priorIssues: AnalyticsIssue[] = []) {
    const from = day(start);
    const to = day(end);
    if (from > to || Date.parse(to) - Date.parse(from) > 93 * 86_400_000) throw new Error('Choose an ordered YouTube range of up to 94 days.');
    if (typeof id !== 'string' || !/^UC[\w-]{22}$/.test(id)) throw new Error('Choose an authorized YouTube channel.');
    const key = JSON.stringify([id, from, to, includeTop]);
    const inFlight = this.inFlight.get(key);
    if (inFlight) return inFlight;
    if (this.inFlight.size >= 12) throw new Error('Wait for the queued YouTube refreshes to finish.');
    const result = this.tail.then(() => this.exclusive((signal) => this.load(id, from, to, includeTop, priorIssues, signal)));
    this.inFlight.set(key, result);
    this.tail = result.catch(() => {});
    try { return await result; }
    finally { this.inFlight.delete(key); }
  }

  private async load(id: string, from: string, to: string, includeTop: boolean, priorIssues: AnalyticsIssue[], signal: AbortSignal): Promise<SyncResult> {
    const saved = this.saved();
    const grant = saved.grants.find((item) => item.id === id);
    if (!saved.client || !grant) throw new Error('Choose an authorized YouTube channel.');
    for (const stage of reportStages) {
      const retryAt = priorIssues.find((issue) => issue.stage === stage)?.retryAt;
      if (retryAt) this.requests.pause(stage, retryAt);
    }
    let access = await this.accessToken(saved, grant, signal);
    let channel;
    try { channel = await this.channel(access.token, signal); }
    catch (error) {
      if (!(error instanceof YouTubeAccessError)) throw error;
      this.access.delete(id);
      if (!access.reused) throw new AnalyticsReadError('Google refused channel access after token renewal. Check that YouTube Data API is enabled and this grant still has channel access.', 'unavailable');
      access = await this.accessToken(saved, grant, signal, true);
      try { channel = await this.channel(access.token, signal); }
      catch (failure) {
        if (failure instanceof YouTubeAccessError) throw new AnalyticsReadError('Google refused channel access after token renewal. Check the channel permissions.', 'unavailable');
        throw failure;
      }
    }
    if (channel.id !== id) {
      this.access.delete(id);
      throw new AnalyticsReadError('Google returned a different YouTube channel. Choose the intended channel before refreshing.', 'authorization');
    }
    const observed = new Date().toISOString();
    const columns = ['day', ...metrics];
    const issues: AnalyticsIssue[] = [];
    const params = new URLSearchParams({ ids: 'channel==' + id, startDate: from, endDate: to });
    const optional = async <T>(stage: typeof reportStages[number], operation: () => Promise<T>) => {
      try { return await operation(); }
      catch (error) {
        issues.push({ stage, message: error instanceof AnalyticsReadError ? error.message : 'YouTube ' + stage + ' returned unavailable data.',
          retryAt: error instanceof AnalyticsReadError ? error.retryAt : undefined });
        return undefined;
      }
    };
    const responseColumns = (result: Record<string, unknown>) => Array.isArray(result.columnHeaders) ? result.columnHeaders.map((entry) => entry?.name).join(',') : '';
    const readReport = (stage: YouTubeStage, query: Record<string, string>) => {
      const report = new URLSearchParams(params);
      for (const [key, value] of Object.entries(query)) report.set(key, value);
      return this.requests.json(stage, analytics + report, signal, bearer(access.token));
    };
    const rows = await optional('daily analytics', async () => {
      const result = await readReport('daily analytics', { dimensions: 'day', metrics: metrics.join(','), sort: 'day', maxResults: '100' });
      if (responseColumns(result) !== columns.join(',')) throw new Error();
      return Array.isArray(result.rows) ? result.rows.slice(0, 100).flatMap((row: unknown) => {
        if (!Array.isArray(row) || row.length !== columns.length || typeof row[0] !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(row[0]) || row[0] < from || row[0] > to) return [];
        return [[row[0], ...row.slice(1).map((value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)]];
      }) : [];
    });
    const top = includeTop ? await optional('top videos', async () => {
      const result = await readReport('top videos', { dimensions: 'video', metrics: 'views', sort: '-views', maxResults: '10' });
      if (responseColumns(result) !== 'video,views') throw new Error();
      return Array.isArray(result.rows) ? result.rows.slice(0, 10).flatMap((row: unknown): LivePost[] =>
        Array.isArray(row) && typeof row[0] === 'string' && /^[\w-]{11}$/.test(row[0]) &&
        Number.isSafeInteger(row[1]) && row[1] >= 0 ? [{ id: row[0], views: row[1] }] : []) : [];
    }) : undefined;
    // Titles are optional and come directly from YouTube Data API. Keep period views if metadata fails.
    if (top?.length) await optional('video details', async () => {
      const fields = new URLSearchParams({ part: 'snippet', id: top.map((row) => row.id).join(','), fields: 'items(id,snippet(title,thumbnails(default(url))))' });
      const result = await this.requests.json('video details', data + 'videos?' + fields, signal, bearer(access.token));
      if (Array.isArray(result.items)) for (const item of result.items) {
        const match = top.find((row) => row.id === item?.id);
        if (!match) continue;
        if (typeof item.snippet?.title === 'string') match.label = item.snippet.title.slice(0, 180);
        const thumb = item.snippet?.thumbnails?.default?.url;
        if (thumb === 'https://i.ytimg.com/vi/' + match.id + '/default.jpg') match.thumbnail = true;
      }
    });
    return { channel, columns, rows: rows ?? [], top: top ?? [], observed, issues, rankingAvailable: top !== undefined };
  }
}
