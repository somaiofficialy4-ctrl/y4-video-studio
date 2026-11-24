import { clipboard, safeStorage } from 'electron';
import { join } from 'node:path';
import { aiChannels, memoryTopics } from '../ai-contracts.ts';
import type { AiConfig } from '../ai-contracts.ts';
import type { StudioDatabase } from './database.ts';
import { CredentialStore, promptForKey } from './credentials.ts';
import { AiService } from './ai-service.ts';
import { googleProvider } from './gemini.ts';
import { projectId, record } from './validation.ts';

function string(value: unknown, max: number, field: string, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) {
    throw new Error(`Enter a valid ${field} of at most ${max} characters.`);
  }
  return value;
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Invalid confirmation.');
  return value;
}

function limit(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`Enter a request limit between 1 and ${max}.`);
  }
  return value;
}

function memoryId(value: unknown): string {
  if (typeof value === 'string' && /^seed-[a-z]+$/.test(value)) return value;
  return projectId(value);
}

export function registerAi(db: StudioDatabase, path: string,
  handle: (channel: string, action: (input: unknown) => unknown) => void): AiService {
  const key = new CredentialStore(join(path, 'gemini.credential'), safeStorage);
  const service = new AiService(db, key, googleProvider);
  const { data } = service;
  let keyDialogOpen = false;
  const projectScope = (value: unknown) => value === null ? null : db.open(projectId(value)).id;

  handle(aiChannels.geminiStatus, () => service.status());
  handle(aiChannels.replaceKey, async () => {
    service.assertIdle();
    if (!key.secure()) throw new Error('Unlock or configure a secure desktop keyring first, then restart the studio.');
    if (keyDialogOpen) throw new Error('The key dialog is already open.');
    keyDialogOpen = true;
    try {
      const value = await promptForKey();
      service.assertIdle();
      if (value) {
        data.resetCredential();
        key.replace(value);
      }
      return service.status();
    } finally {
      keyDialogOpen = false;
    }
  });
  handle(aiChannels.removeKey, () => {
    service.assertIdle();
    if (keyDialogOpen) throw new Error('Close the key dialog first.');
    data.resetCredential();
    key.remove();
    return service.status();
  });
  handle(aiChannels.configure, (input) => {
    const value = record(input);
    const config: AiConfig = {
      confirmedFree: flag(value.confirmedFree),
      model: string(value.model, 120, 'model', true),
      dailyLimit: limit(value.dailyLimit, 100),
      minuteLimit: limit(value.minuteLimit, 10),
    };
    return service.configure(config);
  });
  handle(aiChannels.testConnection, () => service.testConnection());
  handle(aiChannels.conversations, () => data.conversations());
  handle(aiChannels.newConversation, (input) => {
    const value = record(input);
    return data.create(projectScope(value.projectId), string(value.title, 120, 'conversation title').trim());
  });
  handle(aiChannels.chat, (id) => service.snapshot(projectId(id)));
  handle(aiChannels.olderMessages, (input) => {
    const value = record(input);
    const { id } = data.conversation(projectId(value.id));
    const { before } = value;
    if (typeof before !== 'number' || !Number.isSafeInteger(before) || before < 1) {
      throw new Error('Invalid history cursor.');
    }
    return data.messages(id, before);
  });
  handle(aiChannels.send, (input) => {
    const value = record(input);
    service.send(projectId(value.id), string(value.text, 5000, 'message').trim());
  });
  handle(aiChannels.retry, (id) => service.send(projectId(id), null));
  handle(aiChannels.stop, (id) => service.stop(projectId(id)));
  handle(aiChannels.memories, () => data.memories());
  handle(aiChannels.saveMemory, (input) => {
    const value = record(input);
    const topic = memoryTopics.find((topic) => topic === value.topic);
    if (!topic) throw new Error('Choose a valid memory topic.');
    return data.saveMemory({
      id: value.id === undefined ? undefined : memoryId(value.id),
      projectId: projectScope(value.projectId), topic, text: string(value.text, 600, 'memory').trim(),
      approved: flag(value.approved), enabled: flag(value.enabled),
    });
  });
  handle(aiChannels.deleteMemory, (id) => data.deleteMemory(memoryId(id)));
  handle(aiChannels.usage, () => data.usage(Date.now()));
  handle(aiChannels.copy, (input) => clipboard.writeText(string(input, 25_000, 'clipboard text')));
  return service;
}
