import { execFile } from 'node:child_process';
import { readFile, statfs } from 'node:fs/promises';
import { arch, availableParallelism, cpus, freemem, platform, totalmem } from 'node:os';
import { promisify } from 'node:util';
import type { Health } from '../contracts.ts';

const run = promisify(execFile);
const tools = [
  ['FFmpeg', 'ffmpeg', '-version'],
  ['FFprobe', 'ffprobe', '-version'],
  ['Git', 'git', '--version'],
  ['Python', 'python3', '--version'],
  ['yt-dlp', 'yt-dlp', '--version'],
  ['Edge TTS', 'edge-tts', '--version'],
] as const;

export async function inspectSystem(path: string): Promise<Health> {
  const disk = await statfs(path);
  const swap = readFile('/proc/meminfo', 'utf8').then((info) => {
    const match = /^SwapTotal:\s+(\d+) kB$/m.exec(info);
    return match ? Number(match[1]) * 1024 : null;
  }).catch(() => null);
  const dependencies: Health['dependencies'] = [
    { name: 'Electron', version: process.versions.electron ?? null, requiredLater: false },
    { name: 'Embedded Node.js', version: process.versions.node, requiredLater: false },
    { name: 'SQLite', version: process.versions.sqlite ?? null, requiredLater: false },
  ];
  for (const [name, executable, flag] of tools) {
    let version = null;
    try {
      const { stdout, stderr } = await run(executable, [flag], { timeout: 1800, maxBuffer: 8192 });
      version = (stdout || stderr).trim().split('\n')[0] || null;
    } catch {
      // An unavailable command is reported in the health UI.
    }
    dependencies.push({ name, version, requiredLater: true });
  }
  return {
    platform: `${platform()} · ${arch()}`, cpu: cpus()[0]?.model ?? 'Unknown',
    logicalCpus: availableParallelism(), totalMemory: totalmem(), freeMemory: freemem(),
    swap: await swap, freeStorage: disk.bavail * disk.bsize, dependencies,
  };
}
