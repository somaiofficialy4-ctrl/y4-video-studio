import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeCancelSignal } from '@remotion/renderer';
import { catalog } from '../../design/catalog.ts';
import { defaultDesign, type Format } from '../../design/contracts.ts';
import { hyperframesRecipe, remotionRecipe } from '../../design/editorial-recipes.ts';
import { renderMotion } from './render.ts';
import type { DesignService } from './service.ts';

const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const proofFrames = 8;

function ffmpeg(args: string[]) {
  return execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { timeout: 15_000 });
}

function checkFrames(path: string, format: Format) {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,avg_frame_rate,nb_frames', '-of', 'json', path], { timeout: 9000, encoding: 'utf8' });
  const [video] = JSON.parse(probe).streams;
  const width = format === 'landscape' ? 768 : 432;
  const height = format === 'landscape' ? 432 : 768;
  if (video?.width !== width || video?.height !== height || video.avg_frame_rate !== '30/1' ||
      Number(video.nb_frames) !== proofFrames) throw new Error('Unexpected frame count, rate, or dimensions.');
  const rows = ffmpeg(['-i', path, '-an', '-vf', 'scale=192:192:force_original_aspect_ratio=decrease',
    '-threads', '1', '-f', 'framemd5', 'pipe:1']).toString().trim().split('\n').filter((line) => /^\d/.test(line));
  if (rows.length !== proofFrames || new Set(rows.map((row) => row.split(',').at(-1)?.trim())).size <= 1) {
    throw new Error('The opening sample did not contain moving frames.');
  }
  return { width, height, frames: proofFrames, fps: 30 };
}

