import type { Content } from '@google/genai';
import type { ChatMessage, Memory } from '../ai-contracts.ts';
import type { StudioDatabase } from './database.ts';
import { projectId } from './validation.ts';

const keywords: Record<Memory['topic'], string> = {
  General: '',
  Branding: 'brand logo y4 color colour astaanta midab',
  Narration: 'narration somali script cod qoraal afsoomaali soomaali sheeko',
  Visuals: 'visual cinematic motion graphics style muuqaal naqshad animation text',
  Footage: 'footage camera screen gameplay capture duubis muuqaal',
  Timing: 'duration time seconds fps 60 timing ilbiriqsi waqti',
  Workflow: 'approval workflow production approve process hab oggolaansho',
  Outro: 'outro ending follow end dhammaad',
  Pronunciation: 'pronunciation voice voiceover tts muuse cod dhawaaq',
  Editing: 'edit editing trim scene scene-level goyn tafatir',
};

const stopWords = new Set(['and', 'for', 'the', 'with', 'this', 'that', 'use', 'video', 'iyo', 'ama', 'waxaa']);

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])
    .filter((word) => !stopWords.has(word));
}

export function relevantMemories(memories: Memory[], scope: string | null, query: string): Memory[] {
  const terms = new Set(words(query));
  return memories.flatMap((memory) => {
    if (!memory.approved || !memory.enabled || (memory.projectId !== null && memory.projectId !== scope)) return [];
    const score = [...new Set(words(keywords[memory.topic] + ' ' + memory.text))]
      .filter((word) => terms.has(word)).length;
    const scoped = memory.projectId !== null;
    if (!score && !(scoped && memory.topic === 'General')) return [];
    return [{ memory, score: score + (scoped ? 3 : 0) }];
  }).sort((a, b) => b.score - a.score || a.memory.id.localeCompare(b.memory.id))
    .slice(0, 5).map(({ memory }) => memory);
}

export function historyContext(messages: ChatMessage[]): Content[] {
  const turns: Content[] = [];
  let remaining = 12_000;
  const recent = messages.filter(({ state, text }) => state === 'complete' && text).slice(-12);
  for (const message of recent.reverse()) {
    const text = message.text.slice(0, remaining);
    if (!text) break;
    const role = message.role === 'user' ? 'user' : 'model';
    const adjacent = turns[0];
    if (adjacent?.role === role) adjacent.parts?.unshift({ text });
    else turns.unshift({ role, parts: [{ text }] });
    remaining -= text.length;
  }
  if (turns[0]?.role === 'model') turns.shift();
  return turns;
}

// Trust the application-owned conversation scope, never an ID proposed by the model.
export function projectTool(database: Pick<StudioDatabase, 'open'>, scope: string | null, name: unknown, args: unknown) {
  if (name !== 'get_current_project' || !args || typeof args !== 'object' ||
      Array.isArray(args) || Object.keys(args).length) throw new Error('Unsupported tool request.');
  if (scope === null) return null;
  const { title, category, notes } = database.open(projectId(scope));
  return { title, category, notes: notes.slice(0, 2400) };
}
