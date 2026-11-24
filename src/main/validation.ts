import { categories, modes } from '../contracts.ts';
import type { Brief, Settings } from '../contracts.ts';

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a request object.');
  }
  return value as Record<string, unknown>;
}

export function projectId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) {
    throw new Error('Invalid project ID.');
  }
  return value;
}

export function brief(value: unknown): Brief {
  const input = record(value);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const category = categories.find((name) => name === input.category);
  if (!title || title.length > 120) throw new Error('Enter a title between 1 and 120 characters.');
  if (!category) throw new Error('Choose a valid category.');
  if (typeof input.notes !== 'string' || input.notes.length > 12000) {
    throw new Error('Notes must contain at most 12,000 characters.');
  }
  return { title, category, notes: input.notes };
}

export function projectUpdate(value: unknown) {
  const input = record(value);
  if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    throw new Error('Invalid project revision.');
  }
  return { ...brief(input), id: projectId(input.id), revision: input.revision };
}

export function settings(value: unknown): Settings {
  const input = record(value);
  const mode = modes.find((name) => name === input.mode);
  if (!mode || (input.renderConcurrency !== 1 && input.renderConcurrency !== 2)) {
    throw new Error('Choose a valid production mode and concurrency.');
  }
  return { mode, renderConcurrency: input.renderConcurrency };
}
