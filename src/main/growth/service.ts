import { createHash, randomUUID } from 'node:crypto';
import { growthKinds, socialPlatforms, type GrowthAccount, type GrowthFact, type GrowthNote, type GrowthView, type GrowthTarget, type PostingTest } from '../../growth-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import { record } from '../validation.ts';
import { columns, csvCell, day, fact, parseGrowthCsv, text } from './ingest.ts';

export class GrowthService {
  constructor(private readonly studio: StudioDatabase) {}
  private get db() { return this.studio.db; }

  account(raw: unknown) {
    const input = record(raw);
    const platform = socialPlatforms.find((value) => value === input.platform);
    if (!platform) throw new Error('Choose a supported platform.');
    const label = text(input.label, 100);
    this.db.prepare('INSERT INTO growth_accounts VALUES (?, ?, ?) ON CONFLICT(platform,label) DO NOTHING').run(randomUUID(), platform, label);
    return this.db.prepare('SELECT id, label, platform FROM growth_accounts WHERE platform=? AND label=?').get(platform, label) as GrowthAccount;
  }

  private accountId(input: unknown) {
    const id = text(input, 36);
    if (!this.db.prepare('SELECT id FROM growth_accounts WHERE id=?').get(id)) throw new Error('Select an analytics account.');
    return id;
  }

