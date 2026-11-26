import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { AiService } from '../src/main/ai-service.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import { edgeAudio, type VoiceAudio } from '../src/main/voice/audio.ts';
import { decodeGeminiSpeech } from '../src/main/voice/gemini.ts';
import { MediaService } from '../src/main/media/service.ts';
import { sequenceStoryboard } from '../src/design/planning.ts';
import { defaultGeminiVoice, geminiTtsModel, muuse } from '../src/voice-contracts.ts';

function fixtureWav(seconds: number) {
  const sampleRate = 24_000;
  const samples = seconds * sampleRate;
  const wav = Buffer.alloc(44 + 2 * samples);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 440 * i / sampleRate)), 44 + i * 2);
  return wav;
}

const fixtureResponse = (wav: Buffer, status = 'completed', type = 'audio/wav') => ({
  status, steps: [{ type: 'model_output', content: [{ type: 'audio', mime_type: type, data: wav.toString('base64') }] }],
  usage: { total_input_tokens: 34, total_output_tokens: 150 },
});
const key = 'fixture-voice-secret-do-not-log';
const flags = { confirmedFree: true, model: '', dailyLimit: 4, minuteLimit: 4 };

function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'y4-gemini-tts-'));
  const path = join(folder, 'studio.sqlite');
  const db = new StudioDatabase(path);
  const project = db.create({ title: 'Gemini voice', notes: '', category: 'AI' }).id;
  const revision = new ResearchData(db.db).addVersion(project, 0, {
    narration: { hook: 'Ma ogtahay sida da’da qalabku isu beddesho?', body: 'Waxaan eegaynaa Google Gemini iyo API.',
      close: 'La wadaag saaxiibbadaa.' }, citations: { hook: [], body: [], close: [] }, onScreen: 'Follow Me',
  }, 'approved', 'review').revision;
  let now = new Date('2026-11-25T10:00:00Z').getTime();
  const ai = new AiService(db, { secure: () => true, exists: () => true, read: () => key }, {
    models: async () => [], stream: () => { throw new Error('Text transport must not be used for speech.'); },
  }, () => now);
  return { folder, path, db, project, revision, ai, advance: (milliseconds: number) => { now += milliseconds; }, now: () => now };
}

test('Gemini WAV parsing rejects malformed, incomplete, and unsupported audio', () => {
  const wav = fixtureWav(2);
  assert.deepEqual(decodeGeminiSpeech(fixtureResponse(wav)).wav, wav);
  assert.throws(() => decodeGeminiSpeech(fixtureResponse(wav, 'failed')), /did not complete/);
  assert.throws(() => decodeGeminiSpeech(fixtureResponse(wav, 'completed', 'audio/l16')), /format/);
  assert.throws(() => decodeGeminiSpeech(fixtureResponse(wav.subarray(0, wav.length - 3))), /invalid or incomplete WAV/);
  const bad = fixtureWav(2);
  bad.writeUInt32LE(48_000, 24);
  assert.throws(() => decodeGeminiSpeech(fixtureResponse(bad)), /invalid or incomplete WAV/);
});

