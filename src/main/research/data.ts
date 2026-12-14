import type { DatabaseSync } from 'node:sqlite';
import type { ActionInfo, ProposedAction, ResearchReport, ScriptContent, ScriptVersion, Source, Topics } from '../../research-contracts.ts';

function read<T>(row: { payload?: unknown } | undefined): T | undefined {
  return typeof row?.payload === 'string' ? JSON.parse(row.payload) as T : undefined;
}

export class ResearchData {
  constructor(private readonly db: DatabaseSync) {}

  cached<T>(key: string): { created: number; value: T } | undefined {
    const row = this.db.prepare('SELECT created, payload FROM research_cache WHERE key=?').get(key);
    const value = read<T>(row);
    return row && value !== undefined ? { created: Number(row.created), value } : undefined;
  }

  cache<T>(key: string, value: T, created: number): void {
    this.db.prepare('INSERT OR REPLACE INTO research_cache VALUES (?,?,?)').run(key, created, JSON.stringify(value));
    this.db.exec(`DELETE FROM research_cache WHERE key!='topics' AND key IN (
      SELECT key FROM research_cache WHERE key!='topics'
        AND NOT ((key LIKE 'stock-video:%' OR key LIKE 'media-test-success:%') AND created > unixepoch('subsec') * 1000 - 86400000)
        AND NOT (key LIKE 'media-quota:%' AND json_extract(payload, '$.resetAt') > unixepoch('subsec') * 1000)
        AND NOT (key LIKE 'media-throttle:%' AND
          COALESCE(json_extract(payload, '$.until'), CAST(payload AS REAL)) > unixepoch('subsec') * 1000)
        ORDER BY created DESC, key LIMIT -1 OFFSET 150
    )`);
  }

  topics(): Topics { return this.cached<Topics>('topics')?.value ?? { items: [], checked: null, notes: [] }; }

  reports(project: string | null, conversation: string | null = null): ResearchReport[] {
    const rows = conversation
      ? this.db.prepare(`SELECT payload FROM research_reports WHERE conversation=? OR (project IS NOT NULL AND project=?)
        OR id IN (SELECT report FROM project_research WHERE project=?)
        ORDER BY created DESC, id LIMIT 30`).all(conversation, project, project)
      : this.db.prepare(`SELECT payload FROM research_reports WHERE project IS ?
        OR id IN (SELECT report FROM project_research WHERE project=?)
        ORDER BY CASE WHEN id IN (SELECT report FROM project_research WHERE project=?) THEN 0 ELSE 1 END,
          created DESC, id LIMIT 30`).all(project, project, project);
    return rows.map((row) => read<ResearchReport>(row)!);
  }

  // Restrict cross-project lookup once a conversation is linked. General reports remain reusable.
  candidates(project: string | null, words: string[] = []): ResearchReport[] {
    const rows = this.db.prepare(`SELECT payload FROM research_reports
      WHERE (? IS NULL OR project IS NULL OR project=? OR id IN (SELECT report FROM project_research WHERE project=?))
        AND (?='[]' OR EXISTS (SELECT 1 FROM json_each(?) WHERE instr(lower(json_extract(payload,'$.query')),value)>0))
      ORDER BY CASE WHEN project=? THEN 0 ELSE 1 END, created DESC, id LIMIT 100`)
      .all(project, project, project, JSON.stringify(words), JSON.stringify(words), project);
    return rows.map((row) => read<ResearchReport>(row)!);
  }

  available(id: string, project: string | null): ResearchReport {
    const row = this.db.prepare(`SELECT payload FROM research_reports WHERE id=?
      AND (? IS NULL OR project IS NULL OR project=? OR id IN (SELECT report FROM project_research WHERE project=?))`)
      .get(id, project, project, project);
    const report = read<ResearchReport>(row);
    if (!report) throw new Error('That saved report is unavailable in this conversation.');
    return report;
  }

  link(project: string, id: string): void {
    this.db.prepare('INSERT OR IGNORE INTO project_research(project, report) VALUES (?,?)').run(project, id);
  }

  report(id: string): ResearchReport {
    const report = read<ResearchReport>(this.db.prepare('SELECT payload FROM research_reports WHERE id=?').get(id));
    if (!report) throw new Error('Research report could not be found.');
    return report;
  }

  scope(id: string): { project: string | null; conversation: string | null } {
    const row = this.db.prepare('SELECT project, conversation FROM research_reports WHERE id=?').get(id);
    if (!row) throw new Error('Research report could not be found.');
    return { project: typeof row.project === 'string' ? row.project : null,
      conversation: typeof row.conversation === 'string' ? row.conversation : null };
  }

  addReport(project: string | null, conversation: string | null, report: ResearchReport): void {
    this.db.prepare('INSERT INTO research_reports VALUES (?,?,?,?,?)')
      .run(report.id, project, conversation, report.created, JSON.stringify(report));
  }

