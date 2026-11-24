import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';
import { StudioDatabase } from '../src/main/database.ts';
import { AiService } from '../src/main/ai-service.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { ScriptEngine } from '../src/main/research/scripts.ts';
import { registerResearch } from '../src/main/research/ipc.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import { applyPronunciation } from '../src/main/voice/pronunciation.ts';
import { edgeAudio, inspectDuration } from '../src/main/voice/audio.ts';
import type { VoiceAudio } from '../src/main/voice/audio.ts';
import { researchChannels } from '../src/research-contracts.ts';
import { muuse } from '../src/voice-contracts.ts';

const projectData = { title: 'Voice test', category: 'Technology', notes: 'VISUAL_ONLY' } as const;
const script = { narration: { hook: 'Ma ogtahay da’da?', body: 'AI iyo API waxay ka shaqeeyaan GTA VI.', close: 'La wadaag asxaabtaada.' },
  onScreen: 'Y4 animated Follow Me outro VISUAL_ONLY', citations: { hook: [], body: [], close: [] } };
const check: VoiceAudio["check"] = async () => ({ available: true, voice: muuse, ffmpeg: true, ffprobe: true, message: 'Fixture' });

function setup(t: TestContext, synthesize?: VoiceAudio['synthesize']) {
  const directory = mkdtempSync(join(tmpdir(), 'y4-voice-test-'));
  const db = new StudioDatabase(join(directory, 'studio.sqlite'));
  let gemini = 0;
  const ai = new AiService(db, { exists: () => false, secure: () => false, read: () => { throw new Error('No Gemini key'); } }, {
    models: async () => { gemini++; return []; }, stream: async function* () { gemini++; yield { text: 'Unexpected' }; },
  });
  const calls: { text: string; rate: number }[] = [];
  const folder = join(directory, 'voiceovers');
  const voice = new VoiceService(db, folder, {
    check,
    async synthesize(input, output, rate, signal) {
      calls.push({ text: readFileSync(input, 'utf8'), rate });
      if (synthesize) await synthesize(input, output, rate, signal);
      else writeFileSync(output, 'raw fixture');
    },
    async process(raw, wav, mp3) {
      assert.equal(readFileSync(raw, 'utf8'), 'raw fixture');
      writeFileSync(wav, 'wave fixture');
      writeFileSync(mp3, 'mp3 fixture');
      return 58.25;
    },
  });
  const research = new ResearchData(db.db);
  const scripts = new ScriptEngine(db, research, ai);
  const project = db.create(projectData);
  t.after(() => { voice.close(); ai.close(); db.close(); rmSync(directory, { recursive: true, force: true }); });
  return { db, ai, scripts, voice, project, calls, folder, gemini: () => gemini };
}

test('pronunciation preserves Somali glottal stops and applies whole terms once', () => {
  const adjusted = applyPronunciation('da’da, da’daan, GTA VI, API, AIs, AI iyo PEGI, ESRB iyo Y4.', [
    { term: "da'da", spoken: 'da’da' }, { term: 'GTA VI', spoken: 'Jii Tii Ey Siks' }, { term: 'API', spoken: 'Ey Pii Ay' },
    { term: 'AI', spoken: 'Ey Ay' }, { term: 'PEGI', spoken: 'Pegi' }, { term: 'ESRB', spoken: 'Ii Es Aar Bii' }, { term: 'Y4', spoken: 'Waay Foor' },
  ]);
  assert.equal(adjusted, "da'da, da'daan, Jii Tii Ey Siks, Ey Pii Ay, AIs, Ey Ay iyo Pegi, Ii Es Aar Bii iyo Waay Foor.");
});

