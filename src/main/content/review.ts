import type { ImportReview } from '../../content-contracts.ts';
import type { ScriptVersion } from '../../research-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import { ResearchData } from '../research/data.ts';

type StoredReview = ImportReview & { claims: { text: string; url: string }[] };

export function readImportReview(studio: StudioDatabase, project: string, script: ScriptVersion): ImportReview | null {
  if (!script.imported) return null;
  const row = studio.db.prepare('SELECT payload FROM content_reviews WHERE project=? AND revision=?')
    .get(project, script.imported.reviewedRevision ?? script.revision);
  if (typeof row?.payload !== 'string') return null;
  const { claims, ...review } = JSON.parse(row.payload) as StoredReview;
  const research = new ResearchData(studio.db);
  const valid = review.evidence.length === claims.length && review.evidence.every(({ report, index }, position) => {
    try {
      const current = research.available(report, project).claims[index];
      return current?.status === 'user-verified' && current.text === claims[position].text && current.sourceUrl === claims[position].url;
    } catch { return false; }
  });
  return valid ? review : null;
}

export function recordImportReview(studio: StudioDatabase, project: string, script: ScriptVersion, review: ImportReview) {
  const research = new ResearchData(studio.db);
  const claims = review.evidence.map(({ report, index }) => {
    const claim = research.available(report, project).claims[index];
    if (claim?.status !== 'user-verified') throw new Error('Check the selected claims in Research Center first.');
    return { text: claim.text, url: claim.sourceUrl };
  });
  studio.db.prepare(`INSERT INTO content_reviews VALUES (?,?,?) ON CONFLICT(project,revision)
    DO UPDATE SET payload=excluded.payload`).run(project, script.revision, JSON.stringify({ ...review, claims }));
  return review;
}