  verify(id: string, index: number, verified: boolean): ResearchReport {
    const report = this.report(id);
    const claim = report.claims[index];
    if (!claim) throw new Error('Claim could not be found.');
    claim.status = verified ? 'user-verified' : claimStatus(claim.text, report.sources.find(({ url }) => url === claim.sourceUrl)?.kind);
    this.updateReport(report);
    return report;
  }

  updateReport(report: ResearchReport): void {
    this.db.prepare('UPDATE research_reports SET payload=? WHERE id=?').run(JSON.stringify(report), report.id);
  }

  latest(project: string): ScriptVersion | undefined {
    return read<ScriptVersion>(this.db.prepare('SELECT payload FROM script_versions WHERE project=? ORDER BY revision DESC LIMIT 1').get(project));
  }

  versions(project: string): ScriptVersion[] {
    return this.db.prepare('SELECT payload FROM script_versions WHERE project=? ORDER BY revision DESC LIMIT 50').all(project)
      .map((row) => read<ScriptVersion>(row)!);
  }

  version(project: string, revision: number): ScriptVersion | undefined {
    return read<ScriptVersion>(this.db.prepare('SELECT payload FROM script_versions WHERE project=? AND revision=?').get(project, revision));
  }

  addVersion(project: string, revision: number, content: ScriptContent & Pick<ScriptVersion, 'imported'>, state: ScriptVersion['state'],
    origin: ScriptVersion['origin']): ScriptVersion {
    const version: ScriptVersion = { ...content, revision: revision + 1, state, origin, created: Date.now() };
    this.db.exec('SAVEPOINT script_version_claims');
    try {
      const result = this.db.prepare(`INSERT INTO script_versions(project, revision, payload)
        SELECT ?, ?, ? WHERE (SELECT COALESCE(MAX(revision),0) FROM script_versions WHERE project=?)=?`)
        .run(project, version.revision, JSON.stringify(version), project, revision);
      if (!result.changes) throw new Error('This script changed. Reload it before saving.');

      if (state === 'approved' && origin === 'review' && !version.imported) {
        const previous = this.version(project, revision);
        const unchangedDraft = previous?.state === 'draft' &&
          !previous.imported &&
          JSON.stringify(previous.narration) === JSON.stringify(version.narration) &&
          JSON.stringify(previous.citations) === JSON.stringify(version.citations) &&
          previous.onScreen === version.onScreen &&
          previous.publicationHeadline === version.publicationHeadline;

        // Transfer claim reviews only for an unchanged draft.
        // Other versions start without inherited claim verification.
        if (unchangedDraft) {
          this.db.prepare(`INSERT INTO content_claim_checks(project, revision, claim, payload)
            SELECT project, ?, claim, payload FROM content_claim_checks
            WHERE project=? AND revision=?`)
            .run(version.revision, project, revision);
        }
      }

      this.db.exec('RELEASE SAVEPOINT script_version_claims');
      return version;
    } catch (error) {
      this.db.exec('ROLLBACK TO SAVEPOINT script_version_claims');
      this.db.exec('RELEASE SAVEPOINT script_version_claims');
      throw error;
    }
  }

  action(message: number, conversation: string): ActionInfo | undefined {
    const row = this.db.prepare(`SELECT a.payload, a.result, p.project FROM production_actions a
      JOIN chat_messages m ON m.id=a.message LEFT JOIN action_projects p ON p.message=a.message
      WHERE a.message=? AND m.conversation=? AND m.state='complete'`)
      .get(message, conversation);
    const proposal = read<ProposedAction>(row);
    return proposal ? { proposal, result: typeof row?.result === 'string' ? row.result : null,
      targetProject: typeof row?.project === 'string' ? row.project : undefined } : undefined;
  }

  addAction(message: number, proposal: ProposedAction): void {
    this.db.prepare('INSERT INTO production_actions (message,payload) VALUES (?,?)').run(message, JSON.stringify(proposal));
  }

  finishAction(message: number, result: string): void {
    if (!this.db.prepare('UPDATE production_actions SET result=? WHERE message=?').run(result, message).changes) {
      throw new Error('The assistant action could not be saved.');
    }
  }

  setActionProject(message: number, project: string): void {
    this.db.prepare('INSERT INTO action_projects VALUES (?,?)').run(message, project);
  }
}

export function claimStatus(text: string, source: Source['kind'] | undefined): ClaimStatus {
  if (/\b(?:rumou?rs?|allegedly|unconfirmed|reportedly|speculat\w*|leak(?:ed|s)?|aan la xaqiijin)\b/i.test(text)) return 'rumor or speculation';
  return source === 'publication' || source === 'official' ? 'source-reported' : 'unverified';
}
type ClaimStatus = ResearchReport['claims'][number]['status'];
