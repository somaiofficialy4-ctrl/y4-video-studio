import { bundle } from '@remotion/bundler';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { copyFile, cp, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await Promise.all([
  build({
    entryPoints: { main: 'src/main/index.ts', preload: 'src/preload.ts' },
    outdir: 'dist', outExtension: { '.js': '.cjs' }, bundle: true,
    platform: 'node', target: 'node24', external: ['electron', 'playwright-core', '@remotion/renderer'],
  }),
  build({
    entryPoints: { renderer: 'src/renderer/index.tsx' },
    outdir: 'dist', bundle: true, platform: 'browser', target: 'chrome156',
    jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  copyFile('src/renderer/index.html', 'dist/index.html'),
  cp('src/renderer/template-thumbnails', 'dist/template-thumbnails', { recursive: true }),
]);

// Bundle sequentially to cap peak memory on the target dual-core machine.
await bundle({
  entryPoint: resolve('src/design/root.tsx'), outDir: resolve('dist/motion'),
  webpackOverride: (config) => ({ ...config, devtool: false }),
  enableCaching: false, keyboardShortcutsEnabled: false, askAIEnabled: false, interactivityEnabled: false,
});
