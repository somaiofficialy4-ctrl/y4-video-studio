import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { CredentialStore } from '../credentials.ts';
import type { DriveAccount } from '../../operations-contracts.ts';

const scope = 'https://www.googleapis.com/auth/drive.file';
const tokenUrl = 'https://oauth2.googleapis.com/token';
export const driveApi = 'https://www.googleapis.com/drive/v3/';
export type OAuthConfig = { id: string; secret: string };
type SavedAccount = { summary: DriveAccount; refresh: string };
type Saved = { config?: OAuthConfig; accounts: SavedAccount[]; active?: string };
type Fetch = typeof fetch;

export function desktopClient(raw: unknown): OAuthConfig {
  const value = (raw as { installed?: Record<string, unknown> } | null)?.installed;
  if (!value || typeof value.client_id !== 'string' || !/^[\w.-]{1,160}\.apps\.googleusercontent\.com$/.test(value.client_id) ||
      typeof value.client_secret !== 'string' || !/^[\w-]{1,256}$/.test(value.client_secret)) {
    throw new Error('Select the JSON downloaded for a Google OAuth Desktop app client.');
  }
  return { id: value.client_id, secret: value.client_secret };
}

function sameState(value: string | null, expected: string) {
  return !!value && /^[a-f0-9]{64}$/.test(value) && value.length === expected.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}

export async function authorizeDesktop(config: OAuthConfig, openBrowser: (url: string) => Promise<void>, signal: AbortSignal, requestedScope = scope) {
  signal.throwIfAborted();
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('hex');
  const controller = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
  let complete!: (code: string) => void;
  let fail!: (error: Error) => void;
  const pending = new Promise<string>((resolve, reject) => { complete = resolve; fail = reject; });
  void pending.catch(() => {});
  const abort = () => fail(new Error('Google sign-in was cancelled or timed out.'));
  controller.addEventListener('abort', abort, { once: true });
  let origin = '';
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 10_000 }, (request, response) => {
    let url: URL;
    try { url = new URL(request.url ?? '', origin); } catch { response.writeHead(400).end(); return; }
    if (request.method !== 'GET' || request.headers.host !== new URL(origin).host || url.origin !== origin ||
        url.pathname !== '/oauth2callback' || !sameState(url.searchParams.get('state'), state)) {
      response.writeHead(400).end('Invalid OAuth callback.');
      return;
    }
    const code = url.searchParams.get('code');
    if (url.searchParams.has('error') || !code || !/^[\x21-\x7e]{1,2048}$/.test(code)) {
      response.writeHead(400).end('The Drive authorization was declined. Return to Y4 Video Studio.');
      fail(new Error('Google Drive access was declined or could not be granted.'));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Return to Y4 Video Studio.');
    complete(code);
  });
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Could not start the local Google OAuth callback.');
    origin = 'http://127.0.0.1:' + address.port;
    const redirect = origin + '/oauth2callback';
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: config.id, redirect_uri: redirect, response_type: 'code', scope: requestedScope,
      access_type: 'offline', prompt: 'consent select_account', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
    controller.throwIfAborted();
    await openBrowser(url.toString());
    return { code: await pending, redirect, verifier };
  } finally {
    controller.removeEventListener('abort', abort);
    server.close();
    server.closeAllConnections();
  }
}

export async function boundedJson(response: Response, size = 512 * 1024, allowEmpty = false): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  if (!reader) {
    if (allowEmpty) return {};
    throw new Error('Google returned an empty response.');
  }
  const pieces: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new GoogleNetworkFailure('The Google response was interrupted or timed out.');
      });
      if (done) break;
      total += value.length;
      if (total > size) throw new Error('Google returned an oversized response.');
      pieces.push(Buffer.from(value));
    }
    if (!total && allowEmpty) return {};
    return JSON.parse(Buffer.concat(pieces).toString()) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('Google returned an unreadable response. Try again later.');
    throw error;
  } finally { await reader.cancel().catch(() => {}); }
}

export class GoogleFailure extends Error {
  constructor(readonly status: number, message: string, readonly transient = [408, 429, 500, 502, 503, 504].includes(status),
    readonly retryAfter = 0) { super(message); }
}

export class GoogleNetworkFailure extends Error {}

