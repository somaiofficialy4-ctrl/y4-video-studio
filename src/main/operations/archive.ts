import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, statfs, link } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { backup, DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { studioSchemaVersion, type StudioDatabase } from '../database.ts';

export const workspaceRoots = ['brand', 'voiceovers', 'media', 'typography-fonts', 'thumbnails'];
export const archiveLimit = 60 * 1024 ** 3;
const headerLimit = 4 * 1024 ** 2;
const maxEntries = 20000;
const chunkBytes = 1024 ** 2;
const magic = Buffer.from('Y4ARCH01');

type Entry = { name: string; bytes: number; hash: string };
type Source = { name: string; path: string };
type Progress = (detail: string, completed?: number, total?: number) => void;
type Manifest = { kind: 'studio' | 'package'; created?: string; entries: Entry[] };

export async function fileHash(path: string, signal: AbortSignal) {
  const info = await lstat(path);
  if (!info.isFile() || !info.size || info.size > archiveLimit) throw new Error('Choose a nonempty regular file within the local size limit.');
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path, { signal, highWaterMark: chunkBytes })) hash.update(bytes);
  const after = await lstat(path);
  if (info.ino !== after.ino || info.size !== after.size || info.ctimeMs !== after.ctimeMs) throw new Error('A source changed during processing. Try again.');
  return { bytes: info.size, hash: hash.digest('hex') };
}

function safeName(name: string, kind: Manifest['kind']) {
  const parts = name.split('/');
  if (!parts.length || parts.length > 5 || parts.some((part) => !/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,149}$/.test(part) ||
      /\.credential|\.tmp$|\.part(?:\.|$)|\.sqlite/i.test(part) && part !== 'studio.sqlite')) return false;
  if (kind === 'package') return parts.length === 1 && /^[-a-z0-9]+\.(mp4|jpg|txt|json)$/.test(name);
  if (parts.includes('studio.sqlite')) return name === 'studio.sqlite';
  return (parts.length > 1 && [...workspaceRoots, 'delivery'].includes(parts[0]));
}

export async function diskCheck(folder: string, bytes: number) {
  const disk = await statfs(folder);
  if (disk.bavail * disk.bsize < bytes + 32 * 1024 ** 2) throw new Error('There is insufficient free disk space.');
}

export async function archiveFiles(root: string, prefix: string, signal: AbortSignal): Promise<Source[]> {
  signal.throwIfAborted();
  const info = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return [];
  if (!info.isDirectory()) throw new Error('An archive source directory is unavailable or a link.');
  const files: Source[] = [];
  async function scan(current: string, relative: string, depth: number) {
    if (depth > 3) throw new Error('Archive source has unexpected nesting.');
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      signal.throwIfAborted();
      if (entry.name.startsWith('.')) continue;
      const path = join(current, entry.name);
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await scan(path, name, depth + 1);
      else if (entry.isFile()) files.push({ name, path });
      else throw new Error('Archive sources must contain regular files.');
      if (files.length > maxEntries) throw new Error('The backup has too many files.');
    }
  }
  await scan(root, prefix, 0);
  return files;
}

export async function writeArchive(sources: Source[], kind: Manifest['kind'], output: string, signal: AbortSignal, progress: Progress) {
  if (!sources.length || sources.length > maxEntries) throw new Error('Invalid archive entry count.');
  const seen = new Set<string>();
  const entries: Entry[] = [];
  let total = 0;
  for (const source of sources) {
    if (!safeName(source.name, kind) || seen.has(source.name)) throw new Error('An archive source has an unsafe or duplicate name.');
    seen.add(source.name);
    progress('Hashing archive sources', entries.length, sources.length);
    const result = await fileHash(source.path, signal);
    total += result.bytes;
    if (total > archiveLimit - headerLimit - 12) throw new Error('The archive exceeds the 60 GiB local limit.');
    entries.push({ name: source.name, ...result });
  }
  const header = Buffer.from(JSON.stringify({ kind, ...(kind === 'studio' ? { created: new Date().toISOString() } : {}), entries }));
  if (header.length > headerLimit) throw new Error('The archive manifest is too large.');
  await diskCheck(dirname(output), total + header.length);
  const temp = join(dirname(output), `.y4-archive-${randomUUID()}.part`);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  let completed = 0;
  async function* content() {
    yield magic;
    yield length;
    yield header;
    for (const [index, source] of sources.entries()) {
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const data of createReadStream(source.path, { signal, highWaterMark: chunkBytes })) {
        bytes += data.length;
        if (bytes > entries[index].bytes) throw new Error('A source changed during backup.');
        hash.update(data);
        completed += data.length;
        progress('Writing archive', completed, total);
        yield data;
      }
      if (bytes !== entries[index].bytes || hash.digest('hex') !== entries[index].hash) throw new Error('A source changed during backup.');
    }
  }
  try {
    await pipeline(content(), createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal });
    signal.throwIfAborted();
    await link(temp, output); // Publish atomically without replacing an existing archive.
  } finally { await rm(temp, { force: true }); }
  return output;
}

