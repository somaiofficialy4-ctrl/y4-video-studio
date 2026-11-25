import type { ActionInfo } from './research-contracts.ts';

export interface Model { id: string; label: string }
export interface AiConfig {
  confirmedFree: boolean;
  model: string;
  dailyLimit: number;
  minuteLimit: number;
}
export interface GeminiStatus extends AiConfig {
  keyStored: boolean;
  secureStorage: boolean;
  models: Model[];
}
export interface Conversation {
  id: string;
  projectId: string | null;
  title: string;
}
export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  state: 'complete' | 'pending' | 'stopped' | 'failed';
  error: string | null;
  action?: ActionInfo;
}
export interface ChatSnapshot {
  messages: ChatMessage[];
  generating: boolean;
  hasOlder: boolean;
}
export const memoryTopics = ['General', 'Branding', 'Narration', 'Visuals', 'Footage', 'Timing', 'Workflow', 'Outro', 'Pronunciation', 'Editing'] as const;
export interface MemoryDraft {
  projectId: string | null;
  topic: (typeof memoryTopics)[number];
  text: string;
  approved: boolean;
  enabled: boolean;
}
export interface Memory extends MemoryDraft { id: string }
export interface UsageRow {
  id: number;
  started: number;
  kind: 'chat' | 'connection' | 'analysis' | 'script' | 'tts-test' | 'tts-narration';
  model: string | null;
  status: 'pending' | 'success' | 'failed' | 'stopped' | 'cached';
  input: number | null;
  output: number | null;
  providerCached: number | null;
  error: string | null;
  diagnostic: string | null;
}
export interface Usage {
  requests: number;
  successes: number;
  failures: number;
  stopped: number;
  cacheHits: number;
  input: number | null;
  output: number | null;
  providerCached: number | null;
  history: UsageRow[];
  dailyLimit: number;
  minuteLimit: number;
  blockedUntil: number;
  ttsRequests: number;
  ttsCacheHits: number;
}

export interface AiApi {
  geminiStatus(): Promise<GeminiStatus>;
  replaceKey(): Promise<GeminiStatus>;
  removeKey(): Promise<GeminiStatus>;
  configure(config: AiConfig): Promise<GeminiStatus>;
  testConnection(): Promise<GeminiStatus>;
  conversations(): Promise<Conversation[]>;
  newConversation(input: { projectId: string | null; title: string }): Promise<Conversation>;
  chat(id: string): Promise<ChatSnapshot>;
  olderMessages(input: { id: string; before: number }): Promise<Pick<ChatSnapshot, 'messages' | 'hasOlder'>>;
  send(input: { id: string; text: string }): Promise<void>;
  retry(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  memories(): Promise<Memory[]>;
  saveMemory(memory: MemoryDraft & { id?: string }): Promise<Memory>;
  deleteMemory(id: string): Promise<void>;
  usage(): Promise<Usage>;
  copy(text: string): Promise<void>;
}

export const aiChannels = {
  geminiStatus: 'ai:status', replaceKey: 'ai:replace-key', removeKey: 'ai:remove-key',
  configure: 'ai:configure', testConnection: 'ai:test', conversations: 'ai:conversations',
  newConversation: 'ai:new-conversation', chat: 'ai:chat', olderMessages: 'ai:older-messages', send: 'ai:send', retry: 'ai:retry',
  stop: 'ai:stop', memories: 'ai:memories', saveMemory: 'ai:save-memory',
  deleteMemory: 'ai:delete-memory', usage: 'ai:usage', copy: 'ai:copy',
} as const satisfies Record<keyof AiApi, string>;
