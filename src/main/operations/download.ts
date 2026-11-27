import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { driveApi, GoogleNetworkFailure, googleError, retryGoogleRead } from './oauth.ts';

export const downloadTiming = { headers: 60_000, idle: 90_000, transfer: 24 * 60 * 60_000, backoff: 1000 };
type Progress = (completed: number, total: number, speed: number, detail?: string) => void;

async function mediaResponse(fetcher: typeof fetch, id: string, token: string, range: string, signal: AbortSignal) {
  let url = new URL(driveApi + 'files/' + id + '?alt=media');
  for (let redirects = 0; redirects <= 4; redirects++) {
    let response: Response;
    try {
      const headers = new Headers({ Range: range, 'Accept-Encoding': 'identity' });
      if (url.origin === new URL(driveApi).origin) headers.set('Authorization', 'Bearer ' + token);
      response = await fetcher(url, { headers, signal, redirect: 'manual' });
    } catch {
      signal.throwIfAborted();
      throw new GoogleNetworkFailure('The Drive download connection failed.');
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    const target = URL.parse(location ?? '', url);
    if (!location || !target || target.protocol !== 'https:' || target.port || target.username || target.password ||
      !(target.origin === new URL(driveApi).origin || target.hostname.endsWith('.googleusercontent.com'))) {
      throw new Error('Drive returned an unapproved download destination.');
    }
    url = target;
  }
  throw new Error('Drive returned too many download redirects.');
}

export async function downloadMedia(fetcher: typeof fetch, file: { id: string; bytes: number; checksum: string },
  output: string, token: string, userSignal: AbortSignal, progress: Progress,
  refreshToken?: (rejected: string, signal: AbortSignal) => Promise<string>, timing = downloadTiming) {
  const deadline = AbortSignal.timeout(timing.transfer);
  const signal = AbortSignal.any([userSignal, deadline]);
  const handle = await open(output, 'wx', 0o600);
  let hash = createHash('sha256');
  let offset = 0;
  let refreshed = false;
  let started = performance.now();
  const report = (detail?: string) => progress(offset, file.bytes, offset * 1000 / Math.max(1, performance.now() - started), detail);
  try {
    report();
    await retryGoogleRead(async () => {
      const controller = new AbortController();
      const attempt = AbortSignal.any([signal, controller.signal]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = (ms: number, message: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(new GoogleNetworkFailure(message)), ms);
      };
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      try {
        const end = file.bytes - 1;
        arm(timing.headers, 'Timed out connecting to Drive or waiting for download headers.');
        let response = await mediaResponse(fetcher, file.id, token, `bytes=${offset}-${end}`, attempt);
        if (response.status === 401 && refreshToken && !refreshed) {
          await response.body?.cancel().catch(() => {});
          clearTimeout(timer);
          token = await refreshToken(token, signal);
          refreshed = true;
          arm(timing.headers, 'Timed out connecting to Drive after refreshing authorization.');
          response = await mediaResponse(fetcher, file.id, token, `bytes=${offset}-${end}`, attempt);
        }
        if (!response.ok) throw await googleError(response);
        reader = response.body?.getReader();
        if (!reader) throw new GoogleNetworkFailure('Drive returned an empty download.');
        if (response.status === 200 && offset) {
          await handle.truncate(0);
          offset = 0;
          hash = createHash('sha256');
          started = performance.now();
          report('Drive did not honor the resume request. Restarting download');
        } else if (response.status !== 200 && (response.status !== 206 ||
          response.headers.get('content-range') !== `bytes ${offset}-${end}/${file.bytes}`)) {
          throw new Error('Drive returned an unexpected byte range. The backup may have changed.');
        }
        for (;;) {
          arm(timing.idle, 'The Drive download stalled while waiting for data.');
          const { done, value } = await reader.read().catch(() => {
            attempt.throwIfAborted();
            throw new GoogleNetworkFailure('The Drive download connection was interrupted.');
          });
          clearTimeout(timer);
          attempt.throwIfAborted();
          if (done) break;
          if (offset + value.length > file.bytes) throw new Error('Drive download failed size verification.');
          for (let written = 0; written < value.length;) {
            attempt.throwIfAborted();
            const result = await handle.write(value, written, value.length - written, offset + written);
            if (!result.bytesWritten) throw new Error('Could not write the downloaded backup.');
            written += result.bytesWritten;
          }
          hash.update(value);
          offset += value.length;
          report();
        }
        if (offset !== file.bytes) throw new GoogleNetworkFailure('Drive ended the download before all bytes arrived.');
      } catch (error) {
        attempt.throwIfAborted();
        throw error;
      } finally {
        clearTimeout(timer);
        controller.abort();
        await reader?.cancel().catch(() => {});
      }
    }, signal, async (ms) => {
      report('Drive connection interrupted. Retrying automatically');
      await delay(ms, undefined, { signal });
      // A retry after receiving every byte still needs a clean end of stream.
      if (offset === file.bytes) {
        await handle.truncate(0);
        offset = 0;
        hash = createHash('sha256');
        started = performance.now();
      }
    }, timing.backoff);
    signal.throwIfAborted();
    if (hash.digest('hex') !== file.checksum) throw new Error('The downloaded backup failed Google Drive SHA-256 checksum verification.');
  } catch (error) {
    userSignal.throwIfAborted();
    if (deadline.aborted) throw new Error('The Drive download reached its 24-hour transfer limit. Retry the download.');
    throw error;
  } finally {
    await handle.close();
  }
}