export async function verifyCatalogBatch({ design, project, revision, bundlePath, batchDir }: {
  design: DesignService; project: string; revision: number; bundlePath: string; batchDir: string;
}) {
  const codeHash = process.env.Y4_CATALOG_CODE_HASH;
  if (!codeHash || !/^[a-f0-9]{64}$/.test(codeHash)) throw new Error('Start the batch through npm run catalog:batch.');
  const limit = Number(process.env.Y4_CATALOG_LIMIT ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Choose a positive batch job limit.');
  const engine = process.env.Y4_CATALOG_ENGINE;
  if (engine && engine !== 'Remotion' && engine !== 'HyperFrames') throw new Error('Choose Remotion or HyperFrames.');
  const editionsOnly = process.env.Y4_CATALOG_EDITIONS_ONLY === '1';
  let entries = catalog.filter(({ id, engine: actual }) => (!engine || engine === actual) &&
    (!editionsOnly || /^(rm|hf)-edition-/.test(id)) &&
    (!!remotionRecipe(id) || !!hyperframesRecipe(id) || process.env.Y4_CATALOG_INCLUDE_LEGACY === '1'));
  const selection = process.env.Y4_CATALOG_IDS;
  if (selection !== undefined) {
    const requested = new Set(selection.split(','));
    entries = entries.filter(({ id }) => requested.has(id));
    if (entries.length !== requested.size) throw new Error('Unknown or excluded catalog ID.');
  }
  if (process.env.Y4_CATALOG_SAMPLE === '1') {
    const covered = new Set<string>();
    entries = entries.filter(({ id, engine }) => {
      const edition = remotionRecipe(id) ?? hyperframesRecipe(id);
      if (!edition?.treatment) return false;
      const key = `${engine}/${edition.reveal}`;
      if (covered.has(key)) return false;
      covered.add(key);
      return true;
    });
  }
  const posters = join(batchDir, 'posters');
  const receipts = join(batchDir, 'receipts');
  await Promise.all([mkdir(posters, { recursive: true }), mkdir(receipts, { recursive: true })]);
  const results: { id: string; engine: string; format: Format; status: 'rendered' | 'reused' | 'pending' | 'failed'; error?: string }[] = [];
  let attempted = 0;
  let current = revision;
  const started = performance.now();
  for (const entry of entries) for (const format of ['landscape', 'portrait'] as const) {
    const { id } = entry;
    const basename = `${id}-${format}`;
    const poster = join(posters, basename + '.webp');
    const receipt = join(receipts, basename + '.json');
    const video = join(batchDir, basename + '.mp4');
    const tempPoster = join(posters, basename + '.part.webp');
    const tempReceipt = receipt + '.part';
    const fingerprint = digest(JSON.stringify([codeHash, entry, remotionRecipe(id) ?? hyperframesRecipe(id), format]));
    const job = { id, engine: entry.engine, format };
    try {
      const saved = JSON.parse(await readFile(receipt, 'utf8'));
      if (saved.fingerprint === fingerprint && saved.posterHash === digest(await readFile(poster))) {
        results.push({ ...job, status: 'reused' });
        continue;
      }
    } catch { /* Missing or invalid evidence needs a new render. */ }
    if (attempted >= limit) {
      results.push({ ...job, status: 'pending' });
      continue;
    }
    attempted++;
    if (attempted % 50 === 0) {
      console.log(`Catalog batch · starting orientation job ${attempted} · ${Math.round((performance.now() - started) / 1000)} seconds elapsed`);
    }
    const task = makeCancelSignal();
    const timeout = setTimeout(task.cancel, 75_000);
    try {
      const state = design.save(project, current, { ...defaultDesign, template: id });
      current = state.revision;
      if (state.approval !== 'approved') current = design.approve(project, current).revision;
      const inputs = design.productionInputs(project, current);
      await rm(video, { force: true });
      await renderMotion({ bundlePath, ...inputs, format, outputLocation: video, cancelSignal: task.cancelSignal,
        profile: 'proof', proofStart: 22, proofFrames });
      inputs.revalidate();
      const sample = checkFrames(video, format);
      ffmpeg(['-y', '-ss', '0.16', '-i', video, '-an', '-frames:v', '1',
        '-vf', 'scale=256:256:force_original_aspect_ratio=decrease:force_divisible_by=2', '-threads', '1',
        '-c:v', 'libwebp', '-quality', '76', tempPoster]);
      const image = await readFile(tempPoster);
      if (image.length < 256 || image.length > 32768 || image.toString('ascii', 8, 12) !== 'WEBP') {
        throw new Error('The generated poster is missing or exceeds the lightweight budget.');
      }
      await writeFile(tempReceipt, JSON.stringify({ ...job, fingerprint, ...sample, posterHash: digest(image) }) + '\n');
      await rename(tempPoster, poster);
      await rename(tempReceipt, receipt);
      results.push({ ...job, status: 'rendered' });
    } catch (error) {
      results.push({ ...job, status: 'failed', error: error instanceof Error ? error.message.split('\n')[0] : String(error) });
    } finally {
      clearTimeout(timeout);
      await Promise.all([video, tempPoster, tempReceipt].map((path) => rm(path, { force: true })));
    }
  }
  const report = join(batchDir, 'report.json');
  await writeFile(report + '.part', JSON.stringify({ codeHash, results }, null, 2) + '\n');
  await rename(report + '.part', report);
  if (process.env.Y4_CATALOG_INSTALL === '1') {
    const destination = join(process.cwd(), 'src', 'renderer', 'template-thumbnails');
    for (const { id, format, status } of results) if (status === 'rendered' || status === 'reused') {
      const filename = `${id}-${format}.webp`;
      const target = join(destination, filename);
      const source = join(posters, filename);
      const data = await readFile(source);
      const existing = await readFile(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (existing?.equals(data)) continue;
      await copyFile(source, target + '.part');
      await rename(target + '.part', target);
    }
  }
  const count = (status: string) => results.filter((result) => result.status === status).length;
  console.log(`Catalog batch · ${count('rendered')} rendered · ${count('reused')} reused · ${count('pending')} pending · ${count('failed')} failed`);
  if (count('failed')) throw new Error('Some catalog samples failed. See the batch report.');
}
