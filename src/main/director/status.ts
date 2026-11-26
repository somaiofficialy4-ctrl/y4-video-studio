import type { productionContext } from './context.ts';

export type ProductionSnapshot = ReturnType<typeof productionContext>;
type Language = 'so' | 'en';

const project = /\b(?:project(?:-kan|kan|ka)?|mashruuc\w*|production|export|publication|daabacaad\w*)\b/i;
const details = /\b(?:qoraal\w*|script|narration|cod(?:ka|kiisa|kaaga)?|voiceover|muddada|scenes?|storyboard|muuqaal\w*|footage|timeline|revision\w*|typography|blockers?|readiness|ready|approval\w*|ansix\w*|ka dhiman)\b/i;
const read = /\b(?:review|inspect|check|summari[sz]e|list|show|tell|what|which|how (?:long|many|far)|is .* ready|status|readiness|dib u eeg|eeg|fiiri|hubi|i{1,2} sheeg(?:taa|to|i)?|i{1,2} tus|soo koob|maxaa|immisa|imisa|intee|xaalad\w*|ka dhiman)\b/i;
const explicitReview = /\b(?:status|readiness|xaalad\w*|review|inspect|check|summari[sz]e|dib u eeg|fiiri|eeg|soo koob)\b/i;
const contextualDetail = /\b(?:saved|current|existing|approved|accepted|missing|remaining|kaydsan|keydsan|hadda|jira|ansixiyey|ansixiyay|ansixisan|muddada|tirada|ka dhiman)\b/i;
const research = /\b(?:research(?:\s+id)?|reports?|baaritaan\w*|baadhitaan\w*|cilmi[- ]?baar\w*)\b/i;
const action = /\b(?:generate|regenerate|write|draft (?:a|an|the|me)|rewrite|create|replace|delete|remove|change|apply|assign|approve|download|render|publish|search for|look up|find (?:new |more )?(?:footage|sources|evidence)|samee|qor|qoro|qorshee|beddel|tirtir|ka saar|diyaari|raadi|baar|baadh|ansixi|soo saar|soo dejiso)\b/i;

