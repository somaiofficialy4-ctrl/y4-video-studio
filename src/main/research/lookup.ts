import type { ChatMessage } from '../../ai-contracts.ts';
import type { ResearchReport } from '../../research-contracts.ts';
import { analysisSources, topicTerms } from '../../research-relevance.ts';
import type { ResearchData } from './data.ts';

const idPattern = /\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;
const filler = new Set(('use using write generate create make draft turn into based please my our this that it saved report reports ' +
  'previous earlier prior last latest most recent already script scripts narration somali english language found find open show ' +
  'results findings study analysis analyzed checked what about on there me sec second seconds 60 video existing again from with same ' +
  'short longer concise detailed engaging quick brief looked covered we did useable ready back earlier newest ' +
  'isticmaal adeegso adeegsado samee sameey qor diyaari qoro ii ii sameeyay baaritaankii baaritaankan baaritaanka ' +
  'cilmi cilmibaaristii baaristii hore kaydsan keydsan kaydiyey keydiyey kan kaas kii qorshe muuqaal soomaali afsoomaali qoraalkii qoraalka ' +
  'adigoo isticmaalaya adeegsanaaya adeegsanaayo noo aan aniga eega soo hel tus ugu dambeeyay keliya kooban').split(' '));

const terms = (text: string): string[] => topicTerms(text.replace(idPattern, '')).filter((term) => !filler.has(term));
const reference = /\b(?:reports?|research|study|analysis|baaritaan\w*|baadhitaan\w*|cilmi[- ]?baar\w*)\b/i;
const script = /\b(?:scripts?|narration|screenplay|qoraal\w*|narration-ka|sheeko[- ]?qoraal)\b/i;
const draft = /(?:^draft\b|\bdraft (?:a|an|the|me)\b|\b(?:write|generate|create|make|turn|prepare|qor|qoro|samee\w*|diyaari\w*|u beddel|noqdo)\b)/i;
const lookup = /\b(?:find|show|open|retrieve|findings|analysis|see|read|use|using|soo hel|i tus|i sii|maxaa|halkee|isticmaal\w*)\b/i;

export function localIntent(prompt: string): 'script' | 'view' | null {
  const refersToReport = reference.test(prompt) || idPattern.test(prompt);
  if (script.test(prompt) && refersToReport &&
      (draft.test(prompt) && explicitSavedReference(prompt) || /\b(?:use|using|isticmaal\w*|adeegso)\b/i.test(prompt))) return 'script';
  if ((reference.test(prompt) || idPattern.test(prompt)) && lookup.test(prompt)) return 'view';
  return null;
}

export function explicitSavedReference(prompt: string): boolean {
  return idPattern.test(prompt) || (reference.test(prompt) && /\b(?:saved|previous|earlier|prior|latest|that research|this research|baaritaankii|baaritaankan|cilmi[- ]?baaristii|hore|kaydsan|keydsan)\b/i.test(prompt));
}

export function lookupReport(data: ResearchData, prompt: string, project: string | null, history: ChatMessage[],
  conversation: string): ResearchReport | undefined {
  const exact = prompt.match(idPattern)?.[0].toLowerCase();
  if (exact) {
    try { return data.available(exact, project); } catch { return undefined; }
  }
  const requested = terms(prompt);
  if (requested.length) {
    const phrase = ' ' + requested.join(' ') + ' ';
    const matches = data.candidates(project, requested).flatMap((report) => {
      const title = terms(report.query);
      if (!title.length) return [];
      const overlap = title.filter((word) => requested.includes(word)).length;
      const fullTitle = phrase.includes(' ' + title.join(' ') + ' ');
      if (!overlap || (!fullTitle && overlap < Math.min(2, requested.length))) return [];
      return [{ report, score: (fullTitle ? 40 : 0) + overlap * 4 - (title.length - overlap) }];
    }).sort((a, b) => b.score - a.score);
    return matches[0]?.report;
  }
  if (!reference.test(prompt) && !/\b(?:that|this|same|kaa|kaas|kii)\b/i.test(prompt)) return undefined;
  if (!/\b(?:latest|most recent|newest|ugu dambeey\w*)\b/i.test(prompt)) {
    for (const message of [...history].reverse()) {
      const action = data.action(message.id, conversation);
      const proposed = action?.proposal;
      if (!proposed || !('researchId' in proposed) || !proposed.researchId) continue;
      try { return data.available(proposed.researchId, project); } catch { /* The prior report is outside the current scope. */ }
    }
  }
  return data.reports(project, conversation)[0] ?? data.reports(null)[0];
}

export function researchContext(report: ResearchReport) {
  const sources = analysisSources(report);
  const urls = new Set(sources.map(({ url }) => url));
  return {
    id: report.id, query: report.query, sources,
    analysis: report.analysis?.filter((finding) => finding.sources.length && finding.sources.every((url) => urls.has(url))),
  };
}

export function metadata(report: ResearchReport, project: string | null) {
  const context = researchContext(report);
  return {
    id: report.id, title: report.query.slice(0, 120), scope: project ? 'project' : 'general',
    citationCount: context.sources.length, hasAnalysis: !!context.analysis?.length,
  };
}
