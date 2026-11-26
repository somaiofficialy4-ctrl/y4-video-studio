import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeCancelSignal, openBrowser, renderStill, selectComposition } from '@remotion/renderer';
import type { ThumbnailSpec } from '../../publishing-contracts.ts';
import { fontFile } from '../../typography/catalog.ts';
import { ThumbnailArt, thumbnailLayout } from '../../thumbnail/art.tsx';
import { browserPath, chromiumOptions, reserveMotionRender, serveAssets } from '../design/render.ts';
import { runHyperFramesProject } from '../design/hyperframes.ts';
import type { LocalMedia } from '../design/files.ts';

const exec = promisify(execFile);
export async function renderThumbnail(bundle: string, spec: ThumbnailSpec, source: string | undefined, logo: string,
  output: string, signal: AbortSignal) {
  const release = reserveMotionRender();
  try { await renderStillImage(bundle, spec, source, logo, output, signal); } finally { release(); }
}

async function renderStillImage(bundle: string, spec: ThumbnailSpec, source: string | undefined, logo: string,
  output: string, signal: AbortSignal) {
  const { design, size, layout } = thumbnailLayout(spec);
  const executable = await browserPath();
  const files = new Map<string, LocalMedia>([['logo.png', { path: logo, contentType: 'image/png' }]]);
  if (source) files.set('image.jpg', { path: source, contentType: 'image/jpeg' });
  for (const face of layout.faces) {
    const font = fontFile(face.id);
    files.set(font, { path: join(bundle, 'public', font), contentType: 'font/ttf' });
  }
  if (design.engine === 'Remotion') {
    const server = await serveAssets(files);
    const job = makeCancelSignal();
    signal.addEventListener('abort', job.cancel, { once: true });
    let browser: Awaited<ReturnType<typeof openBrowser>> | undefined;
    try {
      signal.throwIfAborted();
      browser = await openBrowser('chrome', { chromeMode: 'chrome-for-testing', browserExecutable: executable, chromiumOptions, logLevel: 'warn' });
      const inputProps = { spec, image: source ? server.url('image.jpg') : undefined, logo: server.url('logo.png'), fontRoot: server.url(''), encoded: true };
      const composition = await selectComposition({ id: 'Y4-Thumbnail', serveUrl: bundle, inputProps, puppeteerInstance: browser, logLevel: 'warn' });
      signal.throwIfAborted();
      await renderStill({ composition, serveUrl: bundle, inputProps, output, imageFormat: 'jpeg', jpegQuality: 90,
        frame: 0, puppeteerInstance: browser, cancelSignal: job.cancelSignal, logLevel: 'warn' });
    } finally {
      signal.removeEventListener('abort', job.cancel);
      try { await browser?.close({ silent: true }); } finally { server.close(); }
    }
  } else {
    const work = await mkdtemp(join(tmpdir(), 'y4-thumbnail-'));
    try {
      for (const [name, file] of files) await copyFile(file.path, join(work, name));
      const art = renderToStaticMarkup(createElement(ThumbnailArt, { spec, image: source ? 'image.jpg' : undefined, logo: 'logo.png', fontRoot: './', staticHtml: true }));
      await writeFile(join(work, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>
        <main id="y4" data-composition-id="y4" data-no-timeline data-start="0" data-duration="0.03333333333333333"
          data-width="${size.width}" data-height="${size.height}">${art}</main></body></html>`);
      const video = join(work, 'still.mp4');
      await runHyperFramesProject(work, executable, video, signal, true);
      await exec('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-i', video, '-frames:v', '1',
        '-q:v', '2', '-threads', '1', output], { signal, timeout: 30_000 });
    } finally { await rm(work, { recursive: true, force: true }); }
  }
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
    '-of', 'json', output], { signal, timeout: 15_000 });
  const [frame] = JSON.parse(stdout).streams;
  if (frame?.width !== size.width || frame?.height !== size.height) throw new Error('The thumbnail renderer returned unexpected dimensions.');
}