export function projectStatusLanguage(prompt: string): Language | null {
  const request = prompt.normalize('NFKC')
    .replace(/\b(?:do not|don't|dont|never)\s+(?:make (?:any )?changes|change|modify|edit|run\s+(?:any\s+)?research|research)\b/gi, '')
    .replace(/\b(?:waxba|wax)\s+ha\s+(?:beddelin|bedelin|taaban|tirtirin|samayn)\b/gi, '');
  if (action.test(request) || research.test(request) || !read.test(request) ||
    !(project.test(request) && (details.test(request) || explicitReview.test(request)) || details.test(request) && (contextualDetail.test(request) ||
      /\b(?:how (?:long|many)|immisa|imisa|intee)\b/i.test(request)))) return null;
  if (/\b(?:answer|reply|respond) in English\b|\b(?:ku jawaab|iigu jawaab)\s+(?:af )?ingiriisi\b/i.test(prompt)) return 'en';
  if (/\b(?:answer|reply|respond) in Somali\b/i.test(prompt)) return 'so';
  return /\b(?:dib u eeg|i{1,2} sheeg(?:taa|to|i)?|i{1,2} tus|soo koob|maxaa|immisa|imisa|intee|xaalad\w*|mashruuc\w*|muddada|qoraalka|ka dhiman|kaydsan|keydsan|eeg|fiiri|hubi|muuqaal\w*|ansix\w*|codka)\b/i.test(prompt) ? 'so' : 'en';
}

export function unavailableStatus(language: Language, linked: boolean) {
  if (language === 'so') return linked
    ? 'Xaaladda mashruuca hadda lama akhrin karo.'
    : 'Ku xidh wada hadalkan mashruuca aad rabto in dib loo eego.';
  return linked ? 'The current project status could not be read.' : 'Link this conversation to the project you want to review.';
}

export function describeProjectStatus(name: string, snapshot: ProductionSnapshot, language: Language) {
  const { script, narration, storyboard, footage, timeline, design, approvals, productionBlockers } = snapshot;
  const so = language === 'so';
  const seconds = narration.accepted?.seconds ?? narration.acceptedForCurrentStoryboardSeconds;
  const state = (value: string) => so ? ({ approved: 'waa la ansixiyey', draft: 'qabyo ah', outdated: 'ansixintii hore way dhacday',
    rejected: 'waa la diiday' } as Record<string, string>)[value] ?? value : value;
  const rows = [
    so ? `Mashruuca: ${name}` : `Project: ${name}`,
    script ? (so ? `Qoraalka kaydsan: nooca ${script.revision}, ${state(script.savedStatus)}` : `Saved script: revision ${script.revision}, ${state(script.savedStatus)}`) +
      (script.imported ? (so ? ' · la soo geliyey' : ' · imported') : '') +
      (script.language ? ` · ${so && script.language === 'Somali' ? 'Soomaali' : script.language}` : '') +
      (script.savedStatus === 'approved' && !script.approvedForProduction ?
        (so ? ' · hubinta wax-soo-saarku weli way dhiman tahay' : ' · production verification is still required') : '') +
      (script.approvedHeadline ? ` · ${script.approvedHeadline}` : '') :
      so ? 'Qoraal kaydsan ma jiro.' : 'There is no saved script.',
    seconds != null ? (so ? `Codka la aqbalay: ${seconds.toFixed(2)} ilbiriqsi` : `Accepted narration: ${seconds.toFixed(2)} seconds`) :
      so ? `Cod la aqbalay lama helin. Duubis kaydsan: ${narration.savedTakes}.` :
        `No accepted narration was found for the current script. Saved takes: ${narration.savedTakes}.`,
    so ? `Storyboard: ${storyboard.sceneCount} muuqaal. Muuqaallo la ansixiyey: ${footage.approved}; diyaar u ah storyboard-ka: ${footage.availableForStoryboard}.` :
      `Storyboard: ${storyboard.sceneCount} scenes. Approved footage: ${footage.approved}; available to the storyboard: ${footage.availableForStoryboard}.`,
    timeline.revision === null ? (so ? 'Timeline kaydsan ma jiro.' : 'There is no saved timeline.') :
      (so ? `Timeline: nooca ${timeline.revision}, ${timeline.sceneCount} muuqaal.` :
        `Timeline: revision ${timeline.revision}, ${timeline.sceneCount} scenes.`),
    so ? `Naqshadda: ${design.template}, ${state(design.approval)}. Dib-u-eegista wax-soo-saarka: ${approvals.reviewedOrientations.length}/2.` :
      `Design: ${design.template}, ${state(design.approval)}. Production reviews: ${approvals.reviewedOrientations.length}/2.`,
  ];
  if (approvals.finalCurrent) rows.push(so ? 'Wax-soo-saarka kama dambaysta ah waa la ansixiyey.' : 'Final production approval is current.');
  if (timeline.overrides.length) rows.push(so ? `Habayn gaar ah: ${timeline.overrides.length} muuqaal.` :
    `Scene overrides: ${timeline.overrides.length}.`);
  if (productionBlockers.length) {
    rows.push(so ? 'Waxa ka dhiman wax-soo-saarka:' : 'Production blockers:');
    for (const blocker of productionBlockers) rows.push('- ' + (so && /For a 60-second export/.test(blocker)
      ? `Muuqaalka kama dambaysta ah ee 60 ilbiriqsi ah wuxuu u baahan yahay cod la ansixiyey oo 58–60 ilbiriqsi ah iyo muuqaallo la jaanqaadaya.`
      : blocker));
  } else rows.push(so ? 'Ma jiraan caqabado wax-soo-saar oo kaydsan.' : 'No production blockers are recorded.');
  return rows.join('\n\n');
}