test('Gemini speech shares the free-tier gate, tracks calls, pauses on 429, and sends no retry', async (t) => {
  const f = setup();
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; f.db.close(); rmSync(f.folder, { force: true, recursive: true }); });
  const requests: unknown[] = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(new Headers(options?.headers).get('x-goog-api-key'), key);
    assert.equal(options?.redirect, 'error');
    const body = JSON.parse(String(options?.body));
    requests.push(body);
    assert.equal(body.model, geminiTtsModel);
    assert.equal(body.store, false);
    assert.equal(body.stream, false);
    assert.deepEqual(body.generation_config, { speech_config: [{ voice: 'Charon' }] });
    assert.deepEqual(body.input[0].content[0], { type: 'text', text: 'Ma ogtahay da’da?',
      annotations: [{ type: 'speech_metadata', style: 'Read conversationally' }] });
    if (requests.length === 2) return Response.json({ error: { message: 'rate limited' } },
      { status: 429, headers: { 'Retry-After': '180' } });
    return Response.json(fixtureResponse(fixtureWav(2)));
  };
  const call = () => f.ai.synthesizeSpeech('Charon', 'Ma ogtahay da’da?', 'Read conversationally', true, new AbortController().signal);
  await assert.rejects(call(), /no paid billing/);
  assert.equal(requests.length, 0);
  f.ai.configure(flags);
  await assert.rejects(f.ai.synthesizeSpeech('Charon', key, '', true, new AbortController().signal), /Remove the API key/);
  assert.equal((await call()).length, fixtureWav(2).length);
  await assert.rejects(call(), /rate-limited/);
  assert.equal(requests.length, 2);
  f.advance(60_001);
  await assert.rejects(call(), /paused/);
  f.advance(120_000);
  f.ai.configure({ ...flags, dailyLimit: 2 });
  await assert.rejects(call(), /daily request limit/);
  assert.equal(requests.length, 2);
  const usage = f.ai.data.usage(f.now());
  assert.equal(usage.ttsRequests, 2);
  assert.equal(usage.history[0].kind, 'tts-test');
  assert.equal(usage.history[0].diagnostic, 'RATE_LIMIT · HTTP 429');
  assert.equal(usage.history[1].output, 150);
  assert.equal(JSON.stringify(usage).includes(key), false);
});

