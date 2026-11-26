import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const source = [
  'src/design/composition.tsx', 'src/design/visuals.ts', 'src/design/editorial-visual.ts', 'src/design/style.ts',
  'src/design/hyperframes.ts', 'src/design/headline.ts', 'src/design/root.tsx', 'src/design/contracts.ts',
  'src/main/design/render.ts', 'src/main/design/hyperframes.ts', 'src/main/design/catalog-batch.ts',
  'src/main/design/smoke.ts', 'package-lock.json',
];
const codeHash = createHash('sha256');
for (const path of source) codeHash.update(readFileSync(path));
const destination = resolve(process.env.Y4_CATALOG_BATCH_DIR ?? resolve(tmpdir(), 'y4-catalog-batch'));
mkdirSync(destination, { recursive: true, mode: 0o700 });

const savedFile = 'CATALOG_VERIFICATION.json';
const sourcePosters = 'src/renderer/template-thumbnails';
const posters = join(destination, 'posters');
const receipts = join(destination, 'receipts');
for (const folder of [posters, receipts]) mkdirSync(folder, { recursive: true });
const keyOf = ({ id, format }) => {
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id) || !['landscape', 'portrait'].includes(format)) throw new Error('Invalid catalog receipt.');
  return `${id}-${format}`;
};
const stored = existsSync(savedFile) ? JSON.parse(readFileSync(savedFile, 'utf8')) : [];
for (const sample of stored) {
  const key = keyOf(sample);
  const receipt = join(receipts, key + '.json');
  const poster = join(posters, key + '.webp');
  const input = join(sourcePosters, key + '.webp');
  if (existsSync(receipt) || !existsSync(input)) continue;
  if (createHash('sha256').update(readFileSync(input)).digest('hex') !== sample.posterHash) continue;
  copyFileSync(input, poster);
  writeFileSync(receipt, JSON.stringify(sample) + '\n');
}

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const buildStatus = run(process.execPath, ['scripts/build.mjs']);
if (buildStatus) process.exit(buildStatus);
const reportPath = join(destination, 'report.json');
rmSync(reportPath, { force: true });
const renderStatus = run('node_modules/.bin/electron', ['.', '--y4-smoke'], {
  ...process.env, Y4_CATALOG_BATCH_DIR: destination, Y4_CATALOG_CODE_HASH: codeHash.digest('hex'),
});

if (process.env.Y4_CATALOG_INSTALL === '1' && existsSync(reportPath)) {
  const merged = new Map(stored.map((sample) => [keyOf(sample), sample]));
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  for (const job of report.results) {
    if (job.status !== 'rendered' && job.status !== 'reused') continue;
    const key = keyOf(job);
    merged.set(key, JSON.parse(readFileSync(join(receipts, key + '.json'), 'utf8')));
  }
  const content = [...merged.values()].sort((left, right) => keyOf(left).localeCompare(keyOf(right)));
  writeFileSync(savedFile + '.part', JSON.stringify(content, null, 2) + '\n');
  renameSync(savedFile + '.part', savedFile);
}

if (renderStatus) process.exitCode = renderStatus;
