import { lstatSync, createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

export type LocalMedia = { path: string; contentType: string };

export function mediaResponse({ path, contentType }: LocalMedia, request: Request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const stat = lstatSync(path);
  if (!stat.isFile() || !stat.size) return new Response(null, { status: 404 });
  const range = request.headers.get('range');
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  const suffix = match && !match[1] && match[2];
  const start = suffix ? Math.max(0, stat.size - Number(suffix)) : Number(match ? match[1] : 0);
  const end = match && match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
  if (range && (!match || (!match[1] && !match[2]) || start > end || start >= stat.size || suffix === '0')) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
  }
  const headers: Record<string, string> = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  return new Response(request.method === 'HEAD' ? null :
    Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>,
  { status: range ? 206 : 200, headers });
}
