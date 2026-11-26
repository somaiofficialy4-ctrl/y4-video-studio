import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, lstat, open, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { archiveLimit, diskCheck } from './archive.ts';

const magic = Buffer.from('Y4ENC001');
const headerSize = 36;
const tagSize = 16;
async function key(passphrase: string, salt: Buffer) {
  if (passphrase.length < 12 || passphrase.length > 1024 || /[\r\n\x00]/.test(passphrase)) {
    throw new Error('Use an archive passphrase with 12–1,024 characters on one line.');
  }
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 ** 2 },
      (error, derived) => { if (error) reject(error); else resolve(derived); });
  });
}

export async function encryptedArchive(path: string) {
  const handle = await open(path, 'r');
  const data = Buffer.alloc(8);
  try { await handle.read(data, 0, data.length, 0); return data.equals(magic); }
  finally { await handle.close(); }
}

export async function encryptArchive(source: string, output: string, passphrase: string, signal: AbortSignal) {
  const info = await lstat(source);
  if (!info.isFile() || info.size + headerSize + tagSize > archiveLimit) throw new Error('Archive exceeds the encryption size limit.');
  await diskCheck(dirname(output), info.size + headerSize + tagSize);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = Buffer.concat([magic, salt, iv]);
  const bytes = await key(passphrase, salt);
  signal.throwIfAborted();
  const cipher = createCipheriv('aes-256-gcm', bytes, iv);
  bytes.fill(0);
  cipher.setAAD(header);
  const stage = join(dirname(output), `.y4-encrypted-${randomUUID()}.part`);
  try {
    await pipeline(async function* () {
      yield header;
      for await (const data of createReadStream(source, { signal })) yield cipher.update(data);
      yield cipher.final();
      yield cipher.getAuthTag();
    }, createWriteStream(stage, { flags: 'wx', mode: 0o600 }), { signal });
    signal.throwIfAborted();
    await link(stage, output);
  } finally { await rm(stage, { force: true }); }
  return output;
}

export async function decryptArchive(source: string, output: string, passphrase: string, signal: AbortSignal) {
  const info = await lstat(source);
  if (!info.isFile() || info.size <= headerSize + tagSize || info.size > archiveLimit) throw new Error('Choose a valid encrypted Y4 archive.');
  await diskCheck(dirname(output), info.size);
  const header = Buffer.alloc(headerSize);
  const tag = Buffer.alloc(tagSize);
  const handle = await open(source, 'r');
  try {
    if ((await handle.read(header, 0, headerSize, 0)).bytesRead !== headerSize ||
        !header.subarray(0, 8).equals(magic) ||
        (await handle.read(tag, 0, tagSize, info.size - tagSize)).bytesRead !== tagSize) throw new Error('Encrypted archive header is invalid.');
  } finally { await handle.close(); }
  const bytes = await key(passphrase, header.subarray(8, 24));
  signal.throwIfAborted();
  const decipher = createDecipheriv('aes-256-gcm', bytes, header.subarray(24));
  bytes.fill(0);
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  const destination = await open(output, 'wx', 0o600);
  try {
    await pipeline(createReadStream(source, { start: headerSize, end: info.size - tagSize - 1, signal }),
      decipher, destination.createWriteStream(), { signal });
  } catch {
    await rm(output, { force: true });
    signal.throwIfAborted();
    throw new Error('Could not authenticate the archive. Check the passphrase and file integrity.');
  } finally { await destination.close(); }
}
