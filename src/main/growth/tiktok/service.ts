import { randomUUID } from 'node:crypto';
import type { CredentialStore } from '../../credentials.ts';
import { boundedJson } from '../../operations/oauth.ts';
import { tiktokScopes, type TikTokReport, type TikTokScope, type TikTokState } from '../../../tiktok-contracts.ts';
import { authorizeTikTok, TikTokBrokerClient, type BrokerConfiguration } from './client.ts';
import { diagnosticText, providerDiagnostic } from './diagnostics.ts';
import { object, tokenShape } from './wire.ts';

type Tokens = { access: string; refresh: string; openId: string; expires: number; refreshExpires: number; scopes: TikTokScope[] };
type Grant = Tokens & BrokerConfiguration & { id: string; label: string };
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const readable = (value: unknown, length: number) => typeof value === 'string' ? value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim().slice(0, length) : '';

function tokens(raw: Record<string, unknown>, now: number): Tokens {
  const { access_token, refresh_token, open_id, expires_in, refresh_expires_in, scope, token_type } = raw;
  const ttl = count(expires_in);
  const refreshTtl = count(refresh_expires_in);
  if (!tokenShape(access_token) || !tokenShape(refresh_token) || typeof open_id !== 'string' || !/^[\w-]{1,128}$/.test(open_id) ||
      !ttl || ttl > 365 * 86_400 || !refreshTtl || refreshTtl > 730 * 86_400 || token_type !== 'Bearer' || typeof scope !== 'string') {
    throw new Error('TikTok returned an invalid authorization response.');
  }
  const granted = new Set(scope.split(',').map((part) => part.trim()));
  const scopes = tiktokScopes.filter((item) => granted.has(item));
  if (!scopes.includes('user.info.basic')) {
    throw new Error('TikTok token response is missing user.info.basic. Granted requested scopes: ' + (scopes.join(', ') || 'none') + '.');
  }
  return { access: access_token, refresh: refresh_token, openId: open_id, expires: now + ttl * 1000, refreshExpires: now + refreshTtl * 1000, scopes };
}

class ExpiredAccess extends Error {}
class MissingScope extends Error {}
const reportUnavailable = 'unavailable' as const;

export class TikTokAnalytics {
  private busy = false;
  private retryAt = 0;
  constructor(private readonly store: CredentialStore, private readonly broker = new TikTokBrokerClient(),
    private readonly fetcher: typeof fetch = fetch, private readonly authorize = authorizeTikTok, private readonly now = Date.now) {}

  private grants(): Grant[] {
    return this.store.exists() ? JSON.parse(this.store.read()) as Grant[] : [];
  }

  private save(grants: Grant[]) {
    if (grants.length) this.store.replace(JSON.stringify(grants));
    else this.store.remove();
  }

  async state(checkBroker = true): Promise<TikTokState> {
    const secure = this.store.secure();
    const config = checkBroker && secure ? await this.broker.configuration().catch(() => undefined) : undefined;
    return { secure, broker: config?.environment, channels: secure ? this.grants().map(({ id, label, environment, scopes }) =>
      ({ id, label, environment, missingScopes: tiktokScopes.filter((scope) => !scopes.includes(scope)) })) : [] };
  }

  private async exclusive<T>(action: () => Promise<T>) {
    if (!this.store.secure()) throw new Error('Unlock Secret Service or KWallet before connecting TikTok.');
    if (this.busy) throw new Error('Wait for the current TikTok operation.');
    this.busy = true;
    try { return await action(); }
    finally { this.busy = false; }
  }

