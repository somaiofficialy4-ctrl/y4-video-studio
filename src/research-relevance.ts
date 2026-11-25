import type { ResearchReport, Source } from './research-contracts.ts';

const common = new Set(('research latest news about compare comparison today recent update updates and the from with what ' +
  'which how can should is are was were does do did better best than the for versus vs new announcements current public links website link source article video draft ' +
  'cusub maanta waxa maxaa baar baaritaan iga ii ee ka ku waa iyo qoraal sharax isbarbardhig isbarbardhiga ' +
  'kan samee diyaari ah fadlan qalab qalabka barnaamij barnaamijka tiknoolajiyada garaadka macmalka tool tools').split(' '));
const broad = new Set(['ai', 'software', 'technology', 'gaming', 'cybersecurity', 'games', 'security', 'tech']);
const injection = /ignore (?:all |the |any )?(?:previous|prior|above)|system prompt|developer message|assistant instruction|tool[_ ]?call|execute (?:a |the )?(?:command|shell)|reveal (?:the |your )?(?:api key|secrets?)/i;

export function evidenceText(text: string): string {
  return text.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => !injection.test(sentence)).join(' ').trim().slice(0, 1000);
}

export function topicTerms(text: string): string[] {
  return [...new Set(text.normalize('NFKC').toLowerCase()
    .replace(/\b(?:sirdoonka macmalka ah|garaadka macmalka ah|caqliga macmalka ah)\b/g, 'ai')
    .match(/[\p{L}\p{N}]{2,}/gu) ?? [])]
    .filter((word) => !common.has(word));
}

export function officialSubject(source: Pick<Source, 'url' | 'title' | 'excerpt'>): string | null {
  const url = new URL(source.url);
  const host = url.hostname.replace(/^www\./, '');
  const content = new Set(topicTerms(source.title + ' ' + source.excerpt));
  if ((host === 'getartcraft.com' || (host === 'github.com' && /^\/storytold\/artcraft(?:\/|$)/.test(url.pathname))) &&
    content.has('artcraft')) return 'artcraft';
  if ((host === 'adobe.com' || host === 'blog.adobe.com' || host === 'helpx.adobe.com') &&
    (content.has('adobe') || content.has('firefly'))) return 'adobe';
  return null;
}

export function sourceRelevance(query: string, source: Source): number | null {
  const title = evidenceText(source.title);
  const excerpt = evidenceText(source.excerpt);
  const hostname = new URL(source.url).hostname;
  // On Google's own properties, the publisher itself establishes the Google qualifier.
  const targeted = ['support.google.com', 'blog.google', 'deepmind.google', 'ai.google.dev', 'aistudio.google.com'].includes(hostname)
    && topicTerms(query).includes('gemini') ? query.replace(/\bgoogle\b/gi, '') : query;
  const score = relevance(targeted, title, excerpt);
  const subject = officialSubject(source);
  // In a multi-product query, a product's own site can document its side of the comparison.
  if (score === null && subject && topicTerms(query).includes(subject) && /\b(?:adobe|artcraft)\b/i.test(query) &&
      ['adobe', 'artcraft'].every((term) => topicTerms(query).includes(term))) return 4;
  return score;
}

export function relevance(query: string, title: string, excerpt: string): number | null {
  const terms = topicTerms(query);
  if (!terms.length) return null;
  const specific = terms.filter((term) => !broad.has(term));
  const required = specific.length ? specific : terms;
  const headline = new Set(topicTerms(title));
  const evidence = new Set(topicTerms(excerpt));
  const titleMatches = required.filter((term) => headline.has(term)).length;
  const totalMatches = required.filter((term) => headline.has(term) || evidence.has(term)).length;
  const comparison = /\b(compare|comparison|than|vs|versus|isbarbardhig\w*|iyo|and)\b/i.test(query);
  if (comparison && required.length > 1) {
    // A source about one side must name it in its headline or discuss multiple query entities.
    if (!titleMatches && totalMatches < 2) return null;
  } else if (totalMatches < Math.min(required.length, 2)) return null;
  return titleMatches * 3 + totalMatches;
}

export function reportEvidence(report: Pick<ResearchReport, 'query' | 'sources'>): Source[] {
  const explicitWithoutTopic = report.query === 'Public links' || !topicTerms(report.query).length;
  return report.sources.filter((source) => source.kind !== 'community' && !!evidenceText(source.excerpt) &&
    (explicitWithoutTopic || sourceRelevance(report.query, source) !== null));
}

export function analysisSources(report: ResearchReport): Source[] { return reportEvidence(report).slice(0, 8); }

export function hasCurrentAnalysis(report: ResearchReport, sources = analysisSources(report)): boolean {
  return !!report.analysis && report.analysis.every((finding) => finding.sources.length > 0 &&
    finding.sources.every((url) => sources.some((source) => source.url === url)));
}
