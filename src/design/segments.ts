import type { TemplateId } from './catalog.ts';
import type { DesignState } from './contracts.ts';
import { hyperframesTemplate } from './hyperframes.ts';

export function projectTemplate(state: Pick<DesignState, 'settings' | 'recommendation'>): TemplateId {
  return state.settings.template === 'automatic' ? state.recommendation : state.settings.template;
}

export function needsEncodedPreview(state: Pick<DesignState, 'settings' | 'recommendation' | 'manifest'>) {
  return projectTemplate(state) === hyperframesTemplate.id || state.manifest.scenes.some(({ template }) => template !== undefined);
}

export function closingTemplateIssue(state: Pick<DesignState, 'settings' | 'recommendation' | 'manifest'>, outroFrom: number) {
  const fallback = projectTemplate(state);
  let previous = fallback;
  for (const scene of state.manifest.scenes) {
    if (scene.branding) break;
    const template = scene.template ?? fallback;
    if (scene.from > outroFrom && template !== previous) {
      return 'Use the same template for scenes that begin during the branded outro, or move the cut before it.';
    }
    previous = template;
  }
  return undefined;
}

export function visualSegments(state: DesignState, from: number, end: number, outroFrom: number) {
  const issue = closingTemplateIssue(state, outroFrom);
  if (issue) throw new Error(issue);
  const fallback = projectTemplate(state);
  const runs: { from: number; end: number; template: TemplateId }[] = [];
  const append = (start: number, stop: number, template: TemplateId) => {
    const left = Math.max(from, start);
    const right = Math.min(end, stop);
    if (left >= right) return;
    const last = runs.at(-1);
    if (last?.template === template && last.end === left) last.end = right;
    else runs.push({ from: left, end: right, template });
  };
  let cursor = 0;
  let previous = fallback;
  for (const scene of state.manifest.scenes) {
    if (scene.branding || scene.from >= end) break;
    const template = scene.template ?? fallback;
    append(cursor, scene.from, previous);
    const next = scene.from + scene.frames;
    append(scene.from, next, template);
    previous = template;
    cursor = next;
  }
  append(cursor, end, previous);
  return runs;
}
