import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const imageFormats = new Map([
  ['.jpg', 'jpeg_pipe'], ['.jpeg', 'jpeg_pipe'], ['.png', 'png_pipe'], ['.webp', 'webp_pipe'],
]);

export async function prepareImage(source: string, preview: string) {
  try {
    const format = imageFormats.get(extname(source));
    if (!format) throw new Error('Unsupported format');
    const input = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', format, '-f', format, '-max_pixels', '16777216'];
    const { stdout } = await exec('ffprobe', ['-v', 'error', ...input, '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,codec_name', '-of', 'json', source], { timeout: 15_000 });
    const stream = JSON.parse(stdout).streams?.[0];
    if (!stream || !Number.isInteger(stream.width) || !Number.isInteger(stream.height) ||
      stream.width < 16 || stream.height < 16 || stream.width > 4096 || stream.height > 4096) throw new Error('Unsupported dimensions');
    await exec('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-threads', '1', '-filter_threads', '1', ...input,
      '-i', source, '-map', '0:v:0', '-frames:v', '1', '-map_metadata', '-1', '-vf',
      'scale=854:854:force_original_aspect_ratio=decrease', '-c:v', 'png', '-threads', '1', '-update', '1', preview],
    { timeout: 20_000 });
    return { duration: 0, width: Number(stream.width), height: Number(stream.height), codec: String(stream.codec_name) };
  } catch {
    throw new Error('FFmpeg and FFprobe must be available. Choose a readable PNG, JPEG, or WebP up to 4096 pixels per side.');
  }
}
