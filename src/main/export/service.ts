import { randomUUID } from 'node:crypto';
import { lstatSync, renameSync } from 'node:fs';
import { copyFile, mkdir, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { makeCancelSignal } from '@remotion/renderer';
import type { Format } from '../../design/contracts.ts';
import type { ExportJob, ExportState } from '../../export-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import { motionRenderBusy, renderMotion, reserveMotionRender } from '../design/render.ts';
import type { DesignService } from '../design/service.ts';
import type { DirectorService } from '../director/service.ts';
import { verifyMaster } from './verify.ts';

const fileStamp = (path: string) => {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return info?.isFile() ? [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':') : null;
};
const formats = ['landscape', 'portrait'] as const;
const message = (error: unknown) => error instanceof Error ? error.message : 'The local export failed.';
type SavedJob = Pick<ExportJob, 'id' | 'status' | 'detail'> & {
  project: string; fingerprint: string; folder: string; staging: string | null;
};

export class ExportService {
  private worker?: Promise<void>;
  private controller?: AbortController;
  private progress = 0;
  private detail = '';
  private closing = false;

  constructor(private readonly studio: StudioDatabase, private readonly design: DesignService,
    private readonly director: DirectorService, private readonly bundlePath: string) {}

  isBusy(): boolean {
    return Boolean(this.worker || this.active());
  }

  private active() {
    return this.studio.db.prepare("SELECT * FROM export_jobs WHERE status IN ('queued', 'running')").get() as SavedJob | undefined;
  }

  private setStatus(id: string, status: ExportJob['status'], detail: string, staging: string | null = null) {
    this.studio.db.prepare('UPDATE export_jobs SET status=?, detail=?, staging=? WHERE id=?').run(status, detail, staging, id);
  }

  private destination(job: SavedJob) { return join(job.folder, `Y4-${job.id}`); }
  private staged(job: SavedJob) { return join(job.folder, `.y4-export-${job.id}`); }

  private inputs(project: string) {
    const approval = this.director.exportApproval(project);
    const inputs = this.design.productionReviewInputs(project, this.design.state(project).revision);
    const assets = [...inputs.files].map(([id, file]) => {
      const stat = lstatSync(file.path, { bigint: true, throwIfNoEntry: false });
      if (!stat?.isFile()) throw new Error('An approved local source is unavailable. Restore it before exporting.');
      return [id, stat.ino, stat.dev, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    });
    return { ...inputs, key: JSON.stringify([approval, inputs.fingerprint, assets]) };
  }

  state(project: string): ExportState {
    const active = this.active();
    const row = this.studio.db.prepare('SELECT * FROM export_jobs WHERE project=? ORDER BY rowid DESC LIMIT 1').get(project) as SavedJob | undefined;
    let blocker: string | undefined;
    if (!active) {
      try { this.inputs(project); } catch (error) {
        blocker = (error as NodeJS.ErrnoException)?.code ? 'An approved local source is unreadable.' : message(error);
      }
    }
    const live = active?.id === row?.id && !!this.worker;
    const job = row ? { id: row.id, status: row.status, detail: live ? this.detail : row.detail,
      progress: row.status === 'complete' ? 1 : live ? this.progress : 0,
      ...(row.status === 'complete' ? { output: this.destination(row) } : {}) } : null;
    return { blocker, busy: !!active, job };
  }

  approvedMasters(project: string) {
    let key: string;
    try { key = this.inputs(project).key; } catch { return []; }
    return (this.studio.db.prepare(`SELECT * FROM export_jobs WHERE project=? AND fingerprint=? AND status='complete'
      ORDER BY rowid DESC LIMIT 20`).all(project, key) as SavedJob[]).flatMap((job) => {
      const folder = this.destination(job);
      const receipt = this.studio.db.prepare('SELECT landscape,portrait FROM export_receipts WHERE job=?').get(job.id);
      if (!receipt || !formats.every((format) => fileStamp(join(folder, `${format}.mp4`)) === receipt[format])) return [];
      return [{ id: job.id, folder }];
    });
  }

  private complete(job: SavedJob, output: string) {
    const [landscape, portrait] = formats.map((format) => fileStamp(join(output, `${format}.mp4`)));
    if (!landscape || !portrait) throw new Error('The verified master pair is unavailable.');
    this.studio.db.exec('BEGIN IMMEDIATE');
    try {
      this.studio.db.prepare('INSERT OR REPLACE INTO export_receipts VALUES (?,?,?)').run(job.id, landscape, portrait);
      this.setStatus(job.id, 'complete', 'Both MP4 masters verified');
      this.studio.db.exec('COMMIT');
    } catch (error) {
      this.studio.db.exec('ROLLBACK');
      throw error;
    }
  }

  approval(project: string) {
    if (this.closing || this.active()) throw new Error('Wait for the current export to finish.');
    return this.director.exportApproval(project);
  }

  enqueue(project: string, folder: string, approval: string) {
    if (this.approval(project) !== approval) throw new Error('Production approval changed while choosing the output folder.');
    let key: string;
    try { key = this.inputs(project).key; }
    catch (error) {
      if ((error as NodeJS.ErrnoException)?.code) throw new Error('An approved local source is unreadable.');
      throw error;
    }
    this.studio.db.prepare("INSERT INTO export_jobs VALUES (?,?,?,?,NULL,'queued',?)")
      .run(randomUUID(), project, key, folder, 'Waiting for the local renderer');
    this.resume();
  }

  resume() {
    const job = this.active();
    if (!job || this.worker || this.closing) return;
    const controller = new AbortController();
    this.controller = controller;
    this.progress = 0;
    this.detail = 'Preparing approved production inputs';
    this.worker = this.run(job, controller.signal).finally(() => {
      this.worker = undefined;
      this.controller = undefined;
    });
  }

  cancel(project: string, id: string) {
    const job = this.active();
    if (job?.project !== project || job.id !== id) return;
    this.detail = 'Cancelling export';
    this.controller?.abort();
  }

  async close() {
    this.closing = true;
    this.controller?.abort();
    await this.worker;
  }

  private async run(job: SavedJob, signal: AbortSignal) {
    const output = this.destination(job);
    const staged = this.staged(job);
    let ownsStage = job.staging === staged;
    let published = false;
    let phase = 'prepare the export';
    try {
      // If the app stopped after the atomic directory rename, reconcile the published pair.
      if (ownsStage && !lstatSync(staged, { throwIfNoEntry: false }) && lstatSync(output, { throwIfNoEntry: false })?.isDirectory()) {
        phase = 'recover the published export';
        while (motionRenderBusy()) {
          await delay(500, undefined, { signal });
        }
        signal.throwIfAborted();
        const release = reserveMotionRender();
        try {
          for (const format of formats) await verifyMaster(join(output, `${format}.mp4`), format, signal);
        } finally { release(); }
        this.complete(job, output);
        return;
      }

      const check = () => {
        signal.throwIfAborted();
        const inputs = this.inputs(job.project);
        if (inputs.key !== job.fingerprint) throw new Error('Approved production inputs changed. Review the current version and start a new export.');
        return inputs;
      };
      const inputs = check();
      phase = 'prepare the destination folder';
      const disk = await statfs(job.folder);
      if (disk.bavail * disk.bsize < 1024 ** 3) throw new Error('The output folder needs at least 1 GiB of free space.');
      if (ownsStage) await rm(staged, { recursive: true, force: true });
      ownsStage = false;
      signal.throwIfAborted();
      await mkdir(staged, { mode: 0o700 });
      ownsStage = true;
      this.setStatus(job.id, 'running', 'Rendering production masters', staged);
      for (const [index, format] of formats.entries()) {
        phase = `render the ${format} master`;
        while (motionRenderBusy()) {
          this.detail = 'Waiting for the current local render';
          await delay(500, undefined, { signal });
        }
        check();
        const reviewed = this.design.reviewedMaster(job.project, format, inputs.fingerprint);
        if (reviewed) await copyFile(reviewed, join(staged, `${format}.mp4`));
        else await this.render(format, join(staged, `${format}.mp4`), inputs, signal, (fraction, detail) => {
          this.progress = Math.max(this.progress, (index + fraction) / formats.length);
          if (!signal.aborted) this.detail = `${index + 1}/2 · ${format} · ${detail}`;
        });
        this.detail = `${index + 1}/2 · Verifying ${format} with FFprobe`;
        while (motionRenderBusy()) {
          await delay(500, undefined, { signal });
        }
        signal.throwIfAborted();
        const release = reserveMotionRender();
        try {
          await verifyMaster(join(staged, `${format}.mp4`), format, signal, inputs.state.narrationSeconds!);
        } finally { release(); }
        this.progress = (index + 1) / formats.length;
      }
      phase = 'publish the verified masters';
      check();
      if (lstatSync(output, { throwIfNoEntry: false })) throw new Error('The export destination already exists. Start a new export.');
      renameSync(staged, output);
      published = true;
      ownsStage = false;
      this.complete(job, output);
    } catch (error) {
      if (published) throw error;
      let cleanupFailed = false;
      if (ownsStage) await rm(staged, { recursive: true, force: true }).catch(() => { cleanupFailed = true; });
      const detail = (error as NodeJS.ErrnoException)?.code
        ? `Could not ${phase}. Check the destination, local files and available disk space.` : message(error);
      this.setStatus(job.id, this.closing ? 'queued' : signal.aborted ? 'cancelled' : 'failed',
        this.closing ? 'Queued to restart when the application opens' :
          `${signal.aborted ? 'Export cancelled' : detail}${cleanupFailed ? ' Temporary files could not be removed.' : ''}`,
        this.closing && cleanupFailed ? staged : null);
    }
  }

  private async render(format: Format, outputLocation: string, inputs: ReturnType<ExportService['inputs']>,
    signal: AbortSignal, onProgress: (progress: number, detail: string) => void) {
    const job = makeCancelSignal();
    signal.addEventListener('abort', job.cancel, { once: true });
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; job.cancel(); }, 45 * 60_000);
    try {
      await renderMotion({ ...inputs, bundlePath: this.bundlePath, format, outputLocation, profile: 'production',
        cancelSignal: job.cancelSignal, onProgress });
    } catch (error) {
      if (timedOut) throw new Error(`The ${format} render exceeded 45 minutes.`);
      throw error;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', job.cancel);
    }
  }
}
