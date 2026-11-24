import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Memory } from '../src/ai-contracts.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { projectTool, relevantMemories } from '../src/main/ai-context.ts';
import { CredentialStore } from '../src/main/credentials.ts';
import { AiService } from '../src/main/ai-service.ts';
import { googleProvider, providerFailure } from '../src/main/gemini.ts';
import type { GeminiProvider } from '../src/main/gemini.ts';

const key = 'test-placeholder-only-credential';
const model = 'gemini-test-fixture';
const config = { confirmedFree: true, model, dailyLimit: 20, minuteLimit: 3 };
const keys = { read: () => key, exists: () => true, secure: () => true };
const models = [{ id: model, label: 'Fixture' }];
const provider: GeminiProvider = {
  models: async () => models,
  stream: async function* () {
    yield { text: 'Waa hagaag. ', metrics: { input: 20 } };
    yield { text: 'Sideen kuu caawiyaa?', finish: 'STOP', metrics: { output: 8, providerCached: 2 } };
  },
};

function fixture(t: TestContext, api = provider, clock: () => number = Date.now, path = ':memory:') {
  const db = new StudioDatabase(path);
  const ai = new AiService(db, keys, api, clock);
  t.after(() => { ai.close(); db.close(); });
  ai.data.models(models);
  ai.configure(config);
  const conversation = ai.data.create(null, 'First').id;
  return { db, ai, conversation };
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await pause(5);
  }
  assert.fail('Expected asynchronous state did not appear');
}

test('streams a checkpoint, stops without losing partial text, and retries the same user turn', async (t) => {
  let calls = 0;
  let now = Date.now();
  const partial = 'Qoraalkan Somali wuxuu tijaabinayaa socodka jawaabta.';
  let streamSignal: AbortSignal | undefined;
  const { ai, conversation } = fixture(t, {
    ...provider,
    stream: async function* (...args) {
      calls++;
      if (calls > 1) { yield { text: 'Completed', finish: 'STOP' }; return; }
      streamSignal = args[4];
      now += 150;
      yield { text: partial };
      await pause(10_000, undefined, { signal: streamSignal });
    },
  }, () => now);
  ai.send(conversation, 'Give me a Somali video idea');
  await until(() => !!ai.snapshot(conversation).messages.at(-1)?.text);
  assert.equal(ai.snapshot(conversation).generating, true);
  assert.throws(() => ai.send(conversation, 'Duplicate'), /current Gemini request/);
  ai.stop(conversation);
  await until(() => !ai.snapshot(conversation).generating);
  assert.equal(streamSignal?.aborted, true);
  assert.match(ai.snapshot(conversation).messages.at(-1)?.text ?? '', /socodka/);
  assert.equal(ai.snapshot(conversation).messages.at(-1)?.state, 'stopped');
  ai.send(conversation, null);
  await until(() => !ai.snapshot(conversation).generating);
  assert.equal(ai.snapshot(conversation).messages.filter((entry) => entry.role === 'user').length, 1);
  assert.equal(ai.snapshot(conversation).messages.at(-1)?.text, 'Completed');
});

test('measures usage and reuses identical contexts without a second provider request', async (t) => {
  let calls = 0;
  const { ai, conversation } = fixture(t, { ...provider, stream: (...args) => { calls++; return provider.stream(...args); } });
  const text = 'What is a good video topic?';
  ai.send(conversation, text);
  await until(() => !ai.snapshot(conversation).generating);
  const other = ai.data.create(null, 'Second').id;
  ai.send(other, text);
  assert.equal(ai.snapshot(other).messages.at(-1)?.text, ai.snapshot(conversation).messages.at(-1)?.text);
  const usage = ai.data.usage(Date.now());
  assert.equal(calls, 1);
  assert.equal(usage.requests, 1);
  assert.equal(usage.successes, 1);
  assert.equal(usage.cacheHits, 1);
  assert.equal(usage.input, 20);
  assert.equal(usage.output, 8);
  assert.equal(usage.providerCached, 2);
});

test('requires confirmation, enforces local limits, and never loops on quota exhaustion', async (t) => {
  let now = Date.now();
  let attempts = 0;
  const { ai, conversation } = fixture(t, {
    ...provider,
    stream: async () => {
      attempts++;
      throw Object.assign(new Error(`RESOURCE_EXHAUSTED daily quota; secret: ${key}`), { status: 429 });
    },
  }, () => now);
  ai.configure({ ...config, confirmedFree: false });
  assert.throws(() => ai.send(conversation, 'Hello'), /no paid billing/);
  await assert.rejects(ai.testConnection(), /no paid billing/);
  ai.configure(config);
  ai.send(conversation, 'Hello');
  await until(() => !ai.snapshot(conversation).generating);
  assert.equal(attempts, 1);
  assert.match(ai.snapshot(conversation).messages.at(-1)?.error ?? '', /quota exhaustion/);
  assert.equal(JSON.stringify(ai.data.usage(now)).includes(key), false);
  assert.throws(() => ai.send(conversation, null), /paused/);
  now += 16 * 60_000;
  ai.configure({ ...config, dailyLimit: 1 });
  assert.throws(() => ai.send(conversation, null), /daily request limit/);
  assert.equal(attempts, 1);
});

