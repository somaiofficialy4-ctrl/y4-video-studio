import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Page } from 'playwright-core';

const fps = 30;
const maxFrames = 12 * fps;
const maxBytes = 48 * 1024 * 1024;
const exec = promisify(execFile);

export async function captureFrames(page: Page, size: { width: number; height: number }, action: () => Promise<void>) {
  const session = await page.context().newCDPSession(page);
  const frames = new Map<number, Buffer>();
  let start: number | undefined;
  let bytes = 0;
  let exceeded = false;
  let last = 0;
  session.on('Page.screencastFrame', ({ data, sessionId }) => {
    void session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (exceeded) return;
    const now = performance.now();
    start ??= now;
    const index = Math.round((now - start) * fps / 1000);
    if (index >= maxFrames) return;
    const prior = frames.get(index);
    const frame = Buffer.from(data, 'base64');
    bytes += frame.length - (prior?.length ?? 0);
    if (bytes > maxBytes) { exceeded = true; return; }
    frames.set(index, frame);
    last = Math.max(last, index);
  });
  let end = 0;
  try {
    await session.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 });
    for (let attempt = 0; !frames.size && attempt < 40; attempt++) await delay(50);
    if (!frames.size) throw new Error('Chrome did not produce a recording frame.');
    const started = performance.now();
    await action();
    end = Math.max(last + 1, Math.round((performance.now() - started) * fps / 1000));
  } finally {
    await session.send('Page.stopScreencast').catch(() => undefined);
    await session.detach().catch(() => undefined);
  }
  if (exceeded) throw new Error('The website recording exceeded its frame memory budget.');
  const first = frames.get(0);
  if (!first || ![...frames.values()].some((frame) => !frame.equals(first))) {
    throw new Error('Chrome did not capture moving frames. Choose a scrollable page or a public demonstration tab.');
  }
  return { frames, count: Math.min(maxFrames, end) };
}

export async function encodeCapture(path: string, size: { width: number; height: number },
  { frames, count }: Awaited<ReturnType<typeof captureFrames>>, signal?: AbortSignal) {
  function* timeline() {
    let frame = frames.get(0)!;
    for (let i = 0; i < count; i++) {
      frame = frames.get(i) ?? frame;
      yield frame;
    }
  }
  const encoder = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-threads', '1', '-f', 'image2pipe',
    '-framerate', String(fps), '-c:v', 'mjpeg', '-i', 'pipe:0', '-an', '-filter_threads', '1',
    '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-crf', '21', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', path], { stdio: ['pipe', 'ignore', 'ignore'], timeout: 90_000, signal });
  const [exit] = await Promise.all([once(encoder, 'close'), pipeline(Readable.from(timeline()), encoder.stdin)]);
  if (exit[0] !== 0) throw new Error('FFmpeg could not encode the website recording.');
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,r_frame_rate', '-of', 'json', path], { timeout: 10_000, signal });
  const stream = JSON.parse(stdout).streams?.[0];
  if (stream?.width !== size.width || stream.height !== size.height || stream.r_frame_rate !== '30/1') {
    throw new Error('Chrome did not capture the requested Full HD dimensions at 30 FPS.');
  }
}
