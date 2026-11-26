import { open } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { boundedJson, driveApi, GoogleFailure, googleError, googleFetch } from './oauth.ts';
import type { DriveAccount } from '../../operations-contracts.ts';

export interface RemoteFile {
  id: string; name: string; sha256Checksum?: string; size?: string; version?: string; trashed?: boolean;
  appProperties?: Record<string, string>;
}
const fields = 'id,name,size,sha256Checksum,version,trashed,appProperties';
const uploadEndpoint = 'https://www.googleapis.com/upload/drive/v3/files';
const chunkSize = 4 * 1024 ** 2;
export const driveId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,160}$/.test(id);

export function quotaCheck(quota: DriveAccount, bytes: number) {
  if (quota.limit !== undefined && (quota.used === undefined || bytes > quota.limit - quota.used)) {
    throw new Error(quota.used === undefined ? 'Drive did not report storage usage. Refresh quota before uploading.' : 'The file exceeds the available Google Drive storage.');
  }
}

export function checkRemote(file: RemoteFile, hash: string, bytes: number) {
  if (file.trashed || file.sha256Checksum !== hash || Number(file.size) !== bytes) {
    throw new Error('Drive content differs from the local copy. Both files were preserved.');
  }
}

function sessionUrl(input: string | null) {
  let url: URL;
  try { url = new URL(input ?? ''); } catch { throw new Error('Google did not provide an upload session.'); }
  if (url.origin !== 'https://www.googleapis.com' || url.pathname !== '/upload/drive/v3/files' ||
      url.username || url.password || url.hash || !url.searchParams.has('upload_id')) throw new Error('Google provided an unexpected upload location.');
  return url.href;
}

export function nextOffset(range: string | null, total: number) {
  if (range === null) return 0;
  const match = /^bytes=0-(\d+)$/.exec(range);
  const offset = match ? Number(match[1]) + 1 : NaN;
  if (!Number.isSafeInteger(offset) || offset > total) throw new Error('Google returned an invalid upload offset.');
  return offset;
}

export class DriveClient {
  private sessions = new Map<string, string>();
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  clearSessions() { this.sessions.clear(); }

  private request(url: string, token: string, signal: AbortSignal, options?: RequestInit) {
    return googleFetch(this.fetcher, url, signal, { ...options, headers: { Authorization: 'Bearer ' + token, ...options?.headers } });
  }

  private async json(url: string, token: string, signal: AbortSignal, options?: RequestInit) {
    const response = await this.request(url, token, signal, options);
    if (!response.ok) throw await googleError(response);
    return await boundedJson(response);
  }

  async get(id: string, token: string, signal: AbortSignal) {
    if (!driveId(id)) throw new Error('Invalid Drive file ID.');
    try { return await this.json(driveApi + 'files/' + id + '?fields=' + fields, token, signal) as unknown as RemoteFile; }
    catch (error) { if (error instanceof GoogleFailure && error.status === 404) return null; throw error; }
  }

  async list(token: string, signal: AbortSignal, filter?: { logical: string; hash: string }) {
    if (filter && (!/^[a-f0-9]{64}$/.test(filter.logical) || !/^[a-f0-9]{64}$/.test(filter.hash))) throw new Error('Invalid synchronization key.');
    const clause = filter ? `appProperties has { key='y4Logical' and value='${filter.logical}' } and appProperties has { key='y4Hash' and value='${filter.hash}' }` :
      "appProperties has { key='y4Kind' and value='backup' }";
    const params = new URLSearchParams({ q: 'trashed=false and ' + clause, fields: `nextPageToken,incompleteSearch,files(${fields})`, pageSize: '100', spaces: 'drive',
      orderBy: 'createdTime desc' });
    const entries: RemoteFile[] = [];
    for (let page = 0; page < 5; page++) {
      const result = await this.json(driveApi + 'files?' + params, token, signal);
      if (Array.isArray(result.files)) entries.push(...(result.files as RemoteFile[]).filter(({ id }) => driveId(id)));
      if (result.incompleteSearch === true) throw new Error('Drive returned an incomplete search. Retry before synchronizing.');
      if (typeof result.nextPageToken !== 'string') return entries;
      if (filter && entries.length) return entries;
      params.set('pageToken', result.nextPageToken);
    }
    if (filter) throw new Error('Drive could not complete the duplicate check.');
    return entries;
  }

  async allocate(token: string, signal: AbortSignal) {
    const result = await this.json(driveApi + 'files/generateIds?count=1&space=drive', token, signal);
    const id = Array.isArray(result.ids) ? result.ids[0] : undefined;
    if (!driveId(id)) throw new Error('Google did not allocate a valid Drive file ID.');
    return id;
  }