export async function inspectArchive(path: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const info = await lstat(path);
  if (!info.isFile() || info.size > archiveLimit) throw new Error('Choose a regular Y4 archive within the size limit.');
  const handle = await open(path, 'r');
  try {
    const start = Buffer.alloc(12);
    if ((await handle.read(start, 0, start.length, 0)).bytesRead !== 12 || !start.subarray(0, 8).equals(magic)) {
      throw new Error('This is not a supported Y4 archive.');
    }
    const size = start.readUInt32BE(8);
    if (size < 1 || size > headerLimit) throw new Error('The archive manifest size is invalid.');
    const header = Buffer.alloc(size);
    if ((await handle.read(header, 0, size, 12)).bytesRead !== size) throw new Error('The archive manifest is incomplete.');
    let manifest: Manifest;
    try { manifest = JSON.parse(header.toString()) as Manifest; } catch { throw new Error('The archive manifest is corrupt.'); }
    if (!manifest || !['studio', 'package'].includes(manifest.kind) || !Array.isArray(manifest.entries) ||
        !manifest.entries.length || manifest.entries.length > maxEntries) throw new Error('The archive manifest is invalid.');
    let bytes = 12 + size;
    const seen = new Set<string>();
    for (const item of manifest.entries) {
      if (!item || typeof item.name !== 'string' || !safeName(item.name, manifest.kind) || seen.has(item.name) ||
          !Number.isSafeInteger(item.bytes) || item.bytes < 1 || item.bytes > archiveLimit ||
          typeof item.hash !== 'string' || !/^[a-f0-9]{64}$/.test(item.hash)) throw new Error('The archive contains an unsafe file entry.');
      seen.add(item.name);
      bytes += item.bytes;
    }
    if (bytes !== info.size || (manifest.kind === 'studio' && !seen.has('studio.sqlite'))) throw new Error('The archive is truncated or has unexpected content.');
    return { manifest, start: size + 12, bytes };
  } finally { await handle.close(); }
}