test('Gemini auditions, cache, MP3/WAV, reopening, provider failure and storyboard approval interoperate', async (t) => {
  const f = setup();
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; f.db.close(); rmSync(f.folder, { force: true, recursive: true }); });
  f.ai.configure(flags);
  let requests = 0;
  let edgeRequests = 0;
  globalThis.fetch = async (_url, options) => {
    requests++;
    const { text, annotations } = JSON.parse(String(options?.body)).input[0].content[0];
    assert.match(text, /^Ma ogtahay/);
    assert.match(text, /da’da/);
    assert.match(text, /Google Gemini/);
    assert.match(annotations[0].style, /pronounce GitHub/i);
    if (requests === 3) return Response.json({ error: { message: key } }, { status: 404 });
    return Response.json(fixtureResponse(fixtureWav(requests === 1 ? 6 : 59)));
  };
  const audio: VoiceAudio = { ...edgeAudio(''), async synthesize(_input, output) {
    edgeRequests++;
    // Existing Edge path uses MP3. Use the real Gemini WAV processor for Gemini and a fixture for Edge.
    writeFileSync(output, 'muuse');
  }, async process(raw, wav, mp3, signal, format) {
    if (format === 'wav') return edgeAudio('').process(raw, wav, mp3, signal, format);
    writeFileSync(wav, 'muuse-wav'); writeFileSync(mp3, 'muuse-mp3'); return 59;
  } };
  const voice = new VoiceService(f.db, join(f.folder, 'audio'), audio, f.ai);
  const media = new MediaService(f.db, join(f.folder, 'media'), async () => { throw new Error('Unexpected recording.'); },
    async (_source, preview) => {
      writeFileSync(preview, 'preview');
      return { duration: 60, width: 640, height: 360, codec: 'h264' };
    });
  const options = { project: f.project, scriptRevision: f.revision, forceReview: false, provider: 'gemini' as const };
  const settings = { ...defaultGeminiVoice, style: 'Warm', pronunciation: 'Pronounce GitHub in English' };
  const edge = await voice.generate(f.project, f.revision, false);
  assert.equal(edge.voice, muuse);
  voice.review(f.project, edge.id, 'approved');
  media.plan(f.project);
  const source = join(f.folder, 'clip.mp4');
  writeFileSync(source, 'fixture clip');
  const asset = await media.importVideo(f.project, source, 'Local fixture video', null, 'Test owner');
  media.review(f.project, asset.id, true, '');
  media.assign({ project: f.project, voice: edge.id, scene: 0, assets: [asset.id] });
  await assert.rejects(voice.generateSelected({ ...options, confirmed: true }), /approve a Gemini test/);
  const sample = await voice.sample(f.project, 'gemini', settings);
  assert.ok(Math.abs(sample.duration - 6) < 0.02);
  assert.ok(voice.sampleBytes(f.project, sample.id).byteLength > 1000);
  assert.throws(() => voice.review(f.project, sample.id, 'approved'), /not be found/);
  assert.equal((await voice.sample(f.project, 'gemini', settings)).id, sample.id);
  assert.equal(requests, 1);
  assert.deepEqual(voice.reviewSample(f.project, sample.id, true).preferredGemini, settings);
  await assert.rejects(voice.generateSelected(options), /Explicitly approve/);
  const take = await voice.generateSelected({ ...options, confirmed: true });
  assert.equal(take.provider, 'gemini');
  assert.equal(take.model, geminiTtsModel);
  assert.ok(Math.abs(take.duration - 59) < 0.02);
  assert.equal((await voice.generateSelected({ ...options, confirmed: true })).id, take.id);
  assert.equal(media.state(f.project).voice, edge.id);
  voice.review(f.project, take.id, 'approved');
  assert.equal(media.state(f.project).voice, take.id);
  assert.equal(media.state(f.project).scenes.length, 0);
  assert.equal(sequenceStoryboard(media.plan(f.project)).narrationFrames, 1770);
  assert.match(voice.approvedFile(f.project, take.id), /voice\.wav$/);
  assert.ok(voice.bytes(f.project, take.id, 'mp3').byteLength > 1000);
  await assert.rejects(voice.generateSelected({ ...options, confirmed: true, fresh: true }), /unavailable for this project/);
  assert.equal(edgeRequests, 1);
  assert.equal(requests, 3);
  assert.equal(voice.state(f.project).versions.find(({ id }) => id === take.id)?.status, 'approved');
  const fallback = await voice.generateSelected({ ...options, provider: 'edge' });
  assert.equal(fallback.id, edge.id);
  assert.equal(requests, 3);
  assert.equal(media.state(f.project).voice, take.id);
  const reopened = new StudioDatabase(f.path);
  try {
    const restored = new VoiceService(reopened, join(f.folder, 'audio'), audio);
    assert.deepEqual(restored.state(f.project).preferredGemini, settings);
    assert.equal(restored.state(f.project).versions.find(({ id }) => id === take.id)?.status, 'approved');
  } finally { reopened.close(); }
  voice.review(f.project, edge.id, 'approved');
  assert.equal(media.state(f.project).scenes[0].clips[0].assetId, asset.id);
  assert.equal(f.ai.data.usage(f.now()).ttsCacheHits, 2);
});

test('A test rendition outside the short duration window cannot establish a Gemini preference', async (t) => {
  const f = setup();
  t.after(() => { f.db.close(); rmSync(f.folder, { force: true, recursive: true }); });
  const voice = new VoiceService(f.db, join(f.folder, 'audio'), edgeAudio(''), {
    synthesizeSpeech: async () => fixtureWav(26),
    noteSpeechCache: () => { throw new Error('An invalid audition must not enter the cache.'); },
  });
  await assert.rejects(voice.sample(f.project, 'gemini', defaultGeminiVoice), /expected 1–25 seconds/);
  assert.deepEqual(voice.state(f.project).samples, []);
  assert.equal(voice.state(f.project).preferredGemini, null);
});

