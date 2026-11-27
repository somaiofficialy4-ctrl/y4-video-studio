import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// Kali's Node build may omit native TypeScript support.
const directory = await mkdtemp(join(tmpdir(), 'y4-tiktok-broker-'));
try {
  const bundle = join(directory, 'broker.mjs');
  await build({
    entryPoints: [fileURLToPath(new URL('./tiktok-broker.ts', import.meta.url))],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  await import(pathToFileURL(bundle).href);
} finally {
  await rm(directory, { recursive: true, force: true });
}
