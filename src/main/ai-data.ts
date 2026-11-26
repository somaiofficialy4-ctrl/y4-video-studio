import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AiConfig, ChatMessage, ChatSnapshot, Conversation, Memory, MemoryDraft, Model, Usage, UsageRow } from '../ai-contracts.ts';

type ConfigRow = Omit<AiConfig, 'confirmedFree'> & { confirmedFree: number; models: string; blockedUntil: number };
type MemoryRow = Omit<Memory, 'approved' | 'enabled'> & { approved: number; enabled: number };
const day = 86_400_000;
export const utcStart = (now: number): number => Math.floor(now / day) * day;

export class AiData {
  constructor(private readonly db: DatabaseSync, recoverInterrupted = true) {
    if (recoverInterrupted) db.exec(`
      UPDATE chat_messages SET state='stopped', error='Generation was interrupted.' WHERE state='pending';
      UPDATE ai_usage SET status='stopped', error='Generation was interrupted.' WHERE status='pending';
    `);
  }

  config(): AiConfig & { models: Model[]; blockedUntil: number } {
    const { confirmedFree, models, ...rest } = this.db.prepare('SELECT * FROM ai_config WHERE id=1').get() as unknown as ConfigRow;
    const { model, dailyLimit, minuteLimit, blockedUntil } = rest;
    return { model, dailyLimit, minuteLimit, blockedUntil, confirmedFree: Boolean(confirmedFree), models: JSON.parse(models) as Model[] };
  }
  configure(config: AiConfig): void {
    this.db.prepare('UPDATE ai_config SET confirmedFree=?, model=?, dailyLimit=?, minuteLimit=? WHERE id=1')
      .run(Number(config.confirmedFree), config.model, config.dailyLimit, config.minuteLimit);
  }
  models(models: Model[]): void {
    this.db.prepare(`UPDATE ai_config SET models=?, model=CASE WHEN EXISTS (
      SELECT 1 FROM json_each(?) WHERE json_extract(value,'$.id')=ai_config.model) THEN model ELSE '' END WHERE id=1`)
      .run(JSON.stringify(models), JSON.stringify(models));
  }
  resetCredential(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      UPDATE ai_config SET confirmedFree=0, model='', models='[]' WHERE id=1;
      DELETE FROM ai_cache;
      COMMIT;`);
  }
  block(until: number): void {
    this.db.prepare('UPDATE ai_config SET blockedUntil=MAX(blockedUntil,?) WHERE id=1').run(until);
  }

  conversations(): Conversation[] {
    return this.db.prepare('SELECT id, projectId, title FROM conversations ORDER BY updated DESC, id')
      .all() as unknown as Conversation[];
  }
  conversation(id: string): Conversation {
    const row = this.db.prepare('SELECT id, projectId, title FROM conversations WHERE id=?').get(id);
    if (!row) throw new Error('Conversation could not be found.');
    return row as unknown as Conversation;
  }
  create(projectId: string | null, title: string): Conversation {
    const id = randomUUID();
    this.db.prepare('INSERT INTO conversations VALUES (?,?,?,?)').run(id, projectId, title, Date.now());
    return { id, projectId, title };
  }
  messages(id: string, before = Number.MAX_SAFE_INTEGER): Pick<ChatSnapshot, 'messages' | 'hasOlder'> {
    const rows = this.db.prepare(`SELECT id, role, text, state, error FROM chat_messages
      WHERE conversation=? AND id<? ORDER BY id DESC LIMIT 51`).all(id, before) as unknown as ChatMessage[];
    return { messages: rows.slice(0, 50).reverse(), hasOlder: rows.length > 50 };
  }
  append(id: string, text: string | null): number {
    const insert = this.db.prepare('INSERT INTO chat_messages(conversation,role,text,state) VALUES (?,?,?,?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (text !== null) insert.run(id, 'user', text, 'complete');
      const reply = Number(insert.run(id, 'assistant', '', 'pending').lastInsertRowid);
      this.db.prepare('UPDATE conversations SET updated=? WHERE id=?').run(Date.now(), id);
      this.db.exec('COMMIT');
      return reply;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  updateMessage(id: number, text: string, state: ChatMessage['state'], error: string | null): void {
    this.db.prepare('UPDATE chat_messages SET text=?, state=?, error=? WHERE id=?').run(text, state, error, id);
  }

  memories(): Memory[] {
    const rows = this.db.prepare('SELECT id, projectId, topic, text, approved, enabled FROM memories ORDER BY updated DESC,id')
      .all() as unknown as MemoryRow[];
    return rows.map((row) => ({ ...row, approved: Boolean(row.approved), enabled: Boolean(row.enabled) }));
  }
  saveMemory(memory: MemoryDraft & { id?: string }): Memory {
    const id = memory.id ?? randomUUID();
    const { projectId, topic, text, approved, enabled } = memory;
    const values = [projectId, topic, text, Number(approved), Number(enabled), Date.now()] as const;
    if (memory.id) {
      if (!this.db.prepare('UPDATE memories SET projectId=?,topic=?,text=?,approved=?,enabled=?,updated=? WHERE id=?')
        .run(...values, id).changes) throw new Error('Memory could not be found.');
    } else {
      this.db.prepare('INSERT INTO memories VALUES (?,?,?,?,?,?,?)').run(id, ...values);
    }
    return { id, projectId, topic, text, approved, enabled };
  }
  deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM memories WHERE id=?').run(id);
  }

  countSince(since: number): number {
    return Number(this.db.prepare("SELECT COUNT(*) AS count FROM ai_usage WHERE started>=? AND status!='cached'").get(since)?.count);
  }
  startUsage(kind: UsageRow['kind'], model: string | null, started: number, cached = false): number {
    return Number(this.db.prepare('INSERT INTO ai_usage(started,kind,model,status) VALUES (?,?,?,?)')
      .run(started, kind, model, cached ? 'cached' : 'pending').lastInsertRowid);
  }
  finishUsage(id: number, status: UsageRow['status'], error: string | null, metrics?: {
    input?: number; output?: number; providerCached?: number;
  }, diagnostic?: string): void {
    this.db.prepare('UPDATE ai_usage SET status=?, error=?, input=?, output=?, providerCached=?, diagnostic=? WHERE id=?')
      .run(status, error, metrics?.input ?? null, metrics?.output ?? null, metrics?.providerCached ?? null, diagnostic ?? null, id);
  }
  usage(now: number): Usage {
    const total = this.db.prepare(`SELECT
      COUNT(*) FILTER (WHERE status!='cached') AS requests,
      COUNT(*) FILTER (WHERE status='success') AS successes,
      COUNT(*) FILTER (WHERE status='failed') AS failures,
      COUNT(*) FILTER (WHERE status='stopped') AS stopped,
      COUNT(*) FILTER (WHERE status='cached') AS cacheHits,
      COUNT(*) FILTER (WHERE kind IN ('tts-test','tts-narration') AND status!='cached') AS ttsRequests,
      COUNT(*) FILTER (WHERE kind IN ('tts-test','tts-narration') AND status='cached') AS ttsCacheHits,
      SUM(input) AS input, SUM(output) AS output, SUM(providerCached) AS providerCached
      FROM ai_usage WHERE started>=?`).get(utcStart(now)) as unknown as Omit<Usage, 'history' | 'dailyLimit' | 'minuteLimit' | 'blockedUntil'>;
    const history = this.db.prepare('SELECT * FROM ai_usage ORDER BY id DESC LIMIT 100').all() as unknown as UsageRow[];
    const { dailyLimit, minuteLimit, blockedUntil } = this.config();
    return { ...total, history, dailyLimit, minuteLimit, blockedUntil };
  }

  cached(hash: string, now: number): string | undefined {
    return this.db.prepare('SELECT text FROM ai_cache WHERE hash=? AND created>=?').get(hash, now - day)?.text as string | undefined;
  }
  cache(hash: string, text: string, now: number): void {
    this.db.prepare('INSERT OR REPLACE INTO ai_cache VALUES (?,?,?)').run(hash, text, now);
    this.db.prepare(`DELETE FROM ai_cache WHERE created<? OR hash IN (
      SELECT hash FROM ai_cache ORDER BY created DESC, hash LIMIT -1 OFFSET 200
    )`).run(now - day);
  }
}
