import { inspectQualityLog } from './quality.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdtemp, rm, stat, statfs } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { makeCancelSignal, openBrowser, renderMedia, selectComposition } from '@remotion/renderer';
import type { CancelSignal, ChromiumOptions } from '@remotion/renderer';
import type { DesignCompositionProps } from '../../design/composition.tsx';
import { dimensions, fps, outroStart, totalFrames, type DesignState, type Format, type QualityFinding } from '../../design/contracts.ts';
import { narrationTimingIssue, productionCoverageIssue } from '../../design/timing.ts';
import { needsEncodedPreview, visualSegments } from '../../design/segments.ts';
import { isHyperFramesTemplate } from '../../design/hyperframes.ts';
import { renderHyperFrames } from './hyperframes.ts';
import { mediaResponse, type LocalMedia } from './files.ts';

const exec = promisify(execFile);
const browserCandidates = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const chromiumOptions: ChromiumOptions = {
  enableMultiProcessOnLinux: true,
  flags: {
    'no-sandbox': false, 'disable-setuid-sandbox': false, 'no-zygote': false,
    'allow-running-insecure-content': false, 'disable-site-isolation-trials': false,
    'ignore-gpu-blocklist': false, 'enable-unsafe-webgpu': false, 'remotion-shared-memory-capture': false,
    'disable-gpu': true, 'disable-background-networking': true, 'video-threads': '1',
    'no-proxy-server': true, 'host-resolver-rules': 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  },
  features: { IsolateOrigins: true, 'site-per-process': true },
};

async function browserPath() {
  for (const browser of browserCandidates) {
    try { await access(browser, constants.X_OK); return browser; } catch { /* Try the next installed browser. */ }
  }
  throw new Error('A locally installed, sandbox-capable Chrome or Chromium is required for motion proof rendering.');
}

