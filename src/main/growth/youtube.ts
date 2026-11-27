import type { LiveAccount } from '../../unified-analytics.ts';
import { AnalyticsReadError } from './live-error.ts';
import { authorizeDesktop, boundedJson, desktopClient, googleError, googleFetch, type OAuthConfig } from '../operations/oauth.ts';
import type { CredentialStore } from '../credentials.ts';
import { day } from './ingest.ts';

const scopes = 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly';
type Channel = { id: string; label: string };
type Grant = Channel & { refresh: string; refreshExpires?: number };

export class YouTubeAnalytics {
  private busy = false;
  private retryAt = 0;
  constructor(private readonly store: CredentialStore, private readonly fetcher: typeof fetch = fetch,
    private readonly authorize = authorizeDesktop) {}

  private saved(): { client?: OAuthConfig; grants: Grant[] } {
    return this.store.exists() ? JSON.parse(this.store.read()) : { grants: [] };
  }

  private async exclusive<T>(action: (signal: AbortSignal) => Promise<T>) {
    if (this.busy) throw new Error('Wait for the current YouTube operation.');
    this.busy = true;
    try { return await action(AbortSignal.timeout(240_000)); }
    finally { this.busy = false; }
  }

  state(): { secure: boolean; channels: LiveAccount[]; retryAt: number } {
    if (!this.store.secure()) return { secure: false, channels: [], retryAt: this.retryAt };
    return { secure: true, channels: this.saved().grants.map(({ id, label, refreshExpires }) => ({ id, label, expires: refreshExpires })), retryAt: this.retryAt };
  }

  private async json(url: string, signal: AbortSignal, init: RequestInit) {
    if (Date.now() < this.retryAt) throw new AnalyticsReadError('YouTube requests are temporarily paused after throttling.', 'throttled', this.retryAt);
    const response = await googleFetch(this.fetcher, url, signal, init);
    if (!response.ok) {
      const error = await googleError(response);
      if (error.transient || response.status === 403 || response.status === 429) this.retryAt = Date.now() + Math.max(60_000, error.retryAfter);
      if (response.status === 400 && url === 'https://oauth2.googleapis.com/token') throw new AnalyticsReadError('YouTube authorization was rejected. Check the desktop client or reconnect.', 'authorization');
      if (response.status === 401) throw new AnalyticsReadError('YouTube authorization expired or was revoked. Reconnect the channel.', 'authorization');
      throw new AnalyticsReadError(`YouTube returned HTTP ${response.status}. Check account eligibility, API access and quota.`,
        error.transient || this.retryAt > Date.now() ? 'throttled' : 'unavailable', this.retryAt || undefined);
    }
    return boundedJson(response);
  }

