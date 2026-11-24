import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const demuxers = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';
const input = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', demuxers];

export async function prepareVideo(source: string, preview: string) {
  try {
    const { stdout } = await exec('ffprobe', ['-v', 'error', ...input, '-select_streams', 'V:0',
      '-show_entries', 'stream=width,height,codec_name,duration:format=duration', '-of', 'json', source],
    { timeout: 15_000 });
    const parsed = JSON.parse(stdout);
    const stream = parsed.streams?.[0];
    const duration = Number(stream?.duration ?? parsed.format?.duration);
    if (!stream || !Number.isFinite(duration) || duration < 1 || duration > 120 ||
        !Number.isInteger(stream.width) || !Number.isInteger(stream.height) ||
        stream.width < 16 || stream.height < 16 || stream.width > 4096 || stream.height > 4096) {
      throw new Error('Unsupported metadata');
    }
    const { stdout: frames } = await exec('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', ...input,
      '-i', source, '-map', '0:V:0', '-an', '-t', '8', '-vf', 'fps=2,scale=64:48,format=gray',
      '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer', timeout: 20_000, maxBuffer: 100_000 });
    const frameSize = 64 * 48;
    let moving = false;
    for (let offset = frameSize; offset + frameSize <= frames.length; offset += frameSize) {
      let diff = 0;
      for (let index = 0; index < frameSize; index++) diff += Math.abs(frames[offset + index] - frames[offset - frameSize + index]);
      if (diff / frameSize > 0.8) { moving = true; break; }
    }
    if (!moving) throw new Error('STATIC');
    await exec('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-threads', '1', '-filter_threads', '1', ...input,
      '-i', source, '-map', '0:V:0', '-an', '-sn', '-dn', '-map_metadata', '-1', '-vf',
      'scale=854:854:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24',
      '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-crf', '25', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', preview], { timeout: 120_000 });
    return { duration, width: Number(stream.width), height: Number(stream.height), codec: String(stream.codec_name) };
  } catch (error) {
    if (error instanceof Error && error.message === 'STATIC') throw new Error('No meaningful motion was detected in the first eight seconds. Supply moving footage.');
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new Error('Installing FFmpeg and FFprobe is required to validate media.');
    }
    throw new Error('Use playable MP4, MOV, WebM, or MKV footage between 1 and 120 seconds at up to 4096 pixels per side.');
  }
}