test('approved script → cached normalized voice versions → separate approval → outdated after script edit', async (t) => {
  const f = setup(t);
  const id = f.project.id;
  const draft = f.scripts.save(id, 0, script);
  await assert.rejects(f.voice.generate(id, draft.revision, false), /Approve the latest script/);
  assert.throws(() => f.voice.savePronunciation({ term: 'AI', spoken: '$(run)' }), /Use letters/);
  f.voice.savePronunciation({ term: 'API', spoken: 'Ey Pii Ay' });
  f.voice.savePronunciation({ term: 'API', spoken: 'Ay Pee Ay' });
  const approved = f.scripts.review(id, 1, 'approved');
  const take = await f.voice.generate(id, approved.revision, false);
  assert.equal(take.duration, 58.25);
  assert.equal(take.status, 'preview');
  assert.doesNotMatch(f.calls[0].text, /VISUAL_ONLY|Follow Me/);
  assert.match(f.calls[0].text, /da'da.*Ay Pee Ay.*Jii Tii Ey Siks/);
  assert.match(f.scripts.state(id).versions[0].narration.body, /GTA VI/);
  assert.equal(Buffer.from(f.voice.bytes(id, take.id, 'wav')).toString(), 'wave fixture');
  assert.equal(Buffer.from(f.voice.bytes(id, take.id, 'mp3')).toString(), 'mp3 fixture');
  assert.equal(f.voice.review(id, take.id, 'approved').status, 'approved');
  assert.equal((await f.voice.generate(id, approved.revision, false)).id, take.id);
  const next = await f.voice.generate(id, approved.revision, true);
  assert.notEqual(next.id, take.id);
  assert.equal(next.status, 'preview');
  assert.equal(f.calls.length, 1);
  f.voice.review(id, next.id, 'rejected');
  f.voice.setRate(id, -5);
  await f.voice.generate(id, approved.revision, false);
  assert.equal(f.calls[1].rate, -5);
  const changed = f.scripts.save(id, approved.revision, { ...script, narration: { ...script.narration, body: 'Qoraal cusub.' } });
  assert.ok(f.voice.state(id).versions.every((version) => version.outdated && version.status !== 'approved'));
  assert.throws(() => f.voice.review(id, take.id, 'approved'), /outdated/);
  const second = f.scripts.review(id, changed.revision, 'approved');
  await f.voice.generate(id, second.revision, false);
  assert.equal(f.calls.length, 3);
  assert.equal(f.gemini(), 0);
});

test('cancellation removes staging and retry saves only a newly completed take', async (t) => {
  let attempts = 0;
  const f = setup(t, async (_input, raw, _rate, signal) => {
    if (++attempts === 1) await delay(10_000, undefined, { signal });
    writeFileSync(raw, 'raw fixture');
  });
  f.scripts.save(f.project.id, 0, script);
  const approved = f.scripts.review(f.project.id, 1, 'approved');
  const pending = f.voice.generate(f.project.id, approved.revision, false);
  assert.equal(f.voice.state(f.project.id).busy, true);
  f.voice.cancel(f.project.id);
  await assert.rejects(pending, /cancelled/);
  assert.deepEqual(readdirSync(f.folder), []);
  assert.equal(f.voice.state(f.project.id).versions.length, 0);
  assert.equal((await f.voice.generate(f.project.id, approved.revision, false)).status, 'preview');
});

test('assistant requires an approved script and user action before synthesis without calling Gemini', async (t) => {
  const f = setup(t);
  const chat = f.ai.data.create(f.project.id, 'Voice');
  f.ai.send(chat.id, 'Generate a voiceover.');
  assert.equal(f.ai.snapshot(chat.id).messages.at(-1)?.action, undefined);
  f.scripts.save(f.project.id, 0, script);
  f.scripts.review(f.project.id, 1, 'approved');
  f.ai.send(chat.id, 'Cod ii samee.');
  const proposed = f.ai.snapshot(chat.id).messages.at(-1)!;
  assert.equal(proposed.action?.proposal.name, 'generate_voice');
  assert.equal(f.calls.length, 0);
  const handlers = new Map<string, (input: unknown) => unknown>();
  registerResearch(f.db, f.ai, (channel, handler) => handlers.set(channel, handler), undefined, f.voice);
  const run = handlers.get(researchChannels.runAction)!;
  await run({ conversationId: chat.id, messageId: proposed.id });
  await run({ conversationId: chat.id, messageId: proposed.id });
  assert.equal(f.calls.length, 1);
  assert.equal(f.voice.state(f.project.id).versions[0].status, 'preview');
  assert.match(f.ai.snapshot(chat.id).messages.at(-1)?.action?.result ?? '', /ready for review/);
  assert.equal(f.gemini(), 0);
});

test('FFmpeg produces playable WAV and MP3 of measured duration without clipping or tempo changes', async (t) => {
  const run = promisify(execFile);
  const folder = mkdtempSync(join(tmpdir(), 'y4-ffmpeg-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const raw = join(folder, 'raw.mp3');
  const wav = join(folder, 'voice.wav');
  const mp3 = join(folder, 'voice.mp3');
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1.2', raw]);
  const duration = await edgeAudio('.').process(raw, wav, mp3, new AbortController().signal);
  assert.ok(Math.abs(duration - 1.2) < 0.1);
  assert.ok(Math.abs(await inspectDuration(mp3) - duration) < 0.1);
  await run('ffmpeg', ['-v', 'error', '-i', wav, '-f', 'null', '-']);
  await run('ffmpeg', ['-v', 'error', '-i', mp3, '-f', 'null', '-']);
  const { stderr } = await run('ffmpeg', ['-i', wav, '-af', 'volumedetect', '-f', 'null', '-']);
  const peak = Number(stderr.match(/max_volume: (-?\d+(?:\.\d+)?) dB/)?.[1]);
  assert.ok(peak < 0);
});
