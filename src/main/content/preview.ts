import { hasY4Hook } from '../../content-contracts.ts';
import { sections, type ScriptVersion } from '../../research-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import { ResearchData } from '../research/data.ts';
import { readImportReview } from './review.ts';

export function approvedVersion(db: StudioDatabase, project: string) {
  const latest = new ResearchData(db.db).latest(project);
  return latest?.state === 'approved' && (!latest.imported || readImportReview(db, project, latest)) ? latest : undefined;
}

export function canPreviewScript(script: ScriptVersion | undefined): script is ScriptVersion {
  return !!script?.imported && script.state !== 'rejected' && script.imported.language === 'Somali' &&
    hasY4Hook(script.narration.hook) && sections.every((name) => !!script.narration[name].trim()) &&
    !/[<>]/.test(script.imported.verbatim ?? sections.map((name) => script.narration[name]).join(' '));
}

export function draftPreviewVersion(db: StudioDatabase, project: string) {
  const active = db.db.prepare('SELECT revision FROM content_preview WHERE project=?').get(project);
  if (!active) return undefined;
  const latest = new ResearchData(db.db).latest(project);
  if (active.revision !== latest?.revision || !canPreviewScript(latest) ||
    (latest.state === 'approved' && readImportReview(db, project, latest))) return undefined;
  return latest;
}

export function workingVersion(db: StudioDatabase, project: string) {
  return approvedVersion(db, project) ?? draftPreviewVersion(db, project);
}

export function enableDraftPreview(db: StudioDatabase, project: string, revision: number) {
  db.open(project);
  const latest = new ResearchData(db.db).latest(project);
  if (latest?.revision !== revision || !canPreviewScript(latest) || approvedVersion(db, project)) {
    throw new Error('Save a complete Somali imported draft beginning “Ma ogtahay” and remove speech markup before continuing.');
  }
  db.db.prepare(`INSERT INTO content_preview VALUES (?,?) ON CONFLICT(project) DO UPDATE SET revision=excluded.revision`)
    .run(project, revision);
}
