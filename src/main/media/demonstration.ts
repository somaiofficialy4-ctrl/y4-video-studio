import { publicUrl } from '../research/public-web.ts';
import { footageFeatures, interfaceSubject } from './search-terms.ts';

export interface DemoFocus {
  product: string;
  features: string[];
}

export function demoFocus(narration: string, topic: string): DemoFocus | undefined {
  const product = interfaceSubject(narration) ?? interfaceSubject(topic);
  const features = footageFeatures(narration).slice(0, 4);
  return product && features.length ? { product, features } : undefined;
}

export function publicPath(candidate: URL) {
  try {
    const path = decodeURIComponent(candidate.pathname);
    return !/\/(?:log[-_]?in|sign[-_]?in|accounts?|checkout|oauth2?|auth|register|sign[-_]?up|payments?|logout|dashboard|settings|private)(?:[/.;]|$)/i.test(path);
  } catch { return false; }
}

export function demoScore(text: string, focus: DemoFocus) {
  const subject = interfaceSubject(text);
  const normalize = (name: string) => name.toLowerCase().replace(/^(google|microsoft|adobe) /, '').replace(/ [23](\.\d)?$/, '');
  if (subject && normalize(subject) !== normalize(focus.product)) return 0;
  const found = footageFeatures(text);
  const hits = focus.features.filter((feature) => found.includes(feature)).length;
  return hits ? hits * 10 + Number(!!subject) : 0;
}

export function demoLinks(origin: URL, links: { href: string; text: string }[], focus?: DemoFocus) {
  const ranked = new Map<string, number>();
  for (const { href, text } of links.slice(0, 100)) {
    try {
      const target = publicUrl(href);
      if (target.origin !== origin.origin || target.pathname === origin.pathname || target.search || !publicPath(target)) continue;
      const label = text.slice(0, 240) + ' ' + decodeURIComponent(target.pathname).replace(/[-_/]/g, ' ');
      const demo = /\b(?:demo|features|tutorial|documentation|docs|overview|walkthrough|guide|help)\b/i.test(label);
      const relevance = focus ? demoScore(label, focus) : 0;
      if (focus ? !relevance : !demo) continue;
      ranked.set(target.href, Math.max(ranked.get(target.href) ?? 0, relevance + Number(demo)));
    } catch { /* Ignore malformed and non-public links. */ }
  }
  return [...ranked].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([href]) => new URL(href));
}
