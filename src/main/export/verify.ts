import { execFile } from 'node:child_process';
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
      audioSeconds < 57.95 || audioSeconds > duration ||
      (narrationSeconds !== undefined && Math.abs(audioSeconds - narrationSeconds) > 0.05)) {
    throw new Error(`The ${orientation} master failed the approved narration duration or AAC check.`);
  }
}

export async function verifyMaster(path: string, orientation: Format, signal: AbortSignal, narrationSeconds?: number) {
  let output: string;
  try {
    const result = await exec('ffprobe', ['-v', 'error', '-threads', '1', '-protocol_whitelist', 'file,pipe', '-count_frames',
      '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,avg_frame_rate,r_frame_rate,nb_read_frames,duration,start_time:format=format_name,duration',
      '-of', 'json', path], { signal, timeout: 180_000 });
    if (result.stderr.trim()) throw new Error('Decode errors');
    output = result.stdout;
  } catch {
    signal.throwIfAborted();
    throw new Error(`FFprobe could not decode and validate the ${orientation} master. Check the local FFmpeg installation.`);
  }
  checkMaster(JSON.parse(output), orientation, narrationSeconds);
}
