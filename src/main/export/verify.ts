import { narrationLimit, narrationMinimum } from '../../voice-contracts.ts';
import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dimensions, fps, totalFrames, type Format } from '../../design/contracts.ts';

const exec = promisify(execFile);
type Stream = {
  codec_type: string;
  codec_name: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  nb_read_frames?: string;
  duration?: string;
  start_time?: string;
};

export function checkMaster(metadata: { streams: Stream[]; format: { format_name: string; duration: string } },
  orientation: Format, narrationSeconds?: number) {
  const { streams, format } = metadata;
  const video = streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const size = dimensions[orientation];
  const duration = totalFrames / fps;
  // FFprobe labels full-range H.264 4:2:0 as yuvj420p. Keep the encoder's color range.
  const compatiblePixels = video?.pix_fmt === 'yuv420p' || video?.pix_fmt === 'yuvj420p';
  if (!format.format_name.split(',').includes('mp4') || streams.length !== 2 || video?.codec_name !== 'h264' ||
      !compatiblePixels || video.width !== size.width || video.height !== size.height ||
      video.avg_frame_rate !== `${fps}/1` || video.r_frame_rate !== `${fps}/1` || Number(video.nb_read_frames) !== totalFrames ||
      Number(video.start_time) !== 0 || Number(video.duration) !== duration || Number(format.duration) !== duration) {
    throw new Error(`The ${orientation} master failed the MP4 video size, codec, frame-count or duration check.`);
  }
  const audioSeconds = Number(audio?.duration);
  if (audio?.codec_name !== 'aac' || Number(audio.start_time) !== 0 || !Number.isFinite(audioSeconds) ||
      audioSeconds < narrationMinimum || audioSeconds > narrationLimit ||
      (narrationSeconds !== undefined && Math.abs(audioSeconds - narrationSeconds) > 0.05)) {
    throw new Error(`The ${orientation} master failed the approved narration duration or AAC check.`);
  }
}

async function fastStart(path: string) {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const data = Buffer.alloc(16);
    for (let offset = 0, atom = 0; offset < size && atom < 64; atom++) {
      const { bytesRead } = await handle.read(data, 0, data.length, offset);
      if (bytesRead < 8) return false;
      const type = data.toString('ascii', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      const length = data.readUInt32BE(0);
      const step = length === 1 && bytesRead === 16 ? Number(data.readBigUInt64BE(8)) : length;
      if (!Number.isSafeInteger(step) || step < 8) return false;
      offset += step;
    }
    return false;
  } finally { await handle.close(); }
}

export function checkPresentation(frames: { best_effort_timestamp_time?: string; key_frame?: number }[], orientation: Format) {
  if (frames.length !== totalFrames || frames[0]?.key_frame !== 1 ||
      frames.some((frame, index) => !Number.isFinite(Number(frame.best_effort_timestamp_time)) ||
        Math.abs(Number(frame.best_effort_timestamp_time) - index / fps) > 0.000001)) {
    throw new Error(`The ${orientation} master has irregular presentation timestamps or no opening keyframe.`);
  }
}

export async function verifyMaster(path: string, orientation: Format, signal: AbortSignal, narrationSeconds?: number) {
  let output: string;
  try {
    const result = await exec('ffprobe', ['-v', 'error', '-threads', '1', '-protocol_whitelist', 'file,pipe', '-count_frames', '-show_frames',
      '-show_entries', 'frame=media_type,best_effort_timestamp_time,key_frame:stream=codec_type,codec_name,pix_fmt,width,height,avg_frame_rate,r_frame_rate,nb_read_frames,duration,start_time:format=format_name,duration',
      '-of', 'json', path], { signal, timeout: 180_000, maxBuffer: 2 * 1024 * 1024 });
    if (result.stderr.trim()) throw new Error('Decode errors');
    output = result.stdout;
  } catch {
    signal.throwIfAborted();
    throw new Error(`FFprobe could not decode and validate the ${orientation} master. Check the local FFmpeg installation.`);
  }
  const metadata = JSON.parse(output);
  checkMaster(metadata, orientation, narrationSeconds);
  if (!metadata.streams.some((stream: Stream) => stream.codec_type === 'video' && stream.pix_fmt === 'yuv420p')) {
    throw new Error(`The ${orientation} master failed the limited-range yuv420p compatibility check.`);
  }
  // Audio frame records omit dimensions but have a media type in ffprobe's frame list.
  checkPresentation(metadata.frames.filter((frame: { media_type: string }) => frame.media_type === 'video'), orientation);
  if (!await fastStart(path)) throw new Error(`The ${orientation} master is missing its fast-start MP4 index.`);
}
