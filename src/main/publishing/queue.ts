import { randomUUID } from 'node:crypto';
import type { PublishingQueueApi, UploadJob, UploadOptions, UploadStatus } from '../../publishing-queue.ts';
import type { StudioDatabase } from '../database.ts';
import type { PublishingService } from './packages.ts';
import { UploadFailure, type YouTubeUpload } from './youtube-upload.ts';

type JobRow = Omit<UploadJob, 'madeForKids' | 'synthetic'> & { madeForKids: number; synthetic: number };
const view = (row: JobRow): UploadJob => ({ ...row, madeForKids: row.madeForKids === 1, synthetic: row.synthetic === 1 });
const pauseMessage = 'This upload was interrupted or missed. Review it before resuming.';
const day = 86_400_000;
const fields = 'id,project,version,channel,title,status,scheduledAt,visibility,madeForKids,synthetic,created,updated,detail,uploaded,size,result';

export class PublishingQueue {
  private timer?: NodeJS.Timeout;
  private active?: { id: string; controller: AbortController; done: Promise<void> };
  private closed = false;
  private held = false;
  constructor(private readonly studio: StudioDatabase, private readonly drafts: Pick<PublishingService, 'uploadInput' | 'plans'>,
    private readonly youtube: Pick<YouTubeUpload, 'state' | 'upload' | 'clearSession'>, private readonly enabled: boolean,
    private readonly now = Date.now) {
    if (!enabled) return;
    this.studio.db.prepare(`UPDATE publishing_queue SET status='needs review', detail=?, updated=?
      WHERE status IN ('queued','uploading') OR (status='scheduled' AND scheduledAt<=?)`).run(pauseMessage, now(), now());
    this.timer = setInterval(() => this.pump(), 15_000);
    this.timer.unref();
  }

  state(project?: string): Awaited<ReturnType<PublishingQueueApi['state']>> {
    if (project) this.studio.open(project);
    const rows = project
      ? this.studio.db.prepare(`SELECT ${fields} FROM publishing_queue WHERE project=? ORDER BY created DESC LIMIT 60`).all(project)
      : this.studio.db.prepare(`SELECT ${fields} FROM publishing_queue ORDER BY created DESC LIMIT 60`).all();
    return { ...(this.enabled ? this.youtube.state() : { secure: false }), enabled: this.enabled,
      jobs: (rows as unknown as JobRow[]).map(view), plans: this.drafts.plans(project) };
  }

  get(id: string): UploadJob {
    const row = this.studio.db.prepare(`SELECT ${fields} FROM publishing_queue WHERE id=?`).get(id) as unknown as JobRow | undefined;
    if (!row) throw new Error('Upload not found.');
    return view(row);
  }

  hasActive() { return !!this.active; }

  hold(held: boolean) {
    this.held = held;
    if (!held) this.pump();
  }

  enqueue({ confirmed, ...entry }: UploadOptions) {
    if (!this.enabled || !confirmed) throw new Error('Explicitly approve the exact YouTube channel, video and metadata.');
    if (this.youtube.state().channel?.id !== entry.channel) throw new Error('Select the authorized YouTube publishing channel.');
    const now = this.now();
    if (entry.scheduledAt !== null && entry.visibility !== 'private') throw new Error('Local scheduling is available for private uploads.');
    if (entry.scheduledAt !== null && (entry.scheduledAt < now + 60_000 || entry.scheduledAt > now + 180 * day)) {
      throw new Error('Choose a schedule at least one minute and no more than 180 days ahead.');
    }
    const selected = this.drafts.uploadInput(entry.project, entry.version);
    const id = randomUUID();
    const stored = this.studio.db.prepare(`INSERT INTO publishing_queue
       (id,project,version,channel,master,title,status,scheduledAt,visibility,madeForKids,synthetic,created,updated,detail)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(project,channel,master) DO NOTHING`)
      .run(id, entry.project, entry.version, entry.channel, selected.master, selected.title, entry.scheduledAt === null ? 'queued' : 'scheduled',
        entry.scheduledAt, entry.visibility, Number(entry.madeForKids), Number(entry.synthetic), now, now, 'Approved for ' + entry.visibility + ' upload');
    if (!stored.changes) throw new Error('An upload for this master and channel already exists. Use that queue entry to prevent duplicates.');
    this.pump();
    return this.get(id);
  }