test('connection failures are sanitized and never reveal the API key', async (t) => {
  const { ai } = fixture(t, { ...provider, models: async () => {
    throw Object.assign(new Error(`API_KEY_INVALID ${key}`), { status: 400 });
  } });
  await assert.rejects(ai.testConnection(), (error: Error) =>
    /rejected access/.test(error.message) && !error.message.includes(key));
  assert.equal(ai.data.usage(Date.now()).failures, 1);
  assert.match(providerFailure(Object.assign(new Error(), { status: 429 })).message, /rate-limited/);
  assert.match(providerFailure(new TypeError('fetch failed')).message, /network/);
  assert.equal(JSON.stringify(ai.status()).includes(key), false);
});

test('project context and relevant approved memories are scoped and bounded', (t) => {
  const { ai, db } = fixture(t);
  const project = db.create({ title: 'Somali AI', category: 'AI', notes: 'Scope test' });
  assert.equal(projectTool(db, project.id, 'get_current_project', {})?.notes, 'Scope test');
  assert.throws(() => projectTool(db, project.id, 'run_shell', {}), /Unsupported/);
  assert.throws(() => projectTool(db, project.id, 'get_current_project', { projectId: 'other' }), /Unsupported/);
  const base = { approved: true, enabled: true, projectId: null, topic: 'Visuals', text: 'Use motion graphics' } as const;
  const rows: Memory[] = [
    { ...base, id: 'global' },
    { ...base, id: 'local', projectId: project.id },
    { ...base, id: 'other', projectId: 'unrelated' },
    { ...base, id: 'unapproved', approved: false },
    { ...base, id: 'disabled', enabled: false },
    { ...base, id: 'irrelevant', topic: 'Timing', text: '60 seconds' },
  ];
  assert.deepEqual(relevantMemories(rows, project.id, 'motion graphics').map(({ id }) => id), ['local', 'global']);
  assert.equal(ai.data.memories().length, 9);
  const memory = ai.data.saveMemory({ ...base, projectId: project.id });
  ai.data.saveMemory({ ...memory, enabled: false });
  assert.equal(ai.data.memories().find(({ id }) => id === memory.id)?.enabled, false);
  ai.data.deleteMemory(memory.id);
  assert.equal(ai.data.memories().some(({ id }) => id === memory.id), false);
});

test('conversation history, project association, and recovery survive reopening SQLite', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-ai-db-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'studio.sqlite');
  const db = new StudioDatabase(path);
  const ai = new AiService(db, keys, provider);
  const project = db.create({ title: 'Project', category: 'AI', notes: 'Notes' });
  const chat = ai.data.create(project.id, 'Project conversation');
  ai.data.models(models);
  ai.configure(config);
  ai.send(chat.id, 'Somali please');
  await until(() => !ai.snapshot(chat.id).generating);
  ai.data.append(chat.id, 'Interrupted turn');
  ai.close();
  db.close();

  const reopened = new StudioDatabase(path);
  const restored = new AiService(reopened, keys, provider);
  t.after(() => { restored.close(); reopened.close(); });
  assert.equal(restored.data.conversation(chat.id).projectId, project.id);
  assert.equal(restored.snapshot(chat.id).messages.at(1)?.text, 'Waa hagaag. Sideen kuu caawiyaa?');
  assert.equal(restored.snapshot(chat.id).messages.at(-1)?.state, 'stopped');
  assert.equal(restored.status().model, model);
});

test('older message pages retain order and stay within the selected conversation', (t) => {
  const { ai, conversation } = fixture(t);
  const other = ai.data.create(null, 'Other conversation').id;
  ai.data.append(other, 'Separate history');
  for (let index = 0; index < 26; index++) {
    const reply = ai.data.append(conversation, `Question ${index}`);
    ai.data.updateMessage(reply, `Answer ${index}`, 'complete', null);
  }
  const latest = ai.snapshot(conversation);
  assert.equal(latest.hasOlder, true);
  assert.equal(latest.messages.length, 50);
  const older = ai.data.messages(conversation, latest.messages[0].id);
  assert.deepEqual(older.messages.map(({ text }) => text), ['Question 0', 'Answer 0']);
  assert.equal(older.hasOlder, false);
});

test('credential storage refuses plaintext fallback and writes only protected bytes', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-key-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'gemini.credential');
  let backend = 'basic_text';
  const protectedBytes = Buffer.from('protected mock bytes');
  const store = new CredentialStore(path, {
    getSelectedStorageBackend: () => backend,
    isEncryptionAvailable: () => true,
    encryptString: (plain) => { assert.equal(plain, key); return protectedBytes; },
    decryptString: (bytes) => { assert.deepEqual(bytes, protectedBytes); return key; },
  });
  assert.throws(() => store.replace(key), /secure desktop keyring/);
  assert.equal(store.exists(), false);
  backend = 'gnome_libsecret';
  store.replace(key);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, 'utf8').includes(key), false);
  assert.equal(store.read(), key);
  backend = 'basic_text';
  assert.throws(() => store.read(), /secure desktop keyring/);
  store.remove();
  assert.equal(store.exists(), false);
});

