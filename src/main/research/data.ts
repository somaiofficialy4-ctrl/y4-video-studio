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
      SELECT key FROM research_cache WHERE key!='topics' ORDER BY created DESC, key LIMIT -1 OFFSET 150
    )`);
  }

  topics(): Topics { return this.cached<Topics>('topics')?.value ?? { items: [], checked: null, notes: [] }; }

  reports(project: string | null, conversation: string | null = null): ResearchReport[] {
    const rows = conversation
      ? this.db.prepare(`SELECT payload FROM research_reports WHERE conversation=? OR (project IS NOT NULL AND project=?)
        ORDER BY created DESC, id LIMIT 30`).all(conversation, project)
      : this.db.prepare('SELECT payload FROM research_reports WHERE project IS ? ORDER BY created DESC, id LIMIT 30').all(project);
    return rows.map((row) => read<ResearchReport>(row)!);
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

  versions(project: string): ScriptVersion[] {
    return this.db.prepare('SELECT payload FROM script_versions WHERE project=? ORDER BY revision DESC LIMIT 50').all(project)
      .map((row) => read<ScriptVersion>(row)!);
  }

  version(project: string, revision: number): ScriptVersion | undefined {
    return read<ScriptVersion>(this.db.prepare('SELECT payload FROM script_versions WHERE project=? AND revision=?').get(project, revision));
  }

  addVersion(project: string, revision: number, content: ScriptContent, state: ScriptVersion['state'],
    origin: ScriptVersion['origin']): ScriptVersion {
    const version: ScriptVersion = { ...content, revision: revision + 1, state, origin, created: Date.now() };
    const result = this.db.prepare(`INSERT INTO script_versions(project, revision, payload)
      SELECT ?, ?, ? WHERE (SELECT COALESCE(MAX(revision),0) FROM script_versions WHERE project=?)=?`)
      .run(project, version.revision, JSON.stringify(version), project, revision);
    if (!result.changes) throw new Error('This script changed. Reload it before saving.');
    return version;
  }

  action(message: number, conversation: string): ActionInfo | undefined {
    const row = this.db.prepare(`SELECT a.payload, a.result FROM production_actions a
      JOIN chat_messages m ON m.id=a.message WHERE a.message=? AND m.conversation=? AND m.state='complete'`)
      .get(message, conversation);
    const proposal = read<ProposedAction>(row);
    return proposal ? { proposal, result: typeof row?.result === 'string' ? row.result : null } : undefined;
  }

  addAction(message: number, proposal: ProposedAction): void {
    this.db.prepare('INSERT INTO production_actions (message,payload) VALUES (?,?)').run(message, JSON.stringify(proposal));
  }

  finishAction(message: number, result: string): void {
    this.db.prepare('UPDATE production_actions SET result=? WHERE message=?').run(result, message);
  }
}

export function claimStatus(text: string, source: Source['kind'] | undefined): ClaimStatus {
  if (/\b(?:rumou?rs?|allegedly|unconfirmed|reportedly|speculat\w*|leak(?:ed|s)?|aan la xaqiijin)\b/i.test(text)) return 'rumor or speculation';
  return source === 'publication' || source === 'official' ? 'source-reported' : 'unverified';
}
type ClaimStatus = ResearchReport['claims'][number]['status'];
