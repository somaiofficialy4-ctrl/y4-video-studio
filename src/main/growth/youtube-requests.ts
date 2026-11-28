import { setTimeout as delay } from 'node:timers/promises';
import { boundedJson, GoogleNetworkFailure } from '../operations/oauth.ts';
import { AnalyticsReadError } from './live-error.ts';

export const reportStages = ['daily analytics', 'top videos', 'video details'] as const;
export type YouTubeStage = 'token renewal' | 'authorization exchange' | 'channel data' | typeof reportStages[number];

const quotaCodes = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded']);
const safeReasons = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ENETUNREACH', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE']);
const transientStatus = new Set([408, 500, 502, 503, 504]);
const description = (stage: YouTubeStage) => 'YouTube ' + stage;

class YouTubeTransportError extends Error {}
export class YouTubeAccessError extends AnalyticsReadError {
  constructor(stage: YouTubeStage) { super(description(stage) + ' returned HTTP 401. Check account authorization.', 'authorization'); }
}

export function secondsDeadline(value: unknown, maximum: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum ? Date.now() + value * 1000 : undefined;
}

function transportCode(error: unknown, timeout: boolean) {
  if (timeout) return 'timed out';
  const cause = error instanceof Error ? error.cause : undefined;
  const info = [cause, error].find((value) => value && typeof value === 'object' && 'code' in value) as { code?: unknown } | undefined;
  return typeof info?.code === 'string' && safeReasons.has(info.code) ? info.code : 'transport failure';
}

type RetryWait = (milliseconds: number, value: undefined, options: { signal: AbortSignal }) => Promise<void>;

export class YouTubeRequests {
  private tokenNetworkRetryAt = 0;
  private readonly cooldowns = new Map<YouTubeStage, number>();
  constructor(private readonly fetcher: typeof fetch, private readonly wait: RetryWait = delay) {}

  retryAt(...stages: YouTubeStage[]) { return Math.max(0, ...stages.map((stage) => Math.max(this.cooldowns.get(stage) ?? 0, stage === 'token renewal' ? this.tokenNetworkRetryAt : 0))); }

  pause(stage: YouTubeStage, until: number) {
    if (Number.isFinite(until) && until > this.retryAt(stage)) this.cooldowns.set(stage, until);
  }

  async json(stage: YouTubeStage, url: string, signal: AbortSignal, init: RequestInit) {
    if (stage === 'token renewal' && Date.now() < this.tokenNetworkRetryAt) {
      throw new AnalyticsReadError('YouTube could not reach Google to renew access. Check the connection and wait before refreshing. Cached results remain available.',
        'unavailable', this.tokenNetworkRetryAt);
    }
    const cooldown = this.retryAt(stage);
    if (Date.now() < cooldown) throw new AnalyticsReadError(description(stage) + ' is temporarily paused by quota or rate limits.', 'throttled', cooldown);
    const attempts = stage === 'authorization exchange' ? 1 : 3;
    for (let attempt = 0; attempt < attempts; attempt++) {
      signal.throwIfAborted();
      try { return await this.request(stage, url, signal, init); }
      catch (error) {
        if (!(error instanceof YouTubeTransportError)) throw error;
        if (attempt + 1 === attempts) {
          if (stage === 'token renewal') {
            this.tokenNetworkRetryAt = Date.now() + 60_000;
            throw new AnalyticsReadError(error.message + ' Check the network and retry after the cooldown. Cached results remain available.',
              'unavailable', this.tokenNetworkRetryAt);
          }
          throw new AnalyticsReadError(error.message + ' Cached results remain available.', 'unavailable');
        }
        await this.wait(400 * 2 ** attempt + Math.floor(Math.random() * 150), undefined, { signal });
      }
    }
    throw new Error('YouTube request attempts exhausted.');
  }

  private async request(stage: YouTubeStage, url: string, signal: AbortSignal, init: RequestInit) {
    const deadline = AbortSignal.timeout(stage === 'token renewal' ? 20_000 : stage === 'authorization exchange' ? 12_000 : 15_000);
    const requestSignal = AbortSignal.any([signal, deadline]);
    let response: Response;
    try {
      response = await this.fetcher(url, { ...init, redirect: 'manual', signal: requestSignal });
    } catch (error) {
      signal.throwIfAborted();
      throw new YouTubeTransportError(description(stage) + ' failed (' + transportCode(error, deadline.aborted) + ').');
    }
    const header = response.headers.get('retry-after') ?? '';
    const now = Date.now();
    const retryTime = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
    if (transientStatus.has(response.status) && !Number.isFinite(retryTime)) {
      await response.body?.cancel().catch(() => {});
      throw new YouTubeTransportError(description(stage) + ' returned HTTP ' + response.status + '.');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new AnalyticsReadError(description(stage) + ' returned an unexpected redirect. Check the network or captive portal.', 'unavailable');
    }
    let result: Record<string, unknown> = {};
    try {
      const parsed = await boundedJson(response, 512 * 1024, !response.ok);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) result = parsed;
    } catch (error) {
      signal.throwIfAborted();
      if (response.ok && (error instanceof GoogleNetworkFailure || deadline.aborted)) {
        throw new YouTubeTransportError(description(stage) + ' response was interrupted or timed out.');
      }
      if (response.ok) throw new AnalyticsReadError(description(stage) + ' returned an unreadable response.', 'unavailable');
    }
    const oauthCode = typeof result.error === 'string' ? result.error : undefined;
    const details = result.error as { errors?: { reason?: string }[] } | undefined;
    const limited = response.status === 429 || !!(Array.isArray(details?.errors) && details.errors.some((item) => quotaCodes.has(item?.reason ?? '')));
    if (limited || (transientStatus.has(response.status) && Number.isFinite(retryTime))) {
      const retryAt = Math.max(now + 60_000, Number.isFinite(retryTime) ? Math.min(retryTime, 8.64e15) : 0);
      this.pause(stage, retryAt);
      throw new AnalyticsReadError(description(stage) + ' returned HTTP ' + response.status + '. Wait for the provider cooldown.', 'throttled', retryAt);
    }
    if (stage === 'token renewal' && oauthCode === 'invalid_grant') {
      throw new AnalyticsReadError('Google declined the saved YouTube refresh grant (invalid_grant). Reconnect this channel.', 'authorization');
    }
    if (oauthCode === 'invalid_client' || oauthCode === 'unauthorized_client') {
      throw new AnalyticsReadError('Google rejected the YouTube Desktop OAuth client. Verify the registered client configuration.', 'unavailable');
    }
    if (response.status === 401 && stage !== 'token renewal' && stage !== 'authorization exchange') throw new YouTubeAccessError(stage);
    if (!response.ok || oauthCode) {
      const hint = response.status === 403 ? ' Check API enablement and channel permissions.' : ' Try again when the service is available.';
      throw new AnalyticsReadError(description(stage) + ' returned HTTP ' + response.status + '.' + hint, 'unavailable');
    }
    return result;
  }
}
