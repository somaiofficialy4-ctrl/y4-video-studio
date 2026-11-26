import { fontById, fontFile } from '../../typography/catalog.ts';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdtemp, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { dimensions, fps, type DesignState, type Format } from '../../design/contracts.ts';
import { walkthroughHtml } from '../../design/hyperframes.ts';
import type { LocalMedia } from './files.ts';

const exec = promisify(execFile);
const resolve = createRequire(__filename).resolve;

export async function renderHyperFrames({ state, files, format, from, frames, outroFrom, scale, browser, output, signal, fontDir, onProgress }: {
  state: DesignState; files: ReadonlyMap<string, LocalMedia>; format: Format;
  from: number; frames: number; outroFrom: number; scale: number; browser: string; fontDir: string; output: string; signal: AbortSignal; onProgress?: (progress: number) => void;
}) {
  const project = await mkdtemp(join(tmpdir(), 'y4-hyperframes-'));
  try {
    const ids = new Set(state.manifest.scenes.flatMap(({ clips }) => clips.filter((clip) =>
      clip.from < from + frames && clip.from + clip.frames > from).map(({ id }) => id)));
    ids.add('logo');
    const assets = new Map<string, string>();
    const disk = await statfs(project);
    let bytes = 0;
    for (const id of ids) {
      signal.throwIfAborted();
      const file = files.get(id);
      if (!file) continue;
      const size = await stat(file.path);
      bytes += size.size;
      if (bytes > 2 * 1024 ** 3 || disk.bsize * disk.bavail - bytes < 512 * 1024 ** 2) {
        throw new Error('HyperFrames staging exceeds the local disk budget.');
      }
      const extension = extname(file.path).toLowerCase();
      const name = `asset-${assets.size}${/^\.[a-z0-9]{1,6}$/.test(extension) ? extension : '.mp4'}`;
      await copyFile(file.path, join(project, name), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      assets.set(id, name);
    }
    const selectedFonts = new Map<string, string>();
    const html = walkthroughHtml({
      manifest: state.manifest, settings: state.settings, format, from, frames, outroFrom, scale, asset: (id) => assets.get(id),
      fontAsset: (id) => {
        const imported = state.manifest.importedFonts?.find((font) => font.id === id);
        if (imported) {
          const file = files.get(id);
          if (!file) throw new Error('Imported font is unavailable.');
          const name = `${id}.${imported.extension}`;
          selectedFonts.set(name, file.path);
          return name;
        }
        if (!fontById.has(id)) throw new Error('Unknown typography asset.');
        const file = fontFile(id);
        selectedFonts.set(file, join(fontDir, file));
        return file;
      },
    });
    for (const [file, source] of selectedFonts) await copyFile(source, join(project, file), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    await writeFile(join(project, 'index.html'), html);
    await runHyperFramesProject(project, browser, output, signal, scale === 1, onProgress);
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,avg_frame_rate,nb_frames', '-of', 'json', output], { signal, timeout: 10_000 });
    const [video] = JSON.parse(stdout).streams;
    const { width, height } = dimensions[format];
    if (video?.width !== width * scale || video?.height !== height * scale ||
        video?.avg_frame_rate !== `${fps}/1` || Number(video?.nb_frames) !== frames) {
      throw new Error('HyperFrames returned an unexpected frame count, frame rate, or size.');
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}

export async function runHyperFramesProject(project: string, browser: string, output: string, signal: AbortSignal, native: boolean,
  onProgress?: (progress: number) => void) {
  let cli: string;
  try {
    cli = join(dirname(resolve('hyperframes/package.json')), 'bin', 'hyperframes.mjs');
    await access(cli, constants.R_OK);
  } catch { throw new Error('HyperFrames CLI is unavailable. Restore the pinned project dependencies.'); }

  // Only the local project, bundled runtime and staged media are visible to the composition.
  // Do not propagate provider credentials or CLI settings from the parent process.
  const env = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    LANG: 'C.UTF-8',
    ELECTRON_RUN_AS_NODE: '1',
    HYPERFRAMES_NO_TELEMETRY: '1',
    DO_NOT_TRACK: '1',
    HYPERFRAMES_CHROME_SANDBOX: '1',
    HYPERFRAMES_BROWSER_PATH: browser,
    PRODUCER_HEADLESS_SHELL_PATH: browser,
    PRODUCER_RESTRICT_PAGE_NETWORK: '1',
    HYPERFRAMES_CONFIG_DIR: join(project, 'config'),
  };
  try {
    const render = exec(process.execPath, [cli, 'render', project, '--output', output, '--fps', String(fps),
      '--workers', '1', '--low-memory-mode', '--no-browser-gpu', '--no-best-effort', '--no-wait',
      '--refuse-outside-files', '--strict', '--sdr', '--frames-cache-dir', 'off',
      '--quality', native ? 'looks' : 'draft', ...(onProgress ? [] : ['--quiet'])], {
      cwd: project, env, signal, maxBuffer: 4 * 1024 * 1024,
    });
    const lines = onProgress && render.child.stdout ? createInterface({ input: render.child.stdout }) : undefined;
    lines?.on('line', (line) => {
      const match = /^@hf-progress .*"pct":([0-9]{1,3})\}$/.exec(line);
      if (match) onProgress?.(Math.min(100, Number(match[1])) / 100);
    });
    try { await render; } finally { lines?.close(); }
  } catch {
    if (signal.aborted) throw new Error('HyperFrames rendering was cancelled.');
    throw new Error('HyperFrames could not render with the local sandboxed Chrome and FFmpeg.');
  }
}
