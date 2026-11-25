import type { Pronunciation } from '../../voice-contracts.ts';
import type { ScriptVersion } from '../../research-contracts.ts';
import { sections } from '../../research-contracts.ts';

const apostrophes = /[’‘ʼ`]/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function pronunciationTerm(term: string): string {
  return term.normalize('NFC').replace(apostrophes, "'").trim().replace(/\s+/g, ' ').toLowerCase();
}

export function spokenNarration(script: ScriptVersion): string {
  return script.imported?.verbatim ?? sections.map((section) => script.narration[section].trim()).filter(Boolean).join(' ');
}

export function applyPronunciation(text: string, entries: Pronunciation[]): string {
  const normalized = text.normalize('NFC').replace(apostrophes, "'");
  const lookup = new Map(entries.map(({ term, spoken }) => [pronunciationTerm(term), spoken.replace(apostrophes, "'")]));
  if (!lookup.size) return normalized;
  const alternatives = [...lookup.keys()].sort((a, b) => b.length - a.length).map((term) => escape(term).replace(/ +/g, '\\s+'));
  const words = new RegExp(`(?<![\\p{L}\\p{N}'])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}'])`, 'giu');
  return normalized.replace(words, (term) => lookup.get(pronunciationTerm(term)) ?? term);
}

export function pronunciationEntry(term: unknown, spoken: unknown): Pronunciation {
  const safe = /^[\p{L}\p{M}\p{N}\s'’‘ʼ.-]+$/u;
  if (typeof term !== 'string' || typeof spoken !== 'string' || !term.trim() || !spoken.trim() ||
      term.length > 80 || spoken.length > 160 || !safe.test(term) || !safe.test(spoken)) {
    throw new Error('Use letters, numbers, apostrophes, spaces, or hyphens for pronunciation entries.');
  }
  return { term: term.trim().replace(/\s+/g, ' '), spoken: spoken.trim().replace(/\s+/g, ' ') };
}
