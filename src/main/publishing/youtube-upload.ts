import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { visibilities, type Visibility } from '../../publishing-queue.ts';
import type { CredentialStore } from '../credentials.ts';
import { authorizeDesktop, boundedJson, desktopClient, type OAuthConfig } from '../operations/oauth.ts';

const api = 'https://www.googleapis.com';
const uploadScope = 'https://www.googleapis.com/auth/youtube.upload';
const readScope = 'https://www.googleapis.com/auth/youtube.readonly';
const chunkSize = 2 * 1024 * 1024;
const channelId = /^UC[A-Za-z0-9_-]{22}$/;
const videoId = /^[A-Za-z0-9_-]{11}$/;
type Channel = { id: string; label: string };
type Grant = Channel & { refresh: string; client: OAuthConfig };
type Saved = { grant?: Grant; sessions: Record<string, string> };
const tokenValue = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,4096}$/.test(value);
const temporary = (status: number) => status === 408 || status === 429 || status >= 500;

export class UploadFailure extends Error {
  constructor(message: string, readonly authorization = false) { super(message); }
}

export function uploadSession(value: string | null): string {
  try {
    const url = new URL(value ?? '');
    if (url.origin === api && url.pathname === '/upload/youtube/v3/videos' &&
        !url.username && !url.password && !url.hash && url.searchParams.has('upload_id')) return url.href;
  } catch { /* Fixed error text. */ }
  throw new UploadFailure('YouTube did not return a supported resumable upload session.');
}

export function acknowledgedBytes(response: Response, total: number) {
  const range = response.headers.get('range');
  if (!range) return 0;
  const end = /^bytes=0-(\d+)$/.exec(range);
  const offset = end ? Number(end[1]) + 1 : -1;
  if (!Number.isSafeInteger(offset) || offset < 1 || offset >= total) {
    throw new UploadFailure('YouTube returned an invalid upload offset. Check the video in YouTube Studio.');
  }
  return offset;
}

export class YouTubeUpload {
  constructor(private readonly store: CredentialStore, private readonly fetcher = fetch, private readonly authorize = authorizeDesktop,
    private readonly wait = (ms: number, signal: AbortSignal) => delay(ms, undefined, { signal })) {}

  private saved(): Saved { return this.store.exists() ? JSON.parse(this.store.read()) as Saved : { sessions: {} }; }
  private save(value: Saved) { this.store.replace(JSON.stringify(value)); }

  state() {
    if (!this.store.secure()) return { secure: false };
    const { grant } = this.saved();
    return { secure: true, channel: grant && { id: grant.id, label: grant.label } };
  }

  forget() {
    const saved = this.saved();
    if (Object.keys(saved.sessions).length) this.save({ sessions: saved.sessions });
    else this.store.remove();
  }

