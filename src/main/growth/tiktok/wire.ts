import type { IncomingMessage } from 'node:http';
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { TikTokEnvironment } from '../../../tiktok-contracts.ts';
import { tiktokRedirectPath } from '../../../tiktok-contracts.ts';

export const tokenShape = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,4096}$/.test(value);
export const clientKeyShape = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
export const environmentShape = (value: unknown): value is TikTokEnvironment => value === 'sandbox' || value === 'production';
export const verifierShape = (value: unknown): value is string => typeof value === 'string' && /^[\w.~\-]{43,128}$/.test(value);

export function redirectShape(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 90) return false;
  const url = URL.parse(value);
  return !!url?.port && url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === tiktokRedirectPath &&
    value === url.origin + tiktokRedirectPath;
}

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function socketLocation(create = false) {
  const uid = process.getuid?.();
  const runtime = process.env.XDG_RUNTIME_DIR || '/run/user/' + uid;
  const directory = join(runtime, 'y4-tiktok-oauth');
  try {
    const info = await lstat(runtime);
    if (!info.isDirectory() || info.uid !== uid || info.mode & 0o077) throw new Error();
    if (create) await mkdir(directory, { mode: 0o700, recursive: true });
    const folder = await lstat(directory);
    if (!folder.isDirectory() || folder.uid !== uid || folder.mode & 0o077) throw new Error();
    return join(directory, 'broker.sock');
  } catch {
    throw new Error('Start the TikTok token broker in a private Linux desktop session.');
  }
}

export async function readMessage(stream: IncomingMessage) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > 16 * 1024) throw new Error('Oversized broker message.');
    chunks.push(chunk);
  }
  if (length === 0) return {};
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}