const deliveryFiles = /^(?:video\.mp4|cover\.jpg|(?:title|description|caption|hashtags|keywords|checklist)\.txt|(?:attribution|publication|validation)\.json)$/;
const jobName = /^Y4-[a-f\d-]{36}$/;
export async function backUp(studio: StudioDatabase, data: string, output: string, includeMedia: boolean, signal: AbortSignal, progress: Progress) {
  const temporary = await mkdtemp(join(tmpdir(), 'y4-db-snapshot-'));
  try {
    const path = join(temporary, 'studio.sqlite');
    progress('Taking a consistent SQLite snapshot');
    await backup(studio.db, path, { rate: 128, progress: () => signal.throwIfAborted() });
    const snapshot = new DatabaseSync(path);
    const files: Source[] = [{ name: 'studio.sqlite', path }];
    try {
      snapshot.exec(`PRAGMA trusted_schema=OFF;
        DELETE FROM ops_settings; DELETE FROM ops_transfers; DELETE FROM export_receipts;
        UPDATE ai_config SET confirmedFree=0;
        UPDATE export_jobs SET staging=NULL, status=CASE WHEN status IN ('queued','running') THEN 'cancelled' ELSE status END;
        UPDATE thumbnail_revisions SET approval=NULL;
      `);
      for (const row of snapshot.prepare("SELECT id,folder FROM export_jobs WHERE status='complete'").all()) {
        const folder = 'Y4-' + String(row.id);
        if (!jobName.test(folder) || typeof row.folder !== 'string') throw new Error('Invalid export record in the backup.');
        const local = join(row.folder, folder);
        if (includeMedia) for (const filename of ['landscape.mp4', 'portrait.mp4']) {
          const path = join(local, filename);
          if (await lstat(path).then((info) => info.isFile(), () => false)) files.push({ name: `delivery/${folder}/${filename}`, path });
        }
      }
      snapshot.exec("UPDATE export_jobs SET folder='';");
      for (const row of snapshot.prepare('SELECT project,platform,folder FROM publication_drafts WHERE folder IS NOT NULL').all()) {
        const location = String(row.folder);
        const relative = `delivery/package-${row.project}-${row.platform}`;
        if (!/^delivery\/package-[a-f\d-]{36}-(youtube|tiktok|facebook|instagram)$/.test(relative)) throw new Error('Invalid publishing backup record.');
        if (includeMedia && await lstat(location).then((info) => info.isDirectory(), () => false)) {
          const candidates = await archiveFiles(location, '', signal);
          files.push(...candidates.filter(({ name }) => deliveryFiles.test(name)).map((source) => ({ ...source, name: relative + '/' + source.name })));
        }
        snapshot.prepare('UPDATE publication_drafts SET folder=? WHERE project=? AND platform=?')
          .run(includeMedia ? relative : null, row.project, row.platform);
      }
    } finally { snapshot.close(); }
    if (includeMedia) for (const group of workspaceRoots) files.push(...await archiveFiles(join(data, group), group, signal));
    return await writeArchive(files, 'studio', output, signal, progress);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

export async function restoreArchive(path: string, parent: string, signal: AbortSignal, progress: Progress) {
  const archive = await inspectArchive(path, signal);
  if (archive.manifest.kind !== 'studio') throw new Error('Choose a studio backup rather than a publishing package.');
  await diskCheck(parent, archive.bytes);
  const stage = await mkdtemp(join(parent, '.y4-restore-'));
  const output = join(parent, `Y4-Restored-${randomUUID()}`);
  try {
    let offset = archive.start;
    for (const entry of archive.manifest.entries) {
      signal.throwIfAborted();
      const target = join(stage, entry.name);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const hash = createHash('sha256');
      let bytes = 0;
      await pipeline(createReadStream(path, { start: offset, end: offset + entry.bytes - 1, highWaterMark: chunkBytes, signal }),
        async function* (chunks) {
          for await (const chunk of chunks) {
            bytes += chunk.length;
            hash.update(chunk);
            progress('Verifying and restoring files', offset + bytes, archive.bytes);
            yield chunk;
          }
        }, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
      if (bytes !== entry.bytes || entry.hash !== hash.digest('hex')) throw new Error('An archive file failed its SHA-256 integrity check.');
      offset += bytes;
    }
    const restored = new DatabaseSync(join(stage, 'studio.sqlite'));
    try {
      restored.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;');
      const version = restored.prepare('PRAGMA user_version').get()?.user_version;
      if (typeof version !== 'number' || version < 18 || version > studioSchemaVersion ||
          restored.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
          restored.prepare('PRAGMA foreign_key_check').get() ||
          restored.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') OR sql LIKE 'CREATE VIRTUAL TABLE%'").get()) {
        throw new Error('The archived SQLite database failed its safety or integrity checks.');
      }
      if (version >= 19) restored.exec('DELETE FROM ops_settings; DELETE FROM ops_transfers;');
      if (version >= 22) restored.exec(`UPDATE publishing_queue SET status='needs review',detail='Restored from backup. Review before resuming.'
        WHERE status IN ('queued','scheduled','uploading');`);
      restored.exec("UPDATE ai_config SET confirmedFree=0; UPDATE export_jobs SET staging=NULL, status=CASE WHEN status IN ('queued','running') THEN 'cancelled' ELSE status END;");
      restored.prepare("UPDATE export_jobs SET folder=? WHERE status='complete'").run(join(output, 'delivery'));
      for (const row of restored.prepare('SELECT project,platform,folder FROM publication_drafts WHERE folder IS NOT NULL').all()) {
        const relative = String(row.folder);
        const valid = archive.manifest.entries.some(({ name }) => name === relative + '/video.mp4') &&
          /^delivery\/package-[a-f\d-]{36}-(youtube|tiktok|facebook|instagram)$/.test(relative);
        restored.prepare('UPDATE publication_drafts SET folder=? WHERE project=? AND platform=?')
          .run(valid ? join(output, relative) : null, row.project, row.platform);
      }
      restored.exec('DELETE FROM export_receipts; UPDATE thumbnail_revisions SET approval=NULL;');
    } finally { restored.close(); }
    signal.throwIfAborted();
    await rename(stage, output);
    return output;
  } catch (error) { await rm(stage, { recursive: true, force: true }); throw error; }
}

export function validRestoredName(path: string) { return /^Y4-Restored-[a-f\d-]{36}$/.test(basename(path)); }
