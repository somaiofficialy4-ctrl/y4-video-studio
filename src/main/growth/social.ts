import type { SocialPlatform } from '../../growth-contracts.ts';
import type { CredentialStore } from '../credentials.ts';
import { boundedJson, googleFetch } from '../operations/oauth.ts';

export type OwnerPlatform = Exclude<SocialPlatform, 'YouTube'>;
type Identity = { id: string; label: string; followers: number | null };
type Connection = { platform: OwnerPlatform; id: string; label: string; token: string };
type Observation = { scope: string; metric: string; value: number | null; periodEnd?: string };
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const graph = 'https://graph.facebook.com/v26.0/';

export function ownerPlatform(input: unknown): OwnerPlatform {
  if (input !== 'Facebook' && input !== 'Instagram' && input !== 'TikTok') throw new Error('Choose TikTok, Facebook, or Instagram.');
  return input;
}

export class OwnerSocial {
  private busy = false;
  private readonly retryAt = new Map<OwnerPlatform, number>();
  constructor(private readonly store: CredentialStore, private readonly fetcher: typeof fetch = fetch) {}

  private rows(): Connection[] { return this.store.exists() ? JSON.parse(this.store.read()) as Connection[] : []; }

  state(platform: OwnerPlatform) {
    const secure = this.store.secure();
    return { secure, channels: secure ? this.rows().filter((row) => row.platform === platform).map(({ id, label }) => ({ id, label })) : [] };
  }

  private async exclusive<T>(action: () => Promise<T>) {
    if (!this.store.secure()) throw new Error('Unlock an OS-backed credential store first.');
    if (this.busy) throw new Error('Wait for the current social connector operation.');
    this.busy = true;
    try { return await action(); }
    finally { this.busy = false; }
  }

  private async request(platform: OwnerPlatform, path: string, token: string, body?: object) {
    if (Date.now() < (this.retryAt.get(platform) ?? 0)) throw new Error(platform + ' reads are paused after throttling. Try later.');
    const origin = platform === 'TikTok' ? 'https://open.tiktokapis.com/v2/' : graph;
    const response = await googleFetch(this.fetcher, origin + path, AbortSignal.timeout(30_000), {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = response.ok ? await boundedJson(response) : object(await boundedJson(response).catch(() => null));
    const error = object(payload.error);
    const code = error.code;
    if (response.status === 429 || code === 'rate_limit_exceeded' || code === 4 || code === 17 || code === 32 || code === 613) {
      const retry = response.headers.get('retry-after') ?? '';
      const interval = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      this.retryAt.set(platform, Date.now() + Math.max(60_000, Math.min(interval || 0, 300_000)));
      throw new Error(platform + ' rate-limited the request. Try later.');
    }
    if (response.status === 401 || code === 190 || code === 'access_token_invalid') throw new Error(platform + ' authorization expired or was revoked. Reconnect with a current approved grant.');
    if (!response.ok || (code && code !== 'ok')) throw new Error(platform + ' did not grant this read. Check app permissions, account eligibility, and API availability.');
    return payload;
  }

  private async identity(platform: OwnerPlatform, token: string): Promise<Identity> {
    const payload = platform === 'TikTok' ? object(object((await this.request(platform,
      'user/info/?fields=open_id,display_name,follower_count', token)).data).user) :
      await this.request(platform, 'me?fields=' + (platform === 'Facebook' ? 'id,name,followers_count' :
        'id,instagram_business_account%7Bid,username,followers_count%7D'), token);
    const row = platform === 'Instagram' ? object(payload.instagram_business_account) : payload;
    const id = platform === 'TikTok' ? row.open_id : row.id;
    const label = platform === 'TikTok' ? row.display_name : platform === 'Facebook' ? row.name : row.username;
    if (typeof id !== 'string' || !(platform === 'TikTok' ? /^[\w-]{1,128}$/ : /^\d{1,32}$/).test(id) ||
        typeof label !== 'string' || !label.trim()) throw new Error('No eligible identity was returned. Check the token type and granted permissions.');
    return { id, label: label.slice(0, 180), followers: count(platform === 'TikTok' ? row.follower_count : row.followers_count) };
  }

  connect(platform: OwnerPlatform, token: string) {
    return this.exclusive(async () => {
      if (!/^[\x21-\x7e]{1,4096}$/.test(token)) throw new Error('Enter an approved provider access token.');
      const identity = await this.identity(platform, token);
      const rows = this.rows().filter((row) => row.platform !== platform || row.id !== identity.id);
      if (rows.length >= 24) throw new Error('Disconnect an account before connecting another.');
      this.store.replace(JSON.stringify([...rows, { platform, id: identity.id, label: identity.label, token }]));
      return this.state(platform);
    });
  }

  disconnect(platform: OwnerPlatform, id: unknown) {
    return this.exclusive(async () => {
      const saved = this.rows();
      const rows = saved.filter((row) => row.platform !== platform || row.id !== id);
      if (rows.length === saved.length) throw new Error('Choose a connected account.');
      if (rows.length) this.store.replace(JSON.stringify(rows));
      else this.store.remove();
      return this.state(platform);
    });
  }

  sync(platform: OwnerPlatform, id: unknown) {
    return this.exclusive(async () => {
      const grant = this.rows().find((row) => row.platform === platform && row.id === id);
      if (!grant) throw new Error('Choose a connected account.');
      const channel = await this.identity(platform, grant.token);
      if (channel.id !== grant.id) throw new Error('The provider returned a different account.');
      const observations: Observation[] = [];
      if (platform === 'TikTok') {
        const result = await this.request(platform, 'video/list/?fields=id,title,view_count,like_count,comment_count,share_count', grant.token, { max_count: 20 });
        const videos = object(result.data).videos;
        if (Array.isArray(videos)) for (const value of videos.slice(0, 20)) {
          const row = object(value);
          if (typeof row.id !== 'string' || !/^\d{1,32}$/.test(row.id)) continue;
          for (const metric of ['view_count', 'like_count', 'comment_count', 'share_count']) {
            observations.push({ scope: row.id, metric, value: count(row[metric]) });
          }
        }
      } else {
        const metric = platform === 'Facebook' ? 'page_total_actions' : 'reach';
        const result = await this.request(platform, grant.id + '/insights?period=day&metric=' + metric, grant.token);
        if (Array.isArray(result.data)) for (const value of result.data.slice(0, 10)) {
          const row = object(value);
          if (row.name !== metric || !Array.isArray(row.values)) continue;
          for (const sample of row.values.slice(0, 100)) {
            const observation = object(sample);
            if (typeof observation.end_time === 'string' && Number.isFinite(Date.parse(observation.end_time))) {
              observations.push({ scope: 'Account', metric, value: count(observation.value), periodEnd: observation.end_time.slice(0, 35) });
            }
          }
        }
      }
      return { channel, observations, observed: new Date().toISOString() };
    });
  }
}