test('credential replacement trims copied keys without assuming a prefix, length, or alphabet', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-copied-key-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const store = new CredentialStore(join(folder, 'gemini.credential'), {
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(Buffer.from(value, 'utf8').map((byte) => byte ^ 0xff)),
    decryptString: (bytes) => Buffer.from(bytes.map((byte) => byte ^ 0xff)).toString('utf8'),
  });
  const long = 'synthetic.' + 'x'.repeat(300) + '+/=';
  for (const candidate of ['test+', long]) {
    store.replace(` \t\n${candidate}\r\n\u00a0`);
    assert.equal(store.read(), candidate);
  }
  let reset = false;
  for (const [candidate, reason] of [[' \n ', /Paste your/], ['test\nfixture', /contains whitespace/],
    ['test\0fixture', /control characters/], ['test\u200bfixture', /cannot be sent/]] as const) {
    assert.throws(() => store.replace(candidate, () => { reset = true; }), reason);
  }
  assert.equal(reset, false);
  assert.equal(store.read(), long);
});

test('Test Connection sends the normalized encrypted key to the official SDK after free confirmation', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-connection-key-'));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; rmSync(folder, { recursive: true, force: true }); });
  const candidate = 'synthetic.' + 'x'.repeat(300) + '+/=';
  const protectedValue = Buffer.from('protected fixture');
  const store = new CredentialStore(join(folder, 'gemini.credential'), {
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => true,
    encryptString: (plain) => { assert.equal(plain, candidate); return protectedValue; },
    decryptString: (stored) => { assert.deepEqual(stored, protectedValue); return candidate; },
  });
  store.replace(`\n ${candidate} \r\n`);
  const db = new StudioDatabase(':memory:');
  const ai = new AiService(db, store, googleProvider);
  t.after(() => { ai.close(); db.close(); });
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const endpoint = new URL(String(input));
    assert.equal(endpoint.origin, 'https://generativelanguage.googleapis.com');
    assert.equal(endpoint.pathname, '/v1/models');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), candidate);
    return Response.json({ models: [] });
  };
  await assert.rejects(ai.testConnection(), /no paid billing/);
  assert.equal(calls, 0);
  ai.configure({ ...config, model: '' });
  const status = await ai.testConnection();
  assert.equal(calls, 1);
  assert.equal(status.keyStored, true);
  assert.equal(JSON.stringify(status).includes(candidate), false);
});

test('upgrades a Phase 1 SQLite database without replacing projects or settings', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-old-db-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'studio.sqlite');
  const previous = new DatabaseSync(path);
  previous.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT, category TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT, revision INTEGER);
    CREATE TABLE settings (id INTEGER PRIMARY KEY, mode TEXT, renderConcurrency INTEGER);
    INSERT INTO projects VALUES ('existing', 'Existing project', 'AI', '', '', '', 1);
    INSERT INTO settings VALUES (1, 'Manual', 1);
    PRAGMA user_version=1;
  `);
  previous.close();
  const db = new StudioDatabase(path);
  t.after(() => db.close());
  assert.equal(db.open('existing').title, 'Existing project');
  assert.equal(db.getSettings().mode, 'Manual');
  assert.equal(new AiService(db, keys, provider).data.memories().length, 9);
});

test('SDK lists eligible models and streams using the Gemini endpoint with mocked HTTP', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), key);
    assert.equal(url.includes(key), false);
    if (url.includes('streamGenerateContent')) {
      const chunk = { candidates: [{ content: { parts: [{ text: 'Haye' }] }, finishReason: 'STOP' }], usageMetadata: {
        promptTokenCount: 10, candidatesTokenCount: 2,
      } };
      return new Response(`data: ${JSON.stringify(chunk)}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ models: [
      { name: 'models/gemini-3.8-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-paid-example', supportedGenerationMethods: ['generateContent'] },
    ] });
  };
  const discovered = await googleProvider.models(key);
  assert.deepEqual(discovered, [{ id: 'gemini-3.8-flash', label: 'Flash' }]);
  const stream = await googleProvider.stream(key, discovered[0].id, 'Studio', [
    { role: 'user', parts: [{ text: 'Hello' }] },
  ], new AbortController().signal);
  const values = [];
  for await (const chunk of stream) values.push(chunk);
  assert.equal(values[0]?.text, 'Haye');
  assert.equal(values[0]?.metrics?.input, 10);
  assert.equal(requests.length, 2);
});

test('SDK makes exactly one attempt on a provider 429', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ error: { code: 429, message: 'Daily quota exceeded', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
  };
  await assert.rejects(googleProvider.models(key), (error: Error) => /quota exhaustion/.test(providerFailure(error).message));
  assert.equal(calls, 1);
});