  private async token(client: OAuthConfig, input: Record<string, string>, signal: AbortSignal) {
    const result = await this.json('https://oauth2.googleapis.com/token', signal, {
      method: 'POST', body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...input }),
    });
    if (typeof result.access_token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(result.access_token)) throw new Error('YouTube returned an invalid token response.');
    const expiry = result.refresh_token_expires_in;
    const refreshExpires = typeof expiry === 'number' && Number.isSafeInteger(expiry) && expiry > 0 && expiry <= 3650 * 86_400
      ? Date.now() + expiry * 1000 : undefined;
    return { access: result.access_token, refreshExpires, refresh: typeof result.refresh_token === 'string' && /^[\x21-\x7e]{1,4096}$/.test(result.refresh_token) ? result.refresh_token : undefined };
  }

  private async channel(access: string, signal: AbortSignal) {
    const result = await this.json('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true&maxResults=2', signal,
      { headers: { Authorization: 'Bearer ' + access } });
    const items = result.items as { id?: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[] | undefined;
    const channel = items?.[0];
    if (!Array.isArray(items) || items.length !== 1 || !channel?.id || !/^UC[\w-]{22}$/.test(channel.id) || typeof channel.snippet?.title !== 'string') {
      throw new Error('Authorize exactly one eligible YouTube channel.');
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
      const token = await this.token(selected, { grant_type: 'authorization_code', code: code.code, redirect_uri: code.redirect, code_verifier: code.verifier }, signal);
      const channel = await this.channel(token.access, signal);
      const refresh = token.refresh ?? existing.grants.find(({ id }) => id === channel.id)?.refresh;
      if (!refresh) throw new Error('The consent flow did not grant offline access.');
      const grants = [...existing.grants.filter(({ id }) => id !== channel.id), { id: channel.id, label: channel.label, refresh, refreshExpires: token.refreshExpires }];
      if (grants.length > 8) throw new Error('Disconnect a channel before adding another.');
      signal.throwIfAborted();
      this.store.replace(JSON.stringify({ client: selected, grants }));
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
    return this.state();
  }

  sync(id: unknown, start: unknown, end: unknown, includeTop = false) {
    return this.exclusive(async (signal) => {
      const from = day(start);
      const to = day(end);
      if (from > to || Date.parse(to) - Date.parse(from) > 93 * 86_400_000) throw new Error('Choose an ordered YouTube range of up to 94 days.');
      const saved = this.saved();
      const grant = saved.grants.find((item) => item.id === id);
      if (!saved.client || !grant) throw new Error('Choose an authorized YouTube channel.');
      const token = await this.token(saved.client, { grant_type: 'refresh_token', refresh_token: grant.refresh }, signal);
      if (token.refresh || token.refreshExpires) {
        if (token.refresh) grant.refresh = token.refresh;
        grant.refreshExpires = token.refreshExpires ?? (token.refresh ? undefined : grant.refreshExpires);
        this.store.replace(JSON.stringify(saved));
      }
      const channel = await this.channel(token.access, signal);
      if (channel.id !== grant.id) throw new Error('Google returned a different YouTube channel.');
      const metrics = ['views', 'estimatedMinutesWatched', 'likes', 'comments', 'shares', 'subscribersGained', 'subscribersLost'];
      const params = new URLSearchParams({ ids: 'channel==' + grant.id, startDate: from, endDate: to, dimensions: 'day', metrics: metrics.join(','), sort: 'day', maxResults: '100' });
      const result = await this.json('https://youtubeanalytics.googleapis.com/v2/reports?' + params, signal, { headers: { Authorization: 'Bearer ' + token.access } });
      const columns = Array.isArray(result.columnHeaders) ? result.columnHeaders.map((entry) => entry?.name) : [];
      if (columns.join(',') !== ['day', ...metrics].join(',')) throw new Error('YouTube returned an unexpected analytics definition.');
      const rows = Array.isArray(result.rows) ? result.rows.filter((row: unknown) => Array.isArray(row) && row.length === columns.length &&
        typeof row[0] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row[0]) && row[0] >= from && row[0] <= to &&
        row.slice(1).every((value) => typeof value === 'number' && Number.isFinite(value))) : [];
      const top: { id: string; views: number }[] = [];
      if (includeTop) {
        try {
          const topParams = new URLSearchParams(params);
          for (const [key, value] of Object.entries({ dimensions: 'video', metrics: 'views', sort: '-views', maxResults: '10' })) {
            topParams.set(key, value);
          }
          const ranked = await this.json('https://youtubeanalytics.googleapis.com/v2/reports?' + topParams, signal,
            { headers: { Authorization: 'Bearer ' + token.access } });
          const headers = Array.isArray(ranked.columnHeaders) ? ranked.columnHeaders.map((entry) => entry?.name).join(',') : '';
          if (headers === 'video,views' && Array.isArray(ranked.rows)) for (const row of ranked.rows.slice(0, 10)) {
            if (Array.isArray(row) && typeof row[0] === 'string' && /^[\w-]{11}$/.test(row[0]) &&
                Number.isSafeInteger(row[1]) && row[1] >= 0) top.push({ id: row[0], views: row[1] });
          }
        } catch (error) {
          if (error instanceof AnalyticsReadError && error.kind === 'authorization') throw error;
        }
      }
      return { channel, columns: columns as string[], rows: rows.slice(0, 100) as (string | number)[][], top, observed: new Date().toISOString() };
    });
  }
}