test('Speech transport and HTTP errors are actionable, bounded and sanitized', async (t) => {
  const networkError = (code: string) => new TypeError(key, { cause: new Error(key, {
    cause: Object.assign(new Error(key), { code }),
  }) });
  const cases: [string, RegExp, () => Response][] = [
    ['DNS', /resolve.*hostname/, () => { throw networkError('ENOTFOUND'); }],
    ['TLS', /trusted TLS/, () => { throw networkError('CERT_HAS_EXPIRED'); }],
    ['CONNECT_TIMEOUT', /connection.*timed out/, () => { throw networkError('UND_ERR_CONNECT_TIMEOUT'); }],
    ['TRANSPORT_TIMEOUT', /network timed out/, () => { throw networkError('UND_ERR_HEADERS_TIMEOUT'); }],
    ['CONNECTION_CLOSED', /connection closed/, () => { throw networkError('ECONNRESET'); }],
    ['RESPONSE_TIMEOUT', /download timed out/, () =>
      new Response(new ReadableStream({ start(controller) { controller.error(networkError('UND_ERR_BODY_TIMEOUT')); } }))],
    ['RESPONSE_INTERRUPTED', /download was interrupted/, () =>
      new Response(new ReadableStream({ start(controller) { controller.error(networkError('UND_ERR_SOCKET')); } }))],
    ['PROVIDER_RESPONSE', /unreadable speech response/, () => new Response(key)],
    ['NO_AUDIO', /no narration audio/, () => Response.json({ status: 'completed', steps: [] })],
    ['INVALID_AUDIO', /invalid or incomplete WAV/, () => Response.json(fixtureResponse(Buffer.from(key)))],
    ['BAD_REQUEST · HTTP 400', /speech request \(HTTP 400\)/, () => Response.json({ error: { message: key } }, { status: 400 })],
    ['QUOTA · HTTP 429', /quota exhaustion/, () => Response.json({ error: { message: key, details: [
      { violations: [{ quotaId: 'GenerateRequestsPerDayPerProject' }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '1000s' },
    ] } }, { status: 429 })],
    ['UPSTREAM_HTTP · HTTP 503', /upstream error \(HTTP 503\)/, () => Response.json({ error: { message: key } }, { status: 503 })],
  ];
  for (const [diagnostic, message, respond] of cases) {
    await t.test(diagnostic, async (t) => {
      const f = setup();
      t.after(() => { f.db.close(); rmSync(f.folder, { force: true, recursive: true }); });
      f.ai.configure(flags);
      const fetchMock = t.mock.method(globalThis, 'fetch', async () => respond());
      const call = () => f.ai.synthesizeSpeech('Charon', 'Ma ogtahay?', 'Natural Somali', false, new AbortController().signal);
      await assert.rejects(call(), message);
      if (diagnostic.startsWith('QUOTA')) {
        f.advance(15 * 60_000 + 1);
        await assert.rejects(call(), /paused/);
      }
      assert.equal(fetchMock.mock.callCount(), 1);
      const usage = f.ai.data.usage(f.now());
      assert.equal(usage.history[0].diagnostic, diagnostic);
      assert.equal(JSON.stringify(usage).includes(key), false);
    });
  }
});

test('Full speech has a longer deadline, rejects concurrent generation and records cancellation separately', async (t) => {
  const f = setup();
  t.after(() => { f.db.close(); rmSync(f.folder, { force: true, recursive: true }); });
  f.ai.configure(flags);
  let deadline = new AbortController();
  const timeouts: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { timeouts.push(ms); return deadline.signal; });
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener('abort', () => reject(new TypeError(key)), { once: true });
    }));
  const start = (sample: boolean, controller: AbortController) =>
    f.ai.synthesizeSpeech('Charon', 'Ma ogtahay?', 'Natural Somali', sample, controller.signal);
  const narration = start(false, new AbortController());
  await assert.rejects(start(false, new AbortController()), /another|wait|progress|finish|running/i);
  deadline.abort();
  await assert.rejects(narration, /within 180 seconds/);
  deadline = new AbortController();
  const user = new AbortController();
  const sample = start(true, user);
  user.abort();
  await assert.rejects(sample, /cancelled/);
  assert.deepEqual(timeouts, [180_000, 80_000]);
  assert.equal(fetchMock.mock.callCount(), 2);
  const usage = f.ai.data.usage(f.now());
  assert.deepEqual(usage.history.map(({ status, diagnostic }) => [status, diagnostic]), [
    ['stopped', 'CANCELLED'], ['failed', 'TIMEOUT'],
  ]);
  assert.equal(JSON.stringify(usage).includes(key), false);
});