export async function retryGoogleRead<T>(read: () => Promise<T>, signal: AbortSignal,
  wait = (ms: number) => delay(ms, undefined, { signal }), backoff = 1000) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await read(); }
    catch (error) {
      signal.throwIfAborted();
      const transient = error instanceof GoogleNetworkFailure || error instanceof GoogleFailure && error.transient;
      if (!transient || attempt >= 4) throw error;
      const retryAfter = error instanceof GoogleFailure ? error.retryAfter : 0;
      await wait(Math.max(retryAfter, backoff * 2 ** attempt * (1 + Math.random() / 4)));
    }
  }
}

export async function googleFetch(fetcher: Fetch, url: string, signal: AbortSignal, options?: RequestInit) {
  signal.throwIfAborted();
  try {
    return await fetcher(url, { ...options, redirect: options?.redirect === 'manual' ? 'manual' : 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) });
  } catch {
    signal.throwIfAborted();
    throw new GoogleNetworkFailure('Google could not be reached or timed out. Your local work is available offline.');
  }
}

export async function googleError(response: Response) {
  const payload = await boundedJson(response).catch(() => ({}));
  const error = (payload as { error?: { errors?: { reason?: string }[] } }).error;
  const reasons = Array.isArray(error?.errors) ? error.errors.map((entry) => entry?.reason) : [];
  if (response.status === 401) return new GoogleFailure(401, 'Google Drive authorization expired or was revoked. Reconnect the account.');
  const retryHeader = response.headers.get('retry-after') ?? '';
  const retryAfter = Math.min(120_000, Math.max(0, /^\d+$/.test(retryHeader)
    ? Number(retryHeader) * 1000 : Date.parse(retryHeader) - Date.now() || 0));
  if (response.status === 429 || reasons.some((reason) => reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded')) {
    return new GoogleFailure(response.status, 'Google Drive rate-limited the request. Wait before retrying.', true, retryAfter);
  }
  if (reasons.includes('insufficientPermissions') || reasons.includes('appNotAuthorizedToFile')) {
    return new GoogleFailure(response.status, 'The active Google Drive account or app lacks permission to access this file.');
  }
  if (reasons.includes('storageQuotaExceeded')) return new GoogleFailure(response.status, 'Google Drive reported that the account is out of storage.');
  return new GoogleFailure(response.status, `Google Drive returned HTTP ${response.status}. Check access or retry later.`, undefined, retryAfter);
}

export class DriveAuth {
  private bearer?: { account: string; value: string; expires: number };
  constructor(private readonly store: CredentialStore, private readonly fetcher: Fetch = fetch,
    private readonly exchange = authorizeDesktop) {}

  private read(): Saved {
    return this.store.exists() ? JSON.parse(this.store.read()) as Saved : { accounts: [] };
  }

  private write(saved: Saved) { this.store.replace(JSON.stringify(saved)); }

  state() {
    const empty = { configured: false, secure: this.store.secure(), accounts: [] as DriveAccount[], active: undefined as string | undefined };
    if (!empty.secure) return empty;
    try {
      const saved = this.read();
      return { ...empty, configured: !!saved.config, accounts: saved.accounts.map(({ summary }) => summary), active: saved.active };
    } catch { return empty; }
  }

  configure(input: unknown) {
    const config = desktopClient(input);
    const saved = this.read();
    if (saved.accounts.length) throw new Error('Disconnect existing accounts before replacing the OAuth desktop client.');
    this.write({ config, accounts: [] });
  }

  select(id: string) {
    const saved = this.read();
    if (!saved.accounts.some(({ summary }) => summary.id === id)) throw new Error('Select a connected account.');
    this.write({ ...saved, active: id });
    this.bearer = undefined;
  }

  private async token(config: OAuthConfig, params: Record<string, string>, signal: AbortSignal) {
    const response = await googleFetch(this.fetcher, tokenUrl, signal, { method: 'POST',
      body: new URLSearchParams({ client_id: config.id, client_secret: config.secret, ...params }) });
    if ([408, 429, 500, 502, 503, 504].includes(response.status)) throw await googleError(response);
    const value = await boundedJson(response);
    if (!response.ok) {
      if (value.error === 'invalid_grant') throw new Error('Google rejected the authorization grant. Reconnect the account.');
      throw new Error(`Google OAuth returned HTTP ${response.status}. Check the desktop client and consent setup.`);
    }
    if (typeof value.access_token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(value.access_token) ||
        typeof value.expires_in !== 'number' || value.expires_in < 1 || value.expires_in > 86400) throw new Error('Google returned an invalid access token response.');
    const refresh = typeof value.refresh_token === 'string' && value.refresh_token.length <= 4096 ? value.refresh_token : undefined;
    return { value: value.access_token, expires: Date.now() + value.expires_in * 1000, refresh };
  }

  private async about(token: string, signal: AbortSignal): Promise<DriveAccount> {
    const response = await googleFetch(this.fetcher, driveApi + 'about?fields=user(permissionId,emailAddress,displayName),storageQuota(limit,usage)', signal, {
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!response.ok) throw await googleError(response);
    const { user, storageQuota } = await boundedJson(response) as {
      user?: { permissionId?: string; emailAddress?: string; displayName?: string }; storageQuota?: { limit?: string; usage?: string };
    };
    if (!user?.permissionId || !/^[\w-]{1,128}$/.test(user.permissionId)) throw new Error('Google did not provide a stable account identity.');
    const bytes = (input?: string) => typeof input === 'string' && /^\d+$/.test(input) && Number.isSafeInteger(Number(input)) ? Number(input) : undefined;
    return { id: user.permissionId, label: String(user.emailAddress || user.displayName || 'Google Drive account').slice(0, 180),
      used: bytes(storageQuota?.usage), limit: bytes(storageQuota?.limit), observed: Date.now() };
  }

  async connect(openBrowser: (url: string) => Promise<void>, signal: AbortSignal) {
    if (!this.store.secure()) throw new Error('Unlock a supported OS keyring before connecting Google Drive.');
    const saved = this.read();
    if (!saved.config) throw new Error('Import a Google OAuth desktop client first.');
    const grant = await this.exchange(saved.config, openBrowser, signal);
    const token = await this.token(saved.config, { grant_type: 'authorization_code', code: grant.code,
      code_verifier: grant.verifier, redirect_uri: grant.redirect }, signal);
    const summary = await this.about(token.value, signal);
    const existing = saved.accounts.find((item) => item.summary.id === summary.id);
    const refresh = token.refresh ?? existing?.refresh;
    if (!refresh) throw new Error('Google did not grant offline access. Reconnect and grant Drive permission.');
    if (!existing && saved.accounts.length >= 8) throw new Error('Disconnect an account before adding another.');
    signal.throwIfAborted();
    this.write({ ...saved, active: summary.id, accounts: [...saved.accounts.filter((item) => item.summary.id !== summary.id), { summary, refresh }] });
    this.bearer = { account: summary.id, ...token };
  }

  async access(signal: AbortSignal, rejected?: string) {
    const saved = this.read();
    const account = saved.accounts.find(({ summary }) => summary.id === saved.active);
    if (!saved.config || !account) throw new Error('Connect a Google Drive account first.');
    const id = account.summary.id;
    if (this.bearer?.account !== id || this.bearer.value === rejected || this.bearer.expires < Date.now() + 60_000) {
      const token = await this.token(saved.config, { grant_type: 'refresh_token', refresh_token: account.refresh }, signal);
      if (token.refresh) {
        account.refresh = token.refresh;
        this.write(saved);
      }
      this.bearer = { account: id, ...token };
    }
    return { id, token: this.bearer.value };
  }

  async quota(signal: AbortSignal) {
    let access = await this.access(signal);
    let summary: DriveAccount;
    try { summary = await this.about(access.token, signal); }
    catch (error) {
      if (!(error instanceof GoogleFailure) || error.status !== 401) throw error;
      access = await this.access(signal, access.token);
      summary = await this.about(access.token, signal);
    }
    if (summary.id !== access.id) throw new Error('Drive returned a different account. Reconnect before uploading.');
    const saved = this.read();
    this.write({ ...saved, accounts: saved.accounts.map((row) => row.summary.id === access.id ? { ...row, summary } : row) });
    return summary;
  }

  async disconnect(revoke: boolean, signal: AbortSignal) {
    const saved = this.read();
    const account = saved.accounts.find(({ summary }) => summary.id === saved.active);
    if (!account) return;
    if (revoke) {
      const response = await googleFetch(this.fetcher, 'https://oauth2.googleapis.com/revoke', signal, {
        method: 'POST', body: new URLSearchParams({ token: account.refresh }),
      });
      if (!response.ok) throw new Error('Google did not confirm revocation. Retry online or choose local disconnect.');
      await response.body?.cancel().catch(() => {});
    }
    const accounts = saved.accounts.filter((entry) => entry !== account);
    this.write({ ...saved, accounts, active: accounts[0]?.summary.id });
    this.bearer = undefined;
  }
}