  async upload(item: { id: string; logical: string; name: string; path: string; hash: string; bytes: number; kind: string },
    token: string, signal: AbortSignal, progress: (completed: number, total: number) => void): Promise<RemoteFile> {
    const mime = item.name.endsWith('.mp4') ? 'video/mp4' : item.name.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream';
    let session = this.sessions.get(item.id);
    let offset = 0;
    if (session) {
      const response = await this.request(session, token, signal, {
        method: 'PUT', redirect: 'manual', headers: { 'Content-Range': `bytes */${item.bytes}`, 'Content-Length': '0' },
      });
      if (response.status === 308) offset = nextOffset(response.headers.get('range'), item.bytes);
      else if (response.ok) {
        this.sessions.delete(item.id);
        return await boundedJson(response) as unknown as RemoteFile;
      } else if (response.status === 404 || response.status === 410) {
        this.sessions.delete(item.id);
        await response.body?.cancel().catch(() => {});
        session = undefined;
      } else throw await googleError(response);
    }
    if (!session) {
      const response = await this.request(uploadEndpoint + '?uploadType=resumable&fields=' + fields, token, signal, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Length': String(item.bytes),
          'X-Upload-Content-Type': mime },
        body: JSON.stringify({ id: item.id, name: item.name, mimeType: mime, appProperties: {
          y4Logical: item.logical, y4Hash: item.hash, y4Kind: item.kind,
        } }),
      });
      if (!response.ok) throw await googleError(response);
      session = sessionUrl(response.headers.get('location'));
      await response.body?.cancel().catch(() => {});
      if (this.sessions.size >= 16) this.sessions.delete(this.sessions.keys().next().value!);
      this.sessions.set(item.id, session);
    }
    progress(offset, item.bytes);
    const handle = await open(item.path, 'r');
    try {
      while (offset < item.bytes) {
        signal.throwIfAborted();
        const size = Math.min(chunkSize, item.bytes - offset);
        const data = new Uint8Array(size);
        if ((await handle.read(data, 0, size, offset)).bytesRead !== size) throw new Error('The local upload source changed.');
        const response = await this.request(session, token, signal, {
          method: 'PUT', redirect: 'manual', headers: { 'Content-Type': mime, 'Content-Length': String(size),
            'Content-Range': `bytes ${offset}-${offset + size - 1}/${item.bytes}` }, body: data,
        });
        if (response.status === 308) {
          const next = nextOffset(response.headers.get('range'), item.bytes);
          await response.body?.cancel().catch(() => {});
          if (next <= offset || next > offset + size) throw new Error('Drive did not acknowledge the upload chunk. Retry to resume.');
          offset = next;
          progress(offset, item.bytes);
        } else if (response.ok) {
          this.sessions.delete(item.id);
          progress(item.bytes, item.bytes);
          return await boundedJson(response) as unknown as RemoteFile;
        } else {
          if ([404, 410].includes(response.status)) this.sessions.delete(item.id);
          throw await googleError(response);
        }
      }
      throw new Error('Google has not confirmed the completed file. Retry to check its status.');
    } finally { await handle.close(); }
  }

  async download(file: RemoteFile, output: string, token: string, signal: AbortSignal, progress: (completed: number, total: number) => void) {
    if (!driveId(file.id) || !/^[a-f0-9]{64}$/.test(file.sha256Checksum ?? '')) throw new Error('Drive did not provide a verifiable file checksum.');
    const hash = createHash('sha256');
    const limit = Number(file.size);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Drive returned an invalid file size.');
    let received = 0;
    const requestRange = (start: number, end: number) => this.request(driveApi + 'files/' + file.id + '?alt=media', token, signal,
      { headers: { Range: `bytes=${start}-${end}` } });
    async function* chunks() {
      while (received < limit) {
        signal.throwIfAborted();
        const end = Math.min(limit, received + chunkSize) - 1;
        const response = await requestRange(received, end);
        if (!response.ok) throw await googleError(response);
        if (!response.body) throw new Error('Drive returned an empty download.');
        const expected = `bytes ${received}-${end}/${limit}`;
        if (!(response.status === 206 && response.headers.get('content-range') === expected) &&
            !(response.status === 200 && received === 0 && end + 1 === limit)) {
          await response.body.cancel().catch(() => {});
          throw new Error('Drive returned an unexpected download range.');
        }
        for await (const data of Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)) {
          const chunk = Buffer.from(data);
          received += chunk.length;
          if (received > end + 1) throw new Error('Drive returned more bytes than expected.');
          hash.update(chunk);
          progress(received, limit);
          yield chunk;
        }
        if (received !== end + 1) throw new Error('Drive download was interrupted. Retry from the backup list.');
      }
    }
    await pipeline(chunks(), createWriteStream(output, { flags: 'wx', mode: 0o600 }), { signal });
    if (hash.digest('hex') !== file.sha256Checksum || received !== limit) throw new Error('The downloaded file failed Drive integrity verification.');
  }
}