  change(id: string, action: 'retry' | 'cancel', confirmed: boolean) {
    if (!this.enabled || !confirmed) throw new Error('Confirm the queue action.');
    const job = this.get(id);
    if (action === 'cancel') {
      if (!['scheduled', 'queued', 'uploading', 'failed', 'needs review', 'authorization required'].includes(job.status)) {
        throw new Error('This upload has already ended.');
      }
      if (this.active?.id === id) {
        this.active.controller.abort();
        return;
      }
      this.set(id, 'cancelled', 'Cancelled locally. Any previous upload attempt may still exist in YouTube Studio.');
      return;
    }
    if (!['failed', 'cancelled', 'needs review', 'authorization required'].includes(job.status) || this.active?.id === id) {
      throw new Error('This upload cannot be resumed now.');
    }
    if (this.youtube.state().channel?.id !== job.channel) throw new Error('Authorize the original YouTube channel.');
    this.drafts.uploadInput(job.project, job.version);
    this.set(id, 'queued', 'Approved to resume the original ' + job.visibility + ' upload');
    this.pump();
  }

  private set(id: string, status: UploadStatus, detail: string) {
    this.studio.db.prepare('UPDATE publishing_queue SET status=?, detail=?, updated=? WHERE id=?').run(status, detail, this.now(), id);
  }

  pump() {
    if (!this.enabled || this.closed || this.active || this.held) return;
    const now = this.now();
    this.studio.db.prepare(`UPDATE publishing_queue SET status='needs review',detail=?,updated=?
      WHERE status='scheduled' AND scheduledAt<?`).run(pauseMessage, now, now - 60_000);
    const row = this.studio.db.prepare(`SELECT ${fields} FROM publishing_queue WHERE status='queued'
      OR (status='scheduled' AND scheduledAt<=?) ORDER BY COALESCE(scheduledAt,created) LIMIT 1`).get(now) as unknown as JobRow | undefined;
    if (!row) return;
    const job = view(row);
    const controller = new AbortController();
    this.set(job.id, 'uploading', 'Sending approved ' + job.visibility + ' upload to YouTube');
    const done = this.send(job, controller.signal).finally(() => {
      this.active = undefined;
      this.pump();
    });
    this.active = { id: job.id, controller, done };
  }

  private async send(job: UploadJob, signal: AbortSignal) {
    try {
      const input = this.drafts.uploadInput(job.project, job.version);
      const result = await this.youtube.upload({ ...input, job: job.id, channel: job.channel, madeForKids: job.madeForKids,
        synthetic: job.synthetic, visibility: job.visibility, signal, progress: (uploaded, size) => {
          this.studio.db.prepare('UPDATE publishing_queue SET uploaded=?, size=? WHERE id=?').run(uploaded, size, job.id);
        } });
      const link = 'https://www.youtube.com/watch?v=' + result.id;
      const accepted = result.visibility === job.visibility
        ? 'Video accepted with ' + job.visibility + ' visibility. Check processing in YouTube Studio.'
        : 'Video accepted. YouTube did not confirm the requested visibility. Check YouTube Studio.';
      const acceptedAt = this.now();
      this.studio.db.exec('BEGIN IMMEDIATE');
      try {
        const saved = this.studio.db.prepare(`UPDATE publishing_queue
          SET status='uploaded',result=?,detail=?,updated=?
          WHERE id=? AND result IS NULL`)
          .run(link, accepted, acceptedAt, job.id);
        if (saved.changes !== 1) {
          throw new Error('The upload result was already recorded.');
        }
        this.studio.db.prepare(`INSERT INTO publication_history
          (project,platform,action,at,detail) VALUES (?,?,?,?,?)`)
          .run(job.project, 'youtube', 'youtube upload accepted', acceptedAt, link);
        this.studio.db.exec('COMMIT');
      } catch (error) {
        this.studio.db.exec('ROLLBACK');
        throw error;
      }
      const thumbnail = await result.thumbnail();
      if (!thumbnail) this.set(job.id, 'uploaded', accepted + ' The thumbnail may need manual upload.');
      try { this.youtube.clearSession(job.id); } catch { /* The durable result already prevents another upload. */ }
    } catch (failure) {
      if (this.get(job.id).result) return;
      if (signal.aborted) this.set(job.id, this.closed ? 'needs review' : 'cancelled', pauseMessage);
      else if (failure instanceof UploadFailure) this.set(job.id, failure.authorization ? 'authorization required' : 'failed', failure.message);
      else this.set(job.id, 'needs review', 'The approved inputs or local upload state changed. Review the draft and YouTube Studio.');
    }
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    this.active?.controller.abort();
    await this.active?.done;
  }
}
