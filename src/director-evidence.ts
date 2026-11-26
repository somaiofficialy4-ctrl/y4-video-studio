import type { ResearchReport } from './research-contracts.ts';

const significantWords = (text: string) => new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? [])
  .filter((word) => !['about', 'from', 'with', 'this', 'that', 'waxaa', 'iyada'].includes(word)));
const values = (text: string) => [...new Set(text.match(/\b\d+(?:\.\d+)?\s*%|\b(?:19|20)\d{2}\b/g) ?? [])].map((value) => value.replace(/\s/g, '')).sort().join(',');

export function evidenceSignals(report: ResearchReport, asOf = Date.now()) {
  const flags: string[] = [];
  const sources = new Map(report.sources.map((source) => [source.url, source]));
  const unconfirmed = report.claims.filter(({ status, sourceUrl }) => status !== 'user-verified' || !sources.has(sourceUrl));
  if (unconfirmed.length) flags.push(`${unconfirmed.length} claim(s) need human verification or a supporting source.`);
  const dated = report.sources.map(({ published }) => published ? Date.parse(published) : NaN).filter(Number.isFinite);
  if (dated.length && dated.every((date) => asOf - date > 365 * 86_400_000)) {
    flags.push('All dated sources are over a year old. Check freshness for claims about current products or policies.');
  }
  if (report.sources.some(({ published }) => !published || !Number.isFinite(Date.parse(published)))) {
    flags.push('At least one source has an unknown publication date.');
  }
  const compared = report.claims.slice(0, 30).flatMap((claim) => {
    const figures = values(claim.text);
    return figures ? [{ ...claim, figures, terms: significantWords(claim.text) }] : [];
  });
  for (const [index, first] of compared.entries()) {
    if (compared.slice(index + 1).some((second) => second.sourceUrl !== first.sourceUrl && second.figures !== first.figures &&
      first.terms.size >= 3 && [...first.terms].filter((term) => second.terms.has(term)).length >= Math.max(3, Math.ceil(first.terms.size * .7)))) {
      flags.push('Similar claims cite different years or percentages. Compare dates, scope and denominators before deciding whether they conflict.');
      break;
    }
  }
  return flags;
}
