import type { Format } from './contracts.ts';

export interface VideoAdvice {
  from: number;
  to: number;
  category: 'sync' | 'footage' | 'text' | 'audio' | 'branding' | 'other';
  detail: string;
}

export function videoAnalysisBrief(format: Format): string {
  return [
    'Review the attached 60-second Somali technology video.',
    `Orientation: ${format}.`,
    'Inspect narration synchronization, footage relevance,',
    'audio clarity, text readability, framing and branding.',
    'Check the final Follow Me ending.',
    'Identify specific problems with accurate timestamps.',
    'Do not invent observations or claim factual verification.',
    'Return only a JSON array with up to 30 findings.',
    'Each finding must contain from, to, category and detail.',
    'Timestamps must be numeric seconds between 0 and 60.',
    'Categories: sync, footage, text, audio, branding, other.',
    'Explain the problem and a practical correction in detail.',
    'Return [] if no problems are observed.',
  ].join(' ');
}

export function parseVideoAdvice(text: string): VideoAdvice[] {
  if (typeof text !== 'string' || text.length > 32000) {
    throw new Error('Video analysis exceeds the allowed size.');
  }

  let value: unknown;
  try {
    value = JSON.parse(text.trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''));
  } catch {
    throw new Error('Paste a valid JSON analysis array.');
  }

  if (!Array.isArray(value) || value.length > 30) {
    throw new Error('Expected up to 30 timestamped findings.');
  }

  const categories = [
    'sync', 'footage', 'text', 'audio', 'branding', 'other',
  ];

  return value.map((item): VideoAdvice => {
    if (!item || typeof item !== 'object' ||
        typeof item.from !== 'number' ||
        typeof item.to !== 'number' ||
        !Number.isFinite(item.from) ||
        !Number.isFinite(item.to) ||
        item.from < 0 || item.to > 60 ||
        item.to <= item.from ||
        !categories.includes(item.category) ||
        typeof item.detail !== 'string' ||
        !item.detail.trim() || item.detail.length > 1000) {
      throw new Error('Invalid timestamped video finding.');
    }

    return {
      from: item.from,
      to: item.to,
      category: item.category,
      detail: item.detail.trim(),
    };
  }).sort((a, b) => a.from - b.from);
}
