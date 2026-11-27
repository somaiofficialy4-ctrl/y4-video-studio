import { open } from 'node:fs/promises';
import { downloadMedia, downloadTiming } from './download.ts';
import { boundedJson, driveApi, GoogleFailure, googleError, googleFetch } from './oauth.ts';
import type { DriveAccount } from '../../operations-contracts.ts';

export interface RemoteFile {
  id: string; name: string; sha256Checksum?: string; size?: string; version?: string; trashed?: boolean;
  appProperties?: Record<string, string>; capabilities?: { canDownload?: boolean };
}
const fields = 'id,name,size,sha256Checksum,version,trashed,appProperties,capabilities(canDownload)';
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
  constructor(private readonly fetcher: typeof fetch = fetch, private readonly timing = downloadTiming) {}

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

  async download(file: RemoteFile, output: string, token: string, signal: AbortSignal,
    progress: Parameters<typeof downloadMedia>[5], refresh?: Parameters<typeof downloadMedia>[6]) {
    if (!driveId(file.id) || !/^[a-f0-9]{64}$/.test(file.sha256Checksum ?? '')) throw new Error('Drive did not provide a verifiable file checksum.');
    const bytes = Number(file.size);
    if (!Number.isSafeInteger(bytes) || bytes < 1) throw new Error('Drive returned an invalid file size.');
    if (file.capabilities?.canDownload === false) throw new Error('This account does not have permission to download the Drive backup.');
    await downloadMedia(this.fetcher, { id: file.id, bytes, checksum: file.sha256Checksum! }, output, token, signal, progress, refresh, this.timing);
  }
}
