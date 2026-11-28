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

// A model-catalog check has a separate timeout and does not run speech inference.
export const speechTimeoutMs = { sample: 80_000, narration: 180_000 };

export function speechDeadline(sample: boolean, configured = process.env.Y4_GEMINI_NARRATION_TIMEOUT_MS): number {
  if (sample) return speechTimeoutMs.sample;
  const requested = Number(configured);
  return Number.isInteger(requested) && requested >= 90_000 && requested <= 300_000
    ? requested : speechTimeoutMs.narration;
}

function transportCodes(error: unknown, depth = 0): string[] {
  if (!error || typeof error !== 'object' || depth >= 4) return [];
  const { code, cause } = error as NodeJS.ErrnoException;
  const causes = error instanceof AggregateError ? error.errors.slice(0, 4) : [];
  return [typeof code === 'string' ? code : '', ...transportCodes(cause, depth + 1),
    ...causes.flatMap((cause) => transportCodes(cause, depth + 1))];
}

function speechTransportFailure(error: unknown, phase: 'request' | 'response'): SpeechFailure {
  const codes = transportCodes(error);
  if (codes.some((code) => ['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL'].includes(code))) {
    return new SpeechFailure('DNS', 'Could not resolve the Gemini API hostname. Check DNS or VPN settings before retrying.');
  }
  if (codes.some((code) => /^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_)/.test(code))) {
    return new SpeechFailure('TLS', 'Could not establish a trusted TLS connection to Gemini. Check system time, certificates, and any HTTPS proxy.');
  }
  if (codes.includes('UND_ERR_CONNECT_TIMEOUT')) {
    return new SpeechFailure('CONNECT_TIMEOUT', 'The connection to Gemini timed out before speech generation. Check the network or proxy before retrying.');
  }
  if (phase === 'response' && codes.some((code) => code === 'UND_ERR_BODY_TIMEOUT' || code === 'ETIMEDOUT')) {
    return new SpeechFailure('RESPONSE_TIMEOUT', 'Gemini responded, but the audio download timed out. Check Gemini usage before retrying.');
  }
  if (phase === 'response') {
    return new SpeechFailure('RESPONSE_INTERRUPTED', 'Gemini responded, but the audio download was interrupted. Check the connection and Gemini usage before retrying.');
  }
  if (codes.some((code) => ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(code))) {
    return new SpeechFailure('CONNECTION_CLOSED', 'The connection closed before Gemini returned speech. Check Gemini usage before retrying.');
  }
  if (codes.some((code) => ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT'].includes(code))) {
    return new SpeechFailure('TRANSPORT_TIMEOUT', 'The network timed out while waiting for Gemini speech. Check Gemini usage before retrying.');
  }
  return new SpeechFailure('NETWORK', 'Could not establish or complete the Gemini speech connection. Check network and proxy settings before retrying.');
}

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new SpeechFailure('EMPTY_RESPONSE', 'Gemini returned no speech response.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read().catch((error: unknown) => {
        throw speechTransportFailure(error, 'response');
      });
      if (done) break;
      size += value.length;
      if (size > maxResponse) throw new SpeechFailure('RESPONSE_TOO_LARGE', 'Gemini returned more audio than Voice Studio can process.');
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown; }
    catch { throw new SpeechFailure('PROVIDER_RESPONSE', 'Gemini returned an unreadable speech response. Check Gemini usage before retrying.'); }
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
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    throw speechTransportFailure(error, 'request');
  });
  if (!response.ok) {
    // Classify quota failures from a bounded response without surfacing provider text or credentials.
    const detail = obj(obj(await readJson(response).catch(() => undefined)).error);
    const message = typeof detail.message === 'string' ? detail.message : '';
    signal.throwIfAborted();
    const quotaEvidence = [message, ...items(detail.details).map(obj).flatMap(({ violations }) =>
      items(violations).map(obj).flatMap(({ quotaId, quotaMetric }) => [quotaId, quotaMetric]))]
      .filter((value): value is string => typeof value === 'string').join(' ');
    const daily = /per.?day|daily|requestsperday|quota.?limit.{0,12}0\b/i.test(quotaEvidence);
    const invalidKey = /API_KEY_INVALID|API key not valid|API_KEY_EXPIRED/i.test(message) ||
      items(detail.details).map(obj).some(({ reason }) => reason === 'API_KEY_INVALID' || reason === 'API_KEY_EXPIRED');
    let retryMs = 0;
    const header = response.headers.get('retry-after');
    if (header && /^\d+$/.test(header)) retryMs = Number(header) * 1000;
    else if (header) retryMs = Date.parse(header) - Date.now();
    for (const entry of items(detail.details).map(obj)) {
      if (entry['@type'] !== 'type.googleapis.com/google.rpc.RetryInfo' || typeof entry.retryDelay !== 'string') continue;
      const delay = /^(\d+(?:\.\d+)?)s$/.exec(entry.retryDelay);
      if (delay) retryMs = Math.max(retryMs || 0, Number(delay[1]) * 1000);
    }
    throw Object.assign(new Error(daily ? 'daily quota' : invalidKey ? 'API_KEY_INVALID' : ''), { status: response.status,
      retryMs: Number.isFinite(retryMs) ? Math.min(Math.max(0, retryMs), 24 * 60 * 60_000) : 0 });
  }
  return decodeGeminiSpeech(await readJson(response));
}