  private async request(url: string, signal: AbortSignal, init: RequestInit) {
    try { return await this.fetcher(url, { ...init, redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) }); }
    catch {
      signal.throwIfAborted();
      return null;
    }
  }

  private async token(client: OAuthConfig, fields: Record<string, string>, signal: AbortSignal) {
    const response = await this.request('https://oauth2.googleapis.com/token', signal, {
      method: 'POST', body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...fields }),
    });
    if (!response) throw new UploadFailure('Google sign-in could not be reached. Retry when connected.');
    if (!response.ok) {
      const data = await boundedJson(response).catch(() => ({} as Record<string, unknown>));
      throw new UploadFailure(data.error === 'invalid_grant' ? 'The YouTube publishing grant expired or was revoked.' :
        'Google could not authorize a publishing upload.', data.error === 'invalid_grant' || response.status === 401);
    }
    const data = await boundedJson(response);
    if (!tokenValue(data.access_token)) throw new UploadFailure('Google returned an invalid access response.');
    return { access: data.access_token, refresh: tokenValue(data.refresh_token) ? data.refresh_token : undefined, scope: data.scope };
  }

  private async identify(access: string, signal: AbortSignal): Promise<Channel> {
    const response = await this.request(api + '/youtube/v3/channels?part=id,snippet&mine=true', signal, {
      headers: { Authorization: 'Bearer ' + access },
    });
    if (!response?.ok) throw new UploadFailure('Could not verify the authorized YouTube channel.', response?.status === 401 || response?.status === 403);
    const { items } = await boundedJson(response);
    const item = Array.isArray(items) && items.length === 1 ? items[0] : undefined;
    if (typeof item?.id !== 'string' || !channelId.test(item.id) || typeof item.snippet?.title !== 'string') {
      throw new UploadFailure('Sign in to a YouTube account with exactly one selected channel.', true);
    }
    return { id: item.id, label: item.snippet.title.slice(0, 120) };
  }

  async connect(config: unknown, browser: (url: string) => Promise<void>) {
    if (!this.store.secure()) throw new UploadFailure('Unlock a secure desktop keyring before authorizing uploads.', true);
    const client = desktopClient(config);
    const signal = AbortSignal.timeout(240_000);
    const { code, redirect, verifier } = await this.authorize(client, browser, signal, uploadScope + ' ' + readScope);
    const token = await this.token(client, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, signal);
    const scopes = typeof token.scope === 'string' ? token.scope.split(' ') : [];
    if (!scopes.includes(uploadScope) || !scopes.includes(readScope) || !token.refresh) {
      throw new UploadFailure('Approve both channel verification and upload access in the Google consent screen.', true);
    }
    const channel = await this.identify(token.access, signal);
    this.save({ ...this.saved(), grant: { ...channel, client, refresh: token.refresh } });
    return this.state();
  }

  private async access(channel: string, signal: AbortSignal) {
    const saved = this.saved();
    const grant = saved.grant;
    if (!grant || channel !== grant.id) throw new UploadFailure('Authorize the exact YouTube channel approved for this upload.', true);
    const token = await this.token(grant.client, { grant_type: 'refresh_token', refresh_token: grant.refresh }, signal);
    if (token.refresh && token.refresh !== grant.refresh) this.save({ ...saved, grant: { ...grant, refresh: token.refresh } });
    if ((await this.identify(token.access, signal)).id !== grant.id) throw new UploadFailure('The current Google grant selects a different YouTube channel.', true);
    return token.access;
  }

  private async retryWait(response: Response | null, attempt: number, signal: AbortSignal) {
    await response?.body?.cancel().catch(() => {});
    const retryAfter = response?.headers.get('retry-after');
    const requested = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
    if (requested > 60_000) throw new UploadFailure('YouTube requested a longer cooldown. Wait before resuming the same upload.');
    await this.wait(Math.max(500 * 2 ** attempt, Number.isFinite(requested) ? requested : 0), signal);
  }

  async upload(input: { job: string; channel: string; file: string; thumbnail: string; title: string; description: string;
    keywords: string[]; visibility: Visibility; madeForKids: boolean; synthetic: boolean; progress: (bytes: number, size: number) => void; signal: AbortSignal }) {
    const { signal } = input;
    const access = await this.access(input.channel, signal);
    const auth = { Authorization: 'Bearer ' + access };
    const file = await open(input.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      const size = info.size;
      if (!info.isFile() || size < 1 || size > 256 * 1024 ** 3) throw new UploadFailure('The approved video file is unavailable or too large.');
      let session = this.saved().sessions[input.job];
      const existing = Boolean(session);
      if (!session) {
        const response = await this.request(api + '/upload/youtube/v3/videos?part=snippet,status&uploadType=resumable&notifySubscribers=false', signal, {
          method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
          body: JSON.stringify({ snippet: { title: input.title, description: input.description, ...(input.keywords.length ? { tags: input.keywords } : {}), categoryId: '28' },
            status: { privacyStatus: input.visibility, selfDeclaredMadeForKids: input.madeForKids, containsSyntheticMedia: input.synthetic } }),
        });
        if (!response?.ok) throw new UploadFailure(response?.status === 401 || response?.status === 403 ?
          'YouTube rejected the upload permission or project quota. Check YouTube Studio and Google Cloud.' :
          'YouTube could not start an upload session.', response?.status === 401);
        session = uploadSession(response.headers.get('location'));
        await response.body?.cancel().catch(() => {});
        const saved = this.saved();
        this.save({ ...saved, sessions: { ...saved.sessions, [input.job]: session } });
      }
      const url = uploadSession(session);
      let offset = 0;
      let failures = 0;
      let probe = existing;
      let id = '';
      let visibility: Visibility | undefined;
      while (!id) {
        signal.throwIfAborted();
        const length = probe ? 0 : Math.min(chunkSize, size - offset);
        const body = Buffer.alloc(length);
        if (length && (await file.read(body, 0, length, offset)).bytesRead !== length) {
          throw new UploadFailure('The approved video changed during the upload.');
        }
        const response = await this.request(url, signal, {
          method: 'PUT', headers: { ...auth, 'Content-Type': 'video/mp4', 'Content-Length': String(length),
            'Content-Range': probe ? 'bytes */' + size : 'bytes ' + offset + '-' + (offset + length - 1) + '/' + size },
          body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
        });
        if (!response || temporary(response.status)) {
          if (failures >= 3) throw new UploadFailure('YouTube upload was interrupted. Resume the same upload when connected.');
          await this.retryWait(response, failures++, signal);
          probe = true;
          continue;
        }
        if (response.status === 308) {
          const next = acknowledgedBytes(response, size);
          await response.body?.cancel().catch(() => {});
          if (!probe && next <= offset) {
            if (failures >= 3) throw new UploadFailure('YouTube stopped acknowledging upload progress. Resume later.');
            await this.retryWait(null, failures++, signal);
            probe = true;
            continue;
          }
          if (next > offset) failures = 0;
          offset = next;
          input.progress(offset, size);
          probe = false;
          continue;
        }
        if (!response.ok) throw new UploadFailure(response.status === 404 || response.status === 410 ?
          'The upload session expired. Check YouTube Studio before creating another publication.' :
          'YouTube could not confirm this upload session. Check YouTube Studio before retrying.', response.status === 401);
        const result = await boundedJson(response);
        if (typeof result.id !== 'string' || !videoId.test(result.id)) {
          throw new UploadFailure('YouTube did not confirm a video ID. Check YouTube Studio before creating another publication.');
        }
        id = result.id;
        const status = result.status as { privacyStatus?: unknown } | undefined;
        visibility = visibilities.find((item) => item === status?.privacyStatus);
      }
      input.progress(size, size);
      return { id, visibility, thumbnail: async () => {
        try {
          const image = await open(input.thumbnail, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
          let cover: Buffer;
          try {
            const metadata = await image.stat();
            if (!metadata.isFile() || metadata.size < 1 || metadata.size > 2 * 1024 * 1024) return false;
            cover = Buffer.alloc(metadata.size);
            if ((await image.read(cover, 0, cover.length, 0)).bytesRead !== cover.length) return false;
          } finally { await image.close(); }
          const response = await this.request(api + '/upload/youtube/v3/thumbnails/set?videoId=' + id + '&uploadType=media', signal,
            { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: new Uint8Array(cover) });
          await response?.body?.cancel().catch(() => {});
          return !!response?.ok;
        } catch { return false; }
      } };
    } finally { await file.close(); }
  }

  clearSession(job: string) {
    const saved = this.saved();
    delete saved.sessions[job];
    this.save(saved);
  }
}
