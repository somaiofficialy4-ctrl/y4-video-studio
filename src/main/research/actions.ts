import type { FunctionDeclaration } from '@google/genai';
import { categories } from '../../contracts.ts';
import { sections } from '../../research-contracts.ts';
import type { ProposedAction, ResearchRequest, Section } from '../../research-contracts.ts';
import { brief, projectId, record } from '../validation.ts';
import { publicUrl } from './public-web.ts';

export function bounded(value: unknown, max: number, field: string, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) throw new Error(`Enter a valid ${field}.`);
  return value.trim();
}

export function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid version number.');
  return value;
}

export function section(value: unknown): Section | null {
  if (value === null || value === undefined) return null;
  const selected = sections.find((name) => name === value);
  if (!selected) throw new Error('Choose a valid section.');
  return selected;
}

export function researchRequest(value: unknown): ResearchRequest {
  const input = record(value);
  const query = bounded(input.query ?? '', 300, 'research topic', true);
  const urls = input.urls ?? [];
  if (!Array.isArray(urls) || urls.length > 3) throw new Error('Use up to three public links per research report.');
  const links = urls.map((value: unknown) => publicUrl(bounded(value, 2048, 'link')).href);
  const category = categories.find((name) => name === input.category) ?? null;
  if (input.category != null && !category) throw new Error('Choose a valid research category.');
  if (!query && !links.length) throw new Error('Enter a topic or public link.');
  return { projectId: input.projectId == null ? null : projectId(input.projectId), query, category, urls: links };
}

const categorySchema = { type: 'string', enum: categories };
export const functions: FunctionDeclaration[] = [
  { name: 'research', description: 'Propose public-source research requested by the user. Include only links the user actually supplied.',
    parametersJsonSchema: { type: 'object', properties: {
      query: { type: 'string', description: 'Short topical search terms. For AI news use AI and category AI.' },
      category: categorySchema, urls: { type: 'array', items: { type: 'string' }, maxItems: 3 },
    } } },
  { name: 'create_project', description: 'Propose creating a local video project only if the user asks.',
    parametersJsonSchema: { type: 'object', properties: {
      title: { type: 'string' }, category: categorySchema, notes: { type: 'string' },
    }, required: ['title', 'category', 'notes'] } },
  { name: 'draft_script', description: 'Propose Somali narration. Use the ID of an applicable saved report when the user refers to research; it can be used before a project is linked. Never implies approval.',
    parametersJsonSchema: { type: 'object', properties: {
      instruction: { type: 'string' }, section: { type: 'string', enum: sections }, researchId: { type: 'string' },
    }, required: ['instruction'] } },
];

export function proposal(name: unknown, args: unknown, userText: string, scope: string | null,
  savedIds: ReadonlySet<string> = new Set()): ProposedAction {
  const argsObject = record(args);
  switch (name) {
    case 'research': {
      const { query, urls, category } = researchRequest({ ...argsObject, projectId: null });
      const supplied = new Set((userText.match(/https:\/\/[^\s<>"`]+/gi) ?? []).flatMap((text) => {
        try { return [publicUrl(text.replace(/[),.!?]+$/, '')).href]; } catch { return []; }
      }));
      if (urls.some((url) => !supplied.has(url))) throw new Error('Only links supplied by the user can be researched from chat.');
      return { name, query, urls, category };
    }
    case 'create_project': return { name, brief: brief(argsObject) };
    case 'draft_script': {
      const researchId = argsObject.researchId === undefined ? undefined : projectId(argsObject.researchId);
      if (researchId && !savedIds.has(researchId)) throw new Error('Choose a saved report available in the conversation.');
      if (!scope && !researchId) throw new Error('Link the conversation to a project before drafting a script.');
      return { name, instruction: bounded(argsObject.instruction, 1500, 'script instruction'),
        section: section(argsObject.section), researchId };
    }
    default: throw new Error('Unsupported assistant action.');
  }
}