async function serveAssets(files: ReadonlyMap<string, LocalMedia>) {
  const key = randomUUID();
  const server = createServer(async (request, response) => {
    try {
      const path = request.url?.split('/');
      const file = path?.length === 3 && path[1] === key ? files.get(path[2]) : undefined;
      if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
        response.writeHead(404).end();
        return;
      }
      const headers: Record<string, string> = {};
      if (request.headers.range) headers.range = request.headers.range;
      const body = mediaResponse(file, new Request('http://localhost/', { method: request.method, headers }));
      const outgoing: Record<string, string> = { 'Access-Control-Allow-Origin': '*' };
      body.headers.forEach((value, name) => { outgoing[name] = value; });
      response.writeHead(body.status, outgoing);
      if (body.body) await pipeline(Readable.fromWeb(body.body as import('node:stream/web').ReadableStream), response);
      else response.end();
    } catch {
      if (response.headersSent) response.destroy();
      else response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Could not start the local render asset server.');
  }
  return { url: (id: string) => `http://127.0.0.1:${address.port}/${key}/${id}`,
    close: () => { server.close(); server.closeAllConnections(); } };
}

function renderProps(state: DesignState, format: Format, url: (id: string) => string): DesignCompositionProps {
  const selected = state.settings.template;
  if (isHyperFramesTemplate(selected)) throw new Error('HyperFrames templates require the HyperFrames renderer.');
  return {
    manifest: { ...state.manifest, ...(state.manifest.importedFonts ? { importedFonts: state.manifest.importedFonts.map((font) =>
      ({ ...font, url: url(font.id) })) } : {}), logo: url('logo'), narration: undefined,
      scenes: state.manifest.scenes.map((scene) => ({ ...scene, clips: scene.clips.map((clip) => ({ ...clip, url: url(clip.id) })) })) },
    settings: state.settings, format,
    template: selected === 'automatic' ? state.recommendation : selected, renderSources: true,
  };
}

type RenderRequest = {
  bundlePath: string; state: DesignState; files: ReadonlyMap<string, LocalMedia>;
  format: Format; outputLocation: string; cancelSignal: CancelSignal; profile: 'proof' | 'outro-proof' | 'production' | 'preview' | 'review'; proofStart?: number; proofFrames?: number; onProgress?: (progress: number, detail: string) => void;
};

// Both engines share the render slot, approval gates and narration mux.
let activeRender = false;
export const motionRenderBusy = () => activeRender;
export async function renderMotion({ bundlePath, state, files, format, outputLocation, cancelSignal, profile, proofStart = 0, proofFrames = 3 * fps, onProgress }: RenderRequest) {
  if (activeRender) throw new Error('Wait for the current local render to complete.');
  if (profile === 'preview' && !needsEncodedPreview(state)) throw new Error('The current design uses the live Remotion preview.');
  if (profile !== 'preview' && state.issues.length) throw new Error(state.issues[0]);
  if (profile !== 'preview' && (state.approval !== 'approved' || state.draftPreview)) throw new Error('Approve the current, complete design before rendering.');
  if (profile === 'production' || profile === 'review') {
    const issue = narrationTimingIssue(state.narrationSeconds) ??
      productionCoverageIssue(state.narrationSeconds!, state.manifest.scenes);
    if (issue) throw new Error(issue);
    if (state.manifest.scenes.some((scene) => scene.clips.some((clip) => !files.has(clip.id)))) {
      throw new Error('Restore the missing approved footage before exporting.');
    }
  }
  const proof = profile !== 'production';
  const from = profile === 'outro-proof' ? outroStart : profile === 'proof' ? proofStart : 0;
  if (!Number.isInteger(from) || from < 0 || (profile === 'proof' && (!Number.isInteger(proofFrames) || proofFrames < 1 ||
      proofFrames > 3 * fps || from + proofFrames > totalFrames))) {
    throw new Error('The selected proof range is outside the production timeline.');
  }
  const to = profile === 'preview' ? state.preview.frames - 1 : profile === 'proof' ? from + proofFrames - 1 : totalFrames - 1;
  const controller = new AbortController();
  cancelSignal(() => controller.abort());
  const frameCount = to - from + 1;
  const runs = visualSegments(state, from, to + 1, profile === 'preview' ? state.preview.outroFrom : outroStart);
  activeRender = true;
  let staging: string | undefined;
  let server: Awaited<ReturnType<typeof serveAssets>> | undefined;
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined;
  try {
    const browserExecutable = await browserPath();
    const disk = await statfs(tmpdir());
    if (disk.bavail * disk.bsize < (proof ? 512 : 4096) * 1024 * 1024) {
      throw new Error('Insufficient temporary disk space for the selected render.');
    }
    const narration = files.get('narration');
    if (!narration || !files.has('logo')) throw new Error('The approved narration or logo is unavailable.');
    staging = await mkdtemp(join(tmpdir(), 'y4-motion-encode-'));
    const outputs: string[] = [];
    for (const run of runs) {
      controller.signal.throwIfAborted();
      const segmentState = { ...state, settings: { ...state.settings, template: run.template } };
      const output = join(staging, `visuals-${outputs.length}.mp4`);
      outputs.push(output);
      const engine = isHyperFramesTemplate(run.template) ? 'HyperFrames' : 'Remotion';
      const report = (fraction: number) => onProgress?.(
        0.9 * (run.from - from + fraction * (run.end - run.from)) / frameCount,
        `Rendering ${engine} segment ${outputs.length} of ${runs.length}`);
      report(0);
      if (isHyperFramesTemplate(run.template)) {
        if (browser) {
          await browser.close({ silent: true });
          browser = undefined;
        }
        await renderHyperFrames({ state: segmentState, files, format, from: run.from, frames: run.end - run.from,
          outroFrom: profile === 'preview' ? state.preview.outroFrom : outroStart, scale: proof ? 0.4 : 1,
          browser: browserExecutable, fontDir: join(bundlePath, 'public'), output, signal: controller.signal, onProgress: onProgress ? report : undefined });
      } else {
        if (!(await stat(bundlePath)).isDirectory()) throw new Error('Build the Remotion bundle before rendering.');
        if (!server) {
          const visuals = new Map(files);
          visuals.delete('narration');
          server = await serveAssets(visuals);
        }
        const inputProps = renderProps(segmentState, format, server.url);
        if (profile === 'preview') inputProps.preview = state.preview;
        browser ??= await openBrowser('chrome', { chromeMode: 'chrome-for-testing', browserExecutable, chromiumOptions, logLevel: 'warn' });
        const composition = await selectComposition({ id: format === 'landscape' ? 'Y4-Landscape' : 'Y4-Portrait',
          serveUrl: bundlePath, inputProps, puppeteerInstance: browser, timeoutInMilliseconds: 20_000, logLevel: 'warn' });
        if (composition.durationInFrames !== (profile === 'preview' ? state.preview.frames : totalFrames) || composition.fps !== fps ||
            composition.width !== dimensions[format].width || composition.height !== dimensions[format].height) {
          throw new Error('The registered composition has invalid dimensions or timing.');
        }
        await renderMedia({ composition, serveUrl: bundlePath, inputProps, outputLocation: output,
          puppeteerInstance: browser, logLevel: 'warn', timeoutInMilliseconds: 20_000,
          frameRange: [run.from, run.end - 1], scale: proof ? 0.4 : 1,
          codec: 'h264', muted: true, pixelFormat: 'yuv420p', x264Preset: proof ? 'ultrafast' : 'veryfast',
          concurrency: 1, offthreadVideoThreads: 1, offthreadVideoCacheSizeInBytes: 80 * 1024 * 1024,
          disallowParallelEncoding: true, disableSharedMemoryCapture: true, hardwareAcceleration: 'disable',
          ffmpegOverride: ({ type, args }) => type === 'stitcher' ?
            [...args.slice(0, -1), '-threads', '2', args.at(-1)!] : args,
          onProgress: ({ progress }) => report(progress), cancelSignal, overwrite: false,
        });
      }
      report(1);
    }

    onProgress?.(0.91, 'Joining visuals and muxing approved narration');
    let silentVideo = outputs[0];
    if (outputs.length > 1) {
      if (browser) {
        await browser.close({ silent: true });
        browser = undefined;
      }
      silentVideo = join(staging, 'joined.mp4');
      // Rebase visual timestamps on the exact frame grid after concatenation. Audio is muxed once below.
      const inputs = outputs.flatMap((path) => ['-threads', '1', '-protocol_whitelist', 'file,pipe', '-i', path]);
      const streams = outputs.map((_, index) => `[${index}:v]`).join('');
      await exec('ffmpeg', ['-nostdin', '-v', 'error', '-n', ...inputs, '-filter_complex_threads', '1',
        '-filter_complex', `${streams}concat=n=${outputs.length}:v=1:a=0,settb=1/${fps},setpts=N[out]`,
        '-map', '[out]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast',
        '-threads', '2', '-r', String(fps), silentVideo], { signal: controller.signal, timeout: profile === 'production' ? 900_000 : 240_000 });
      const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=nb_frames,avg_frame_rate', '-of', 'json', silentVideo], { signal: controller.signal, timeout: 10_000 });
      const [video] = JSON.parse(stdout).streams;
      if (Number(video?.nb_frames) !== frameCount || video?.avg_frame_rate !== `${fps}/1`) {
        throw new Error('The combined video did not preserve every timeline frame.');
      }
    }
    // Mux the approved narration WAV directly. This avoids AAC padding from Remotion's internal mix
    // extending the container beyond the frame-exact duration.
    await exec('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-protocol_whitelist', 'file,pipe',
      '-i', silentVideo, '-protocol_whitelist', 'file,pipe',
      '-ss', String(from / fps), '-i', narration.path,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000',
      '-threads', '2', '-t', String(frameCount / fps), '-movflags', '+faststart', outputLocation],
    { timeout: 35_000, signal: controller.signal });
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : 'The local encoder failed.';
    // Render errors can include capability URLs, temp paths, and source names.
    if (/https?:\/\/|\//.test(reason)) throw new Error('Local rendering failed. Check Chrome sandboxing and that approved media decodes locally.');
    throw new Error(reason);
  } finally {
    try { await browser?.close({ silent: true }); }
    finally {
      server?.close();
      if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
      activeRender = false;
    }
  }
}

export class ProofEngine {
  private running?: ReturnType<typeof makeCancelSignal>;
  private current?: { id: string; folder: string; path: string; cacheKey?: string; findings?: QualityFinding[] };
  private closed = false;

  constructor(private readonly bundlePath: string) {}

  file(id: string): LocalMedia {
    if (!this.current || this.current.id !== id) throw new Error('This motion proof has expired.');
    return { path: this.current.path, contentType: 'video/mp4' };
  }

  close() {
    this.closed = true;
    this.running?.cancel();
    if (this.current) void rm(this.current.folder, { recursive: true, force: true }).catch(() => {});
    this.current = undefined;
  }

  cancel() { this.running?.cancel(); }

  async proof(state: DesignState, files: ReadonlyMap<string, LocalMedia>, format: Format, revalidate: () => void, profile: 'proof' | 'preview' | 'review' = 'proof', cacheKey?: string) {
    if (this.running || this.closed) throw new Error('A motion proof is already running or the application is closing.');
    if (cacheKey && this.current?.cacheKey === cacheKey) {
      revalidate();
      return { url: `y4-media://design/proof/${this.current.id}`, findings: this.current.findings };
    }
    const job = makeCancelSignal();
    this.running = job;
    const timeout = setTimeout(job.cancel, profile === 'proof' ? 120_000 : 600_000);
    let folder: string | undefined;
    try {
      folder = await mkdtemp(join(tmpdir(), 'y4-motion-'));
      const path = join(folder, 'proof.mp4');
      await renderMotion({ bundlePath: this.bundlePath, state, files, format, outputLocation: path,
        cancelSignal: job.cancelSignal, profile });
      let findings: QualityFinding[] | undefined;
      if (profile === 'review') {
        const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries',
          'stream=codec_name,width,height,avg_frame_rate,nb_frames:format=duration', '-of', 'json', path], { timeout: 10_000 });
        const { streams, format: meta } = JSON.parse(stdout);
        const video = streams.find((stream: { codec_name: string }) => stream.codec_name === 'h264');
        const size = dimensions[format];
        if (video?.width !== size.width * .4 || video.height !== size.height * .4 || video.avg_frame_rate !== '30/1' ||
          Number(video.nb_frames) !== totalFrames || Number(meta.duration) !== totalFrames / fps ||
          streams.filter((stream: { codec_name: string }) => stream.codec_name === 'aac').length !== 1) {
          throw new Error('Production review video failed its frame, size or audio checks.');
        }
        const analysis = new AbortController();
        job.cancelSignal(() => analysis.abort());
        const { stderr } = await exec('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-threads', '1', '-i', path,
          '-filter_threads', '1', '-vf', 'blackdetect=d=0.15:pix_th=0.10,freezedetect=n=-55dB:d=1',
          '-af', 'silencedetect=n=-48dB:d=0.75', '-f', 'null', '-'],
        { signal: analysis.signal, timeout: 60_000, maxBuffer: 512 * 1024 });
        findings = inspectQualityLog(stderr, state.narrationSeconds ?? 0);
      }
      if (this.closed) throw new Error('The application is closing.');
      revalidate();
      if (this.current) await rm(this.current.folder, { recursive: true, force: true });
      const id = randomUUID();
      this.current = { id, folder, path, cacheKey, findings };
      folder = undefined;
      return { url: `y4-media://design/proof/${id}`, findings };
    } finally {
      clearTimeout(timeout);
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
      this.running = undefined;
    }
  }
}
