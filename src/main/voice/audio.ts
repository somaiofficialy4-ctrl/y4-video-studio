import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { maximumTempo, minimumTempo, muuse, narrationLimit, narrationMinimum, type TempoRequest } from '../../voice-contracts.ts';
import type { VoiceCheck } from '../../voice-contracts.ts';

const exec = promisify(execFile);
export interface VoiceAudio {
  synthesize(input: string, output: string, rate: number, signal: AbortSignal): Promise<void>;
  process(raw: string, wav: string, mp3: string, signal: AbortSignal, format?: 'mp3' | 'wav'): Promise<number>;
  check(): Promise<VoiceCheck>;
}

export function edgeExecutable(appPath: string): string {
  const local = join(appPath, '.voice-venv', 'bin', 'edge-tts');
  return existsSync(local) ? local : 'edge-tts';
}

function command(program: string, args: string[], timeout: number, signal?: AbortSignal) {
  return exec(program, args, { timeout, signal, maxBuffer: 512 * 1024, windowsHide: true });
}

function edgeFailure(error: unknown): Error {
  if (!error || typeof error !== 'object') return new Error('Edge TTS failed to synthesize audio.');
  const detail = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
  if ('code' in error && error.code === 'ENOENT') return new Error('Edge TTS is missing. Install the project-local voice dependency or place edge-tts on PATH.');
  if ('killed' in error && error.killed) return new Error('Edge TTS timed out while waiting for Microsoft. Try again later.');
  if (/\b429\b/.test(detail)) return new Error('Edge TTS is rate limiting requests. Wait before retrying.');
  if (/\b(?:401|403)\b/.test(detail)) return new Error('Microsoft refused Edge TTS access. The online voice may be unavailable from this connection.');
  if (/ClientConnector|Name or service not known|Temporary failure|certificate|network|timed out/i.test(detail)) {
    return new Error('Could not reach Edge TTS. Check network access to Microsoft and try again.');
  }
  if (/NoAudioReceived|no audio/i.test(detail)) return new Error('Edge TTS returned no audio for Muuse Neural.');
  return new Error('Edge TTS could not synthesize Muuse Neural. Check voice availability or retry later.');
}

export async function inspectDuration(wav: string, signal?: AbortSignal): Promise<number> {
  const { stdout } = await command('ffprobe', ['-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_type,duration', '-of', 'csv=p=0', wav], 10_000, signal);
  const [type, value] = stdout.trim().split(',');
  const duration = Number(value);
  if (type !== 'audio' || !Number.isFinite(duration) || duration <= 0) throw new Error('FFprobe found no measurable narration audio.');
  return duration;
}

export function edgeAudio(appPath: string): VoiceAudio {
  const edge = edgeExecutable(appPath);
  return {
    async synthesize(input, output, rate, signal) {
      try {
        await command(edge, ['--voice', muuse, `--rate=${rate >= 0 ? '+' : ''}${rate}%`,
          '--file', input, '--write-media', output], 90_000, signal);
      } catch (error) {
        signal.throwIfAborted();
        throw edgeFailure(error);
      }
    },
    async process(raw, wav, mp3, signal, format = 'mp3') {
      try {
        const options = ['-nostdin', '-v', 'error', '-n', '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'file,pipe'];
        await command('ffmpeg', [...options, '-f', format, '-i', raw, '-map', '0:a:0', '-vn', '-af',
          'loudnorm=I=-16:TP=-2.5:LRA=11,alimiter=limit=0.84:level=disabled:latency=1',
          '-map_metadata', '-1', '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', wav], 45_000, signal);
        await command('ffmpeg', [...options, '-f', 'wav', '-i', wav, '-map', '0:a:0', '-map_metadata', '-1',
          '-c:a', 'libmp3lame', '-b:a', '128k', mp3], 30_000, signal);
        return await inspectDuration(wav, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
          throw new Error('FFmpeg or FFprobe is missing. Check System Health.');
        }
        throw new Error('FFmpeg could not normalize or measure the generated narration.');
      }
    },
    async check() {
      const installed = (program: string) => command(program, ['-version'], 4000).then(() => true, () => false);
      const [ffmpeg, ffprobe, voices] = await Promise.all([
        installed('ffmpeg'), installed('ffprobe'),
        command(edge, ['--list-voices'], 25_000).then(({ stdout }) => ({
          available: stdout.split(/\r?\n/).some((line) => line.trim().split(/\s+/)[0] === muuse),
          message: 'Voice catalog reached.',
        }), (error: unknown) => ({ available: false, message: edgeFailure(error).message })),
      ]);
      return { voice: muuse, ffmpeg, ffprobe, available: voices.available,
        message: voices.available ? 'Muuse Neural is listed in the live Edge catalog.' :
          voices.message === 'Voice catalog reached.' ? 'Muuse Neural was not listed in the live Edge catalog.' : voices.message };
    },
  };
}

export async function adjustTempo(source: string, wav: string, mp3: string, request: Pick<TempoRequest, 'mode' | 'value'>, signal: AbortSignal) {
  const options = ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'file,pipe'];
  try {
    const originalDuration = await inspectDuration(source, signal);
    const target = request.mode === 'target' ? request.value : null;
    const expected = target ?? originalDuration / request.value;
    let speed = target === null ? request.value : originalDuration / target;
    if (!Number.isFinite(speed) || speed < minimumTempo || speed > maximumTempo || expected < 1 || expected > 240) {
      throw new RangeError('Choose a speed from 0.75× to 1.25× and a resulting duration from 1 to 240 seconds.');
    }
    // Atempo uses overlapping windows, so the measured length differs slightly from the ratio.
    // For target mode, fit the measured output from the original with bounded corrective passes.
    const inProductionWindow = target !== null && target >= narrationMinimum && target <= narrationLimit;
    const aim = inProductionWindow ? Math.max(narrationMinimum + .012, Math.min(target, narrationLimit - .012)) : expected;
    let duration = 0;
    for (let pass = 0; pass < 3; pass++) {
      await command('ffmpeg', [...options, '-y', '-f', 'wav', '-i', source, '-map', '0:a:0', '-map_metadata', '-1',
        '-af', `atempo=${speed.toFixed(9)}`, '-c:a', 'pcm_s16le', wav], 45_000, signal);
      duration = await inspectDuration(wav, signal);
      if (target === null || (Math.abs(duration - target) <= .04 &&
          (!inProductionWindow || (duration >= narrationMinimum && duration <= narrationLimit)))) break;
      speed = Math.max(minimumTempo, Math.min(maximumTempo, speed * duration / aim));
      if (pass === 2) throw new RangeError('FFmpeg could not reach that target within 0.04 seconds. Try a nearby duration.');
    }
    await command('ffmpeg', [...options, '-n', '-f', 'wav', '-i', wav, '-map', '0:a:0', '-map_metadata', '-1',
      '-c:a', 'libmp3lame', '-b:a', '128k', mp3], 30_000, signal);
    return { originalDuration, duration, speed, target };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof RangeError) throw error;
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw new Error('FFmpeg or FFprobe is missing. Check System Health.');
    throw new Error('FFmpeg could not adjust or verify this narration. Check the source WAV and available disk space.');
  }
}
