import type { ScriptVersion } from '../research-contracts.ts';

const cta = /\bfollow\s+me\b/i;

function clean(line: string) {
  const text = line.trim().replace(/^#{1,6}\s+/, '').replace(/^(?:headline|title|cinwaan)\s*:\s*/i, '').trim();
  return text.length > 3 && text.length <= 100 && /\p{L}/u.test(text) &&
    !cta.test(text) && !/[<>\x00-\x1f]/.test(text) ? text : undefined;
}

export function publicationHeadline(script: ScriptVersion | undefined, draft: boolean) {
  if (!draft && script?.state === 'approved') {
    const explicit = clean(script.publicationHeadline ?? '');
    if (explicit) return explicit;
    const legacy = script.onScreen.split(/\r?\n/).map(clean).find(Boolean);
    if (legacy) return legacy;
    const hook = script.narration.hook.replace(/^ma\s+ogtahay(?:\s+in)?[\s?!.,:–-]*/i, '');
    const firstSentence = [hook, script.narration.body].flatMap((section) => section.split(/(?<=[.!?])\s+|\n/))
      .map(clean).find(Boolean);
    if (firstSentence) return firstSentence[0].toUpperCase() + firstSentence.slice(1);
  }
  return 'Y4 Video Studio';
}
