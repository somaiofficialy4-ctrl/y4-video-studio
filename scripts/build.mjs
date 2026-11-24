import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await Promise.all([
  build({
    entryPoints: { main: 'src/main/index.ts', preload: 'src/preload.ts' },
    outdir: 'dist', outExtension: { '.js': '.cjs' }, bundle: true,
    platform: 'node', target: 'node24', external: ['electron', 'playwright-core'],
  }),
  build({
    entryPoints: { renderer: 'src/renderer/index.tsx' },
    outdir: 'dist', bundle: true, platform: 'browser', target: 'chrome156',
    jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  copyFile('src/renderer/index.html', 'dist/index.html'),
]);
