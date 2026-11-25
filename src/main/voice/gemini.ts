import { geminiTtsModel, type GeminiVoice } from '../../voice-contracts.ts';
import type { Metrics } from '../gemini.ts';

const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const maxWav = 6 * 1024 * 1024;
const maxResponse = 9 * 1024 * 1024;
const obj = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const items = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

export class SpeechFailure extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new SpeechFailure('EMPTY_RESPONSE', 'Gemini returned no speech response.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxResponse) throw new SpeechFailure('RESPONSE_TOO_LARGE', 'Gemini returned more audio than Voice Studio can process.');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown;
  } finally { await reader.cancel().catch(() => {}); }
}

function validNarrationPcm(wav: Buffer): boolean {
  let format = false;
  let audio = false;
  let offset = 12;
  for (let chunk = 0; offset + 8 <= wav.length && chunk < 128; chunk++) {
    const tag = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > wav.length) return false;
    if (tag === 'fmt ') {
      if (size < 16) return false;
      format = wav.readUInt16LE(start) === 1 && wav.readUInt16LE(start + 2) === 1 &&
        wav.readUInt32LE(start + 4) === 24_000 && wav.readUInt16LE(start + 14) === 16;
    } else if (tag === 'data') audio = size > 0 && size % 2 === 0;
    offset = start + size + size % 2;
  }
  return format && audio && offset === wav.length;
}

export function decodeGeminiSpeech(value: unknown): { wav: Buffer; metrics: Metrics } {
  const result = obj(value);
  if (result.status !== 'completed') throw new SpeechFailure('INCOMPLETE', 'Gemini did not complete speech generation.');
  const audio = items(result.steps).map(obj).filter(({ type }) => type === 'model_output')
    .flatMap(({ content }) => items(content).map(obj)).filter(({ type }) => type === 'audio');
  const part = audio.at(-1);
  const data = part?.data;
  if (!part || typeof data !== 'string' || !data.length) throw new SpeechFailure('NO_AUDIO', 'Gemini returned no narration audio.');
  if ((part.mime_type !== undefined && part.mime_type !== 'audio/wav') ||
      data.length > Math.ceil(maxWav / 3) * 4 || data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data)) {
    throw new SpeechFailure('INVALID_AUDIO', 'Gemini returned an unexpected audio format.');
  }
  const wav = Buffer.from(data, 'base64');
  if (wav.length < 44 || wav.length > maxWav || wav.toString('ascii', 0, 4) !== 'RIFF' ||
      wav.toString('ascii', 8, 12) !== 'WAVE' || wav.readUInt32LE(4) + 8 !== wav.length ||
      wav.toString('base64') !== data || !validNarrationPcm(wav)) {
    throw new SpeechFailure('INVALID_AUDIO', 'Gemini returned an invalid or incomplete WAV file.');
  }
  const usage = obj(result.usage);
  return { wav, metrics: { input: count(usage.total_input_tokens), output: count(usage.total_output_tokens),
    providerCached: count(usage.total_cached_tokens) } };
}

export async function requestGeminiSpeech(key: string, voice: GeminiVoice, text: string, style: string, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      model: geminiTtsModel, store: false, stream: false,
      input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
      response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice }] },
    }),
  });
  if (!response.ok) {
    // Classify quota failures from a bounded response without surfacing provider text or credentials.
    const detail = obj(obj(await readJson(response).catch(() => undefined)).error);
    const message = typeof detail.message === 'string' ? detail.message : '';
    const daily = /per.?day|daily|requestsperday|quota.?limit.{0,12}0\b/i.test(message);
    let retryMs = 0;
    const header = response.headers.get('retry-after');
    if (header && /^\d+$/.test(header)) retryMs = Number(header) * 1000;
    else if (header) retryMs = Date.parse(header) - Date.now();
    for (const entry of items(detail.details).map(obj)) {
      if (entry['@type'] !== 'type.googleapis.com/google.rpc.RetryInfo' || typeof entry.retryDelay !== 'string') continue;
      const delay = /^(\d+(?:\.\d+)?)s$/.exec(entry.retryDelay);
      if (delay) retryMs = Math.max(retryMs || 0, Number(delay[1]) * 1000);
    }
    throw Object.assign(new Error(daily ? 'daily quota' : ''), { status: response.status,
      retryMs: Number.isFinite(retryMs) ? Math.min(Math.max(0, retryMs), 24 * 60 * 60_000) : 0 });
  }
  return decodeGeminiSpeech(await readJson(response));
}