  private write(account: string, item: ReturnType<typeof fact>, batch: string | null, recorded: string) {
    this.db.prepare(`INSERT INTO growth_facts (account,batch,day,post,metric,unit,basis,value,status,source,recorded)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(account, batch, item.day, item.post, item.metric, item.unit, item.basis,
      item.value, item.status, batch ? 'csv' : 'manual', recorded);
  }

  manual(raw: unknown) {
    const input = record(raw);
    this.write(this.accountId(input.account), fact(input.fact), null, new Date().toISOString());
  }

  preview(raw: unknown) {
    const input = record(raw);
    const account = this.accountId(input.account);
    const entries = parseGrowthCsv(input.csv);
    const existing = this.db.prepare(`SELECT seq,value,status,source,recorded
      FROM growth_facts WHERE account=? AND day=? AND post=? AND metric=? AND unit=? AND basis=?
      ORDER BY seq DESC LIMIT 1`);
    const observations = entries.map((entry) =>
      existing.get(account, entry.day, entry.post, entry.metric, entry.unit, entry.basis) ?? null);
    const token = createHash('sha256')
      .update(JSON.stringify([account, input.csv, entries, observations])).digest('hex');
    return { count: entries.length, examples: entries.slice(0, 8),
      corrections: observations.filter((item) => item !== null).length, token };
  }

  import(raw: unknown) {
    const input = record(raw);
    if (input.confirmed !== true) throw new Error('Review and confirm the CSV import.');
    const account = this.accountId(input.account);
    const entries = parseGrowthCsv(input.csv);
    const hash = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
    const id = randomUUID();
    const recorded = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (typeof input.token !== 'string' || input.token !== this.preview(input).token) {
        throw new Error('CSV approval is missing or outdated. Preview the CSV again.');
      }
      const result = this.db.prepare('INSERT INTO growth_batches VALUES (?,?,?,?) ON CONFLICT(account,hash) DO NOTHING').run(id, account, hash, recorded);
      if (result.changes) for (const entry of entries) this.write(account, entry, id, recorded);
      this.db.exec('COMMIT');
      return result.changes ? entries.length : 0;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  rollback(raw: unknown) {
    const input = record(raw);
    if (input.confirmed !== true) throw new Error('Confirm rollback of this import.');
    this.db.prepare('DELETE FROM growth_batches WHERE account=? AND id=?').run(this.accountId(input.account), text(input.id, 36));
  }

  note(raw: unknown) {
    const input = record(raw);
    const kind = growthKinds.find((candidate) => candidate === input.kind);
    if (!kind) throw new Error('Choose an observation type.');
    const url = text(input.url ?? '', 1024, true);
    if (url) {
      const parsed = URL.parse(url);
      if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Use a public HTTPS source URL.');
    }
    const id = input.id ? text(input.id, 36) : randomUUID();
    const title = text(input.title, 160);
    const notes = text(input.notes, 3000, true);
    const date = day(input.day);
    this.db.prepare(`INSERT INTO growth_notes VALUES (?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,notes=excluded.notes,day=excluded.day,url=excluded.url`)
      .run(id, kind, title, notes, date, url);
  }

  target(raw: unknown) {
    const input = record(raw);
    const account = this.accountId(input.account);
    const date = day(input.day);
    const metric = input.metric;
    if (metric !== 'followers' && metric !== 'views') throw new Error('Choose followers or daily views as the goal.');
    if (typeof input.target !== 'number' || !Number.isSafeInteger(input.target) || input.target <= 0) throw new Error('Enter a positive whole-number target.');
    this.db.prepare(`INSERT INTO growth_targets VALUES (?,?,?,?) ON CONFLICT(account,metric,day)
      DO UPDATE SET target=excluded.target`).run(account, metric, date, input.target);
  }

  postingTest(raw: unknown) {
    const input = record(raw);
    const account = this.accountId(input.account);
    const published = text(input.published, 16);
    day(published.slice(0, 10));
    if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(published)) throw new Error('Enter a valid UTC publishing time.');
    const native = text(input.native, 160);
    const cohort = text(input.cohort, 100);
    const evidence = text(input.evidence, 500);
    if (typeof input.views !== 'number' || !Number.isSafeInteger(input.views) || input.views < 0) throw new Error('Enter observed first-24-hour views.');
    this.db.prepare(`INSERT INTO growth_post_tests VALUES (?,?,?,?,?,?) ON CONFLICT(account,native)
      DO UPDATE SET cohort=excluded.cohort,published=excluded.published,views=excluded.views,evidence=excluded.evidence`)
      .run(account, native, cohort, published, input.views, evidence);
  }

  view(raw: unknown): GrowthView {
    const input = record(raw);
    const from = day(input.from);
    const to = day(input.to);
    if (from > to || Date.parse(to) - Date.parse(from) > 366 * 5 * 86_400_000) throw new Error('Choose an ordered range of up to five years.');
    const account = input.account ? this.accountId(input.account) : '';
    const facts = this.db.prepare(`
      SELECT day, post, metric, unit, basis, value, status, source, recorded FROM (
        SELECT *, row_number() OVER (PARTITION BY day, post, metric, unit, basis ORDER BY seq DESC) AS rank
        FROM growth_facts WHERE account=? AND day BETWEEN ? AND ?
      ) WHERE rank=1 ORDER BY day,post,metric,unit,basis LIMIT 12001
    `).all(account, from, to) as GrowthFact[];
    if (facts.length > 12000) throw new Error('Choose a shorter date range to view these observations.');
    const accounts = this.db.prepare('SELECT id,label,platform FROM growth_accounts ORDER BY platform,label').all() as GrowthAccount[];
    const notes = this.db.prepare('SELECT * FROM growth_notes ORDER BY day DESC,id LIMIT 300').all() as GrowthNote[];
    const originals = Number(this.db.prepare("SELECT COUNT(DISTINCT project) AS count FROM export_jobs WHERE status='complete'").get()?.count);
    const start = Date.parse(from);
    const end = Date.parse(to) + 86_400_000;
    const posts = this.db.prepare(`SELECT platform, COUNT(DISTINCT detail) AS count FROM publication_history
      WHERE action='manually recorded' AND at>=? AND at<? GROUP BY platform`).all(start, end) as GrowthView['posts'];
    const publications = this.db.prepare(`SELECT h.platform, strftime('%Y-%m-%d', MIN(h.at) / 1000, 'unixepoch') AS day, p.title, h.detail AS url
      FROM publication_history h JOIN projects p ON h.project=p.id
      WHERE h.action='manually recorded' AND h.at>=? AND h.at<? GROUP BY h.platform,h.detail ORDER BY day DESC LIMIT 150`)
      .all(start, end) as GrowthView['publications'];
    const batches = this.db.prepare(`SELECT b.id, b.recorded, COUNT(f.seq) AS count FROM growth_batches b JOIN growth_facts f ON b.id=f.batch
      WHERE b.account=? GROUP BY b.id ORDER BY b.recorded DESC LIMIT 30`).all(account) as GrowthView['batches'];
    const targets = this.db.prepare(`SELECT metric,day,target FROM growth_targets WHERE account=? ORDER BY day DESC LIMIT 50`)
      .all(account).map((raw) => {
        const target = raw as unknown as Pick<GrowthTarget, 'metric' | 'day' | 'target'>;
        const latest = this.db.prepare(`SELECT value, day FROM growth_facts
          WHERE account=? AND post='' AND metric=? AND basis=? AND day<=? AND (?='followers' OR day=?)
          ORDER BY day DESC,seq DESC LIMIT 1`).get(account, target.metric, target.metric === 'followers' ? 'snapshot' : 'daily',
          target.day, target.metric, target.day);
        return { ...target, actual: typeof latest?.value === 'number' ? latest.value : null,
          observedDay: typeof latest?.day === 'string' ? latest.day : null };
      });
    const postingTests = this.db.prepare(`SELECT native,cohort,published,views,evidence FROM growth_post_tests
      WHERE account=? AND published>=? AND published<? ORDER BY published DESC LIMIT 300`).all(account, from, new Date(end).toISOString().slice(0, 10)) as PostingTest[];
    return { accounts, targets, postingTests, notes, facts, originals, posts, publications, batches };
  }

  csv(raw: unknown, view = this.view(raw)) {
    return [ [...columns, 'source', 'recorded'].join(','), ...view.facts.map((item) =>
      [...columns, 'source', 'recorded'].map((key) => csvCell(item[key as keyof GrowthFact])).join(',')) ].join('\r\n');
  }
}