  private async read(path: string, access: string, body?: object) {
    if (this.now() < this.retryAt) throw new Error('TikTok reads are paused after throttling. Try later.');
    let response: Response;
    try {
      response = await this.fetcher('https://open.tiktokapis.com/v2/' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { Authorization: 'Bearer ' + access, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error('TikTok could not be reached. Try again when online.'); }
    const raw = await boundedJson(response).catch(() => null);
    const failure = providerDiagnostic(response.status, raw);
    const code = object(raw?.error).code ?? raw?.code ?? failure.code;
    const diagnostic = diagnosticText(body ? 'video list' : 'profile read', failure);
    if (response.status === 429 || code === 'rate_limit_exceeded') {
      const header = response.headers.get('retry-after') ?? '';
      const wait = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - this.now();
      this.retryAt = this.now() + Math.min(300_000, Math.max(60_000, wait || 0));
      throw new Error('TikTok rate-limited the request. Try later.' + diagnostic);
    }
    if (code === 'scope_not_authorized' || code === 'scope_permission_missed') throw new MissingScope('TikTok did not grant this scope. Check the approved scopes and reconnect.' + diagnostic);
    if (response.status === 401 || code === 'access_token_invalid') throw new ExpiredAccess('TikTok authorization has expired. Connect again.' + diagnostic);
    if (!raw || !response.ok || (code && code !== 'ok')) throw new Error('TikTok did not return this data. Check the account, permissions and service availability.' + diagnostic);
    return object(raw.data);
  }

  private async profile(access: string, expected: string, stats: boolean) {
    const path = 'user/info/?fields=open_id,display_name';
    let data: Record<string, unknown> | undefined;
    if (stats) {
      try { data = await this.read(path + ',follower_count,following_count,likes_count,video_count', access); }
      catch (error) {
        if (!(error instanceof MissingScope)) throw error;
        stats = false;
      }
    }
    const user = object((data ?? await this.read(path, access)).user);
    const label = readable(user.display_name, 180);
    if (user.open_id !== expected || !label) throw new Error('TikTok returned a different or invalid account.');
    return { label, followers: stats ? count(user.follower_count) : null, following: stats ? count(user.following_count) : null,
      likes: stats ? count(user.likes_count) : null, videos: stats ? count(user.video_count) : null };
  }

  connect(openBrowser: (url: string) => Promise<void>) {
    return this.exclusive(async () => {
      const config = await this.broker.configuration();
      const authorization = await this.authorize(config.key, openBrowser);
      const issued = tokens(await this.broker.send('/exchange', { ...config, ...authorization }), this.now());
      const profile = await this.profile(issued.access, issued.openId, issued.scopes.includes('user.info.stats'));
      const grants = this.grants();
      const existing = grants.find((entry) => entry.key === config.key && entry.environment === config.environment && entry.openId === issued.openId);
      if (!existing && grants.length >= 12) throw new Error('Disconnect a TikTok account before adding another.');
      const replacement = { ...issued, ...config, label: profile.label, id: existing?.id ?? randomUUID() };
      this.save([...grants.filter((entry) => entry.id !== existing?.id), replacement]);
      return this.state();
    });
  }

  private async renew(grant: Grant, grants: Grant[]) {
    if (grant.refreshExpires <= this.now()) throw new Error('The TikTok refresh grant expired. Connect again.');
    const updated = tokens(await this.broker.send('/refresh', { key: grant.key, environment: grant.environment, refresh: grant.refresh }), this.now());
    if (updated.openId !== grant.openId) throw new Error('TikTok refreshed a different account. Connect again.');
    Object.assign(grant, updated);
    this.save(grants);
  }

  sync(id: unknown) {
    return this.exclusive(async (): Promise<TikTokReport> => {
      const grants = this.grants();
      const grant = grants.find((entry) => entry.id === id);
      if (!grant) throw new Error('Choose a connected TikTok account.');
      if (this.now() < this.retryAt) throw new Error('TikTok reads are paused after throttling. Try later.');
      let renewed = false;
      if (grant.expires - 60_000 <= this.now()) { await this.renew(grant, grants); renewed = true; }
      const load = async (): Promise<TikTokReport> => {
        const profile = await this.profile(grant.access, grant.openId, grant.scopes.includes('user.info.stats'));
        const result: TikTokReport = { environment: grant.environment, profile, observed: new Date(this.now()).toISOString(),
          videos: [], videoStatus: 'scopeRequired', hasMore: false };
        if (!grant.scopes.includes('video.list')) return result;
        try {
          const data = await this.read('video/list/?fields=id,title,create_time,view_count,like_count,comment_count,share_count', grant.access, { max_count: 20 });
          if (!Array.isArray(data.videos)) return { ...result, videoStatus: reportUnavailable };
          const seen = new Set<string>();
          for (const item of data.videos.slice(0, 20)) {
            const video = object(item);
            if (typeof video.id !== 'string' || !/^\d{1,32}$/.test(video.id) || seen.has(video.id)) continue;
            seen.add(video.id);
            const date = count(video.create_time);
            result.videos.push({ id: video.id, title: readable(video.title, 180),
              published: date && date <= 253402300799 ? new Date(date * 1000).toISOString() : undefined,
              views: count(video.view_count), likes: count(video.like_count), comments: count(video.comment_count), shares: count(video.share_count) });
          }
          result.videoStatus = 'available';
          result.hasMore = data.has_more === true;
        } catch (error) {
          if (!(error instanceof MissingScope)) throw error;
        }
        return result;
      };
      try { return await load(); }
      catch (error) {
        if (!(error instanceof ExpiredAccess) || renewed) throw error;
        await this.renew(grant, grants);
        return await load();
      }
    });
  }

  disconnect(id: unknown, revoke: boolean) {
    return this.exclusive(async () => {
      const grants = this.grants();
      const grant = grants.find((entry) => entry.id === id);
      if (!grant) throw new Error('Choose a connected TikTok account.');
      if (revoke) {
        if (grant.expires <= this.now()) await this.renew(grant, grants);
        const result = await this.broker.send('/revoke', { key: grant.key, environment: grant.environment, access: grant.access });
        if (result.revoked !== true) throw new Error('TikTok did not confirm revocation. The local grant is still available.');
      }
      this.save(grants.filter((entry) => entry.id !== id));
      return this.state();
    });
  }
}
