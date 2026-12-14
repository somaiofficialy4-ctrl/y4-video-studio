import { productIntents } from '../../product-intents.ts';
import { createHash } from 'node:crypto';
import type { ClaimSource, ScriptClaim } from '../../content-contracts.ts';
import { sections, wordCount, type ScriptVersion, type Source } from '../../research-contracts.ts';
import { evidenceText, topicTerms } from '../../research-relevance.ts';
import type { StudioDatabase } from '../database.ts';

const concepts: [RegExp, string][] = [
  [/\b(?:bilaash\w*|subscription|qiim\w*|rukumo?|free|paid|credits?)\b/i, 'pricing limits'],
  [/\b(?:xog\w*|asturna\w*|sirta|privacy|data|training|history)\b/i, 'privacy data'],
  [/\b(?:cilmi\S*\s+baar\w*|deep research|baaritaan\w*)\b/i, 'deep research'],
  [/\b(?:sawir\w*|image\w*|nano banana)\b/i, 'image generation'],
  [/\b(?:muuqaal\w*|fiidiyow\w*|video\w*|veo)\b/i, 'video generation'],
  [/\b(?:cod(?:ka|kaaga|adka|ad|kiisa)?|voice|audio|tts|speech)\b/i, 'speech audio'],
  [/\b(?:dal\w*|wadam\w*|soomaali\w*|regions?|countr\w+|languages?)\b/i, 'availability languages'],
  [/\b(?:dukument\w*|document\w*|fayl\w*|files?|upload\w*)\b/i, 'files upload'],
  [/\b(?:turjum\w*|tarjum\w*|translat\w*)\b/i, 'translation'],
  [/\b(?:barash\w*|arday\w*|cashar\w*|sharax\w*|learn\w*|explain\w*)\b/i, 'learning explanations'],
  [/\b(?:fikrad\w*|qorshe\w*|qorshay\w*|hawl\w*|brainstorm\w*|planning)\b/i, 'brainstorm planning'],
  [/\b(?:programming|coding|kood\w*)\b/i, 'coding'],
  [/\b(?:qaldam\w*|saxnaan\w*|saxnim\w*|mistakes?|inaccura\w*|double.check)\b/i, 'mistakes double-check responses'],
  [/\b(?:qoraal\w*|qori\w*|falanqayn\w*|write\w*|writing|text\w*|koobi\w*)\b/i, 'writing text'],
];
const officialHosts = new Set(['support.google.com', 'blog.google', 'deepmind.google', 'ai.google.dev', 'aistudio.google.com']);
const generic = new Set('google gemini chatgpt openai microsoft apple nvidia samsung maanta tusaale dadka waxaad waxaa waxay awood isticmaali karaa kartaa karnaa'.split(' '));
const distractor = /\b(?:zodiac|constellation|astrology|horoscope|smartphone launch|spacecraft|strategic partnership|data cent(?:er|re))\b/i;
const nonClaim = /^(?:la wadaag|ha iloobin|nala wadaag|raac |fikirkaaga|tell us|watch how|eeg sida|follow |subscribe|share |mahadsanid|waxaan eegaynaa|waad ku mahadsan tahay|hello|welcome|salaan|fadlan)\b/i;
const product = /\b(?:Google Gemini|Gemini|ChatGPT|Claude|Copilot|Windows|Ubuntu|Android|Firefox|Chrome)\b/i;
const gemini = /\bgemini\b/i;

export function productResearchMismatch(query: string, title: string): boolean {
  if (!gemini.test(query)) return false;
  const offTopic = /\b(?:partners? with|partnership|organization and fans|changing the game for|data cent(?:er|re))\b/i;
  const release = /\b(?:new era|our next era|what .{0,18} builders are making)\b/i;
  return (offTopic.test(title) && !offTopic.test(query)) ||
    (release.test(title) && !/\b(?:release|announcement|model|launch|news|version)\b/i.test(query));
}

function wording(script: ScriptVersion) {
  return script.imported?.verbatim ?? sections.map((name) => script.narration[name]).join('\n');
}

export function claimSearchQuery(text: string, subject = '') {
  const productName = text.match(product)?.[0] ?? subject;
  const matched = concepts.filter(([pattern]) => pattern.test(text)).map(([, words]) => words);
  const names = text.match(/\b(?:[A-Z]{2,}|[A-Z][a-z]+[A-Z][A-Za-z]*|\d+(?:\.\d+)?)\b/g) ?? [];
  const details = topicTerms(text).filter((term) => !generic.has(term));
  return [...new Set([productName, ...names, ...(matched.length ? matched : details.slice(0, 5))].filter(Boolean))].join(' ').slice(0, 120);
}

