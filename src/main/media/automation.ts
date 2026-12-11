import { compareFootage } from './search-results.ts';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { load } from 'cheerio';
import { maxFootageGrants, type FootageProvider, type MediaCandidate, type OfficialFootageSource, type SceneTiming } from '../../media-contracts.ts';
import type { ResearchReport, ScriptVersion } from '../../research-contracts.ts';
import { publisherSeeds } from '../research/discovery.ts';
import { publicUrl } from '../research/public-web.ts';
import { sceneMatchScore } from './plan.ts';
import { demoFocus, demoScore, publicPath } from './demonstration.ts';
import { verifiedFeatureClaims, type FootageQuery } from './search-terms.ts';

export const directVideoExtensions = ['.mp4', '.mov', '.webm', '.mkv'];
const promotional = /\b(?:promo(?:tional)?|trailer|teaser|gameplay|demonstration|demo)\b/i;

export function officialFootageSources(scenes: SceneTiming[], reports: ResearchReport[], topic: (text: string) => string = () => '', script?: ScriptVersion): OfficialFootageSource[] {
  const saved = reports.flatMap(({ sources }) => sources.filter(({ kind }) => kind === 'official'));
  const offers = new Map<string, OfficialFootageSource>();
  for (const scene of scenes) {
    if (scene.branding) continue;
    const focus = demoFocus(scene.narration, topic(scene.narration));
    const sources = [...saved, ...publisherSeeds(focus?.product ?? scene.narration)];
    if (focus) {
      const cited = new Set(verifiedFeatureClaims(scene.narration, script, reports)
        .filter(({ text }) => demoScore(text, focus)).map(({ sourceUrl }) => sourceUrl));
      const priority = (source: { url: string; title: string }) => Number(cited.has(source.url)) * 50 + demoScore(source.title, focus);
      sources.sort((a, b) => priority(b) - priority(a));
    }
    for (const { title, url } of sources) {
      if (sceneMatchScore(focus?.product ?? scene.narration, title) < 20) continue;
      try {
        const target = publicUrl(url);
        if (!publicPath(target)) continue;
        const existing = offers.get(target.href);
        if (existing) {
          if (!existing.scenes.includes(scene.index)) existing.scenes.push(scene.index);
        } else if (offers.size < maxFootageGrants) {
          offers.set(target.href, { id: createHash('sha256').update(target.href).digest('hex'),
            title, url: target.href, scenes: [scene.index] });
        }
      } catch { /* Saved sources may be unavailable to public capture. */ }
    }
  }
  return [...offers.values()];
}

export function promotionalLink(page: URL, html: string): URL | null {
  const $ = load(html);
  for (const element of $('a[href]').slice(0, 200).toArray()) {
    const link = $(element);
    const label = link.text();
    if ((link.attr('download') === undefined && !/\bdownload\b/i.test(label)) ||
        !promotional.test(label + ' ' + (link.attr('download') ?? ''))) continue;
    try {
      const target = publicUrl(new URL(link.attr('href')!, page).href);
      if (target.origin === page.origin && !target.search &&
          directVideoExtensions.includes(extname(target.pathname).toLowerCase())) return target;
    } catch { /* Ignore links outside the public download policy. */ }
  }
  return null;
}

export async function stageSearchCandidates(input: {
  narration: string; queries: FootageQuery[]; providers: FootageProvider[];
  canStage: () => boolean;
  search: (query: FootageQuery, provider: FootageProvider) => Promise<MediaCandidate[]>;
  stage: (candidate: MediaCandidate) => Promise<void>;
}): Promise<void> {
  const deferred = new Map<string, MediaCandidate>();
  async function stageDeferred() {
    for (const candidate of [...deferred.values()].sort(compareFootage)) {
      if (!input.canStage()) break;
      await input.stage(candidate);
    }
    deferred.clear();
  }
  for (const query of input.queries) {
    if (!input.canStage()) break;
    if (query.kind === 'broader' && deferred.size) await stageDeferred();
    const combined = new Map<string, MediaCandidate>();
    for (const provider of input.providers) {
      for (const item of await input.search(query, provider)) {
        const previous = combined.get(item.id);
        if (!previous || compareFootage(item, previous) < 0) combined.set(item.id, item);
      }
    }
    for (const candidate of [...combined.values()].sort(compareFootage)) {
      if (!input.canStage()) break;
      const evidence = [candidate.title, candidate.description].filter(Boolean).join(' ');
      if (!sceneMatchScore(input.narration, evidence)) continue;
      if (query.kind === 'exact' && candidate.footageKind !== 'product-demo') deferred.set(candidate.id, candidate);
      else await input.stage(candidate);
    }
  }
  await stageDeferred();
}