export function extractClaims(script: ScriptVersion): ScriptClaim[] {
  const full = wording(script);
  const topic = full.match(product)?.[0] ?? '';
  const seen = new Set<string>();
  return full.replace(/https?:\/\/\S+/gi, '').split(/(?<=[.!?;])\s+|\r?\n+/).flatMap((line) => {
    const original = line.trim().replace(/^(?:#{1,6}\s*|[-*]\s+|\d+[.)]\s+)/, '');
    const text = evidenceText(original.replace(/^ma ogtahay(?:\s+in)?[,:]?\s+/i, ''));
    if (!text || /^ma ogtahay\??[.!]?$/i.test(original) || (original.endsWith('?') && !/^ma ogtahay\s+in\b/i.test(original)) ||
      nonClaim.test(text.replace(/\s+/g, ' ')) || wordCount(text) < 3 || seen.has(text)) return [];
    seen.add(text);
    const query = claimSearchQuery(text, topic);
    return [{
      id: createHash('sha256').update(text).digest('hex').slice(0, 32), text, query,
      status: 'unverified' as const, excluded: false, note: '', sources: [], supporting: [], feedback: [],
    }];
  });
}

export function approvedResearchClaims(script: ScriptVersion): Pick<ScriptClaim, 'id' | 'text' | 'query'>[] {
  const productName = wording(script).match(product)?.[0];
  return extractClaims(script).flatMap(({ id, text, query }) => {
    const intents = productName ? productIntents(text) : [];
    return intents.length ? intents.map((intent, index) => ({ id: id + '-' + index, text, query: productName + ' ' + intent }))
      : [{ id, text, query }];
  }).slice(0, 30);
}

export function claimEvidenceToken(
  project: string, revision: number, claim: ScriptClaim,
): string {
  return createHash('sha256').update(JSON.stringify([
    project, revision, claim.id, claim.text,
    claim.sources, claim.status, claim.excluded,
    claim.note, claim.supporting, claim.reviewed ?? null,
  ])).digest('hex');
}

export function readClaims(db: StudioDatabase, project: string, script: ScriptVersion): ScriptClaim[] {
  const revision = script.imported?.reviewedRevision ?? script.revision;
  const rows = db.db.prepare('SELECT claim,payload FROM content_claim_checks WHERE project=? AND revision=?').all(project, revision);
  const saved = new Map(rows.map(({ claim, payload }) => [claim, JSON.parse(String(payload)) as ScriptClaim]));
  return extractClaims(script).map((candidate) => {
    const claim = saved.get(candidate.id) ?? candidate;
    return {
      ...claim,
      evidenceToken: claimEvidenceToken(project, script.revision, claim),
    };
  });
}

export function writeClaim(db: StudioDatabase, project: string, revision: number, item: ScriptClaim) {
  const stored = { ...item };
  delete stored.evidenceToken;
  db.db.prepare(`INSERT INTO content_claim_checks VALUES (?,?,?,?) ON CONFLICT(project,revision,claim)
    DO UPDATE SET payload=excluded.payload`).run(project, revision, stored.id, JSON.stringify(stored));
  return {
    ...stored,
    evidenceToken: claimEvidenceToken(project, revision, stored),
  };
}

const geminiHelp = 'https://support.google.com/gemini/';
export function officialClaimLinks(query: string): string[] {
  if (!gemini.test(query)) return [];
  if (/\bapi\b/i.test(query)) return ['https://ai.google.dev/gemini-api/docs'];
  if (/privacy|history|training|\bdata\b/i.test(query)) return [geminiHelp + 'answer/13594961?hl=en',
    'https://blog.google/products-and-platforms/products/gemini/temporary-chats-privacy-controls/'];
  if (/deep research/i.test(query)) return [geminiHelp + 'answer/15719111?hl=en',
    'https://blog.google/products-and-platforms/products/gemini/tips-how-to-use-deep-research/'];
  if (/pricing|limits|availability|languages|free|paid|subscription|credits/i.test(query)) return [geminiHelp + 'answer/16275805?hl=en'];
  if (/upload|documents|uploaded images/i.test(query)) return [geminiHelp + 'answer/14903178?hl=en', geminiHelp + 'answer/13275745?hl=en'];
  if (/debug|code errors|programming/i.test(query)) return [geminiHelp + 'answer/13275745?hl=en', 'https://ai.google.dev/gemini-api/docs'];
  if (/learning|coding|explanations/i.test(query)) return [
    geminiHelp + 'answer/16448384?hl=en',
    'https://blog.google/products-and-platforms/products/gemini/guided-learning-google-gemini/',
    geminiHelp + 'answer/13275745?hl=en',
  ];
  if (/translation|writing|brainstorm|planning|mistakes|responses/i.test(query)) return [
    geminiHelp + 'answer/13275745?hl=en',
    'https://blog.google/products-and-platforms/products/gemini/new-gemini-app-features-march-2025/',
  ];
  return [geminiHelp];
}

export function rankClaimSources(query: string, sources: Source[]): ClaimSource[] {
  const target = topicTerms(query);
  const subject = gemini.test(query) ? 'gemini' : target[0];
  const details = target.filter((word) => word !== subject && !generic.has(word));
  return sources.flatMap((source) => {
    const evidence = evidenceText(source.excerpt);
    const body = source.title + ' ' + evidence;
    const words = new Set(topicTerms(body));
    const excerptWords = new Set(topicTerms(evidence));
    const normalize = (word: string) => ({ writing: 'write', translation: 'translate', learning: 'learn',
      explanations: 'explain', planning: 'plan', coding: 'code', mistakes: 'mistake', responses: 'response' } as Record<string, string>)[word] ??
      word.replace(/s$/, '');
    const excerptTerms = new Set([...excerptWords].map(normalize));
    const overlap = details.filter((word) => excerptTerms.has(normalize(word))).length;
    const host = new URL(source.url).hostname;
    const official = source.kind === 'official' || (gemini.test(query) && officialHosts.has(host));
    if (!evidence || source.kind === 'community' || distractor.test(source.title) || productResearchMismatch(query, source.title) ||
      (subject && !words.has(subject)) || (details.length && !overlap)) return [];
    const kind = official ? 'official' : source.kind === 'publication' ? 'publication' : 'web';
    return [{ score: overlap * 3 + (official ? 12 : 0), source: { url: source.url, title: source.title, excerpt: evidence, kind } as ClaimSource }];
  }).sort((a, b) => b.score - a.score).slice(0, 6).map(({ source }) => source);
}
