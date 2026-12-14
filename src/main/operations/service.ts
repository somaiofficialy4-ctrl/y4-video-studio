import { motionRenderBusy } from '../design/render-lock.ts';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import type { BackupSchedule, OperationsState } from '../../operations-contracts.ts';
import type { Format } from '../../design/contracts.ts';
import { publicationCaption } from '../publishing/validation.ts';
import { platformPresets, type Platform } from '../../publishing-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import type { ExportService } from '../export/service.ts';
import type { ThumbnailService } from '../publishing/thumbnails.ts';
import type { PublishingService } from '../publishing/packages.ts';
import { archiveFiles, archiveLimit, backUp, diskCheck, fileHash, inspectArchive, restoreArchive, writeArchive } from './archive.ts';
import { decryptArchive, encryptArchive, encryptedArchive } from './encryption.ts';
import { checkRemote, DriveClient, quotaCheck, type RemoteFile } from './drive.ts';
import { DriveAuth, GoogleFailure, retryGoogleRead } from './oauth.ts';
import { enforceProvider, type ProviderDashboard } from './providers.ts';

type Transfer = { id: string; account: string; logical: string; selection: string; name: string; path: string;
  bytes: number; hash: string; remote: string | null; version: string | null; status: string; detail: string };
type Passphrase = (signal: AbortSignal) => Promise<string | null>;
class OperationCancelled extends Error {}
type Operation = { controller: AbortController; done: Promise<void> };
type Assets = { exports: ExportService; thumbnails: ThumbnailService; publishing: PublishingService };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const message = (error: unknown) => error instanceof Error && !(error as NodeJS.ErrnoException).code
  ? error.message : 'A local file could not be read or written. Check the destination and available space.';
const allowedPackage = /^(?:video\.mp4|cover\.jpg|(?:title|description|caption|hashtags|keywords|checklist)\.txt|(?:attribution|publication|validation)\.json)$/;
const uid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;

export class Operations {
  private busy?: Operation;
  private progress?: OperationsState['working'];
  private remote: RemoteFile[] = [];
  private scheduler?: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(private readonly studio: StudioDatabase, private readonly root: string, private readonly auth: DriveAuth,
    private readonly drive: DriveClient, readonly providers: ProviderDashboard, private readonly assets: Assets,
    readonly secondary: boolean) {
    studio.db.prepare("UPDATE ops_transfers SET status='interrupted',detail='Retry to check Drive and resume' WHERE status='uploading'").run();
  }

  private get<T>(key: string) {
    const row = this.studio.db.prepare('SELECT value FROM ops_settings WHERE id=?').get(key);
    return row ? JSON.parse(String(row.value)) as T : undefined;
  }

  private set(key: string, value: unknown) {
    this.studio.db.prepare('INSERT INTO ops_settings VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value));
  }

  private publicationItems(): OperationsState['publications'] {
    const db = this.studio.db;
    return [
      ...db.prepare("SELECT project,id FROM export_jobs WHERE status='complete' ORDER BY rowid DESC LIMIT 50").all().flatMap((row) =>
        ['landscape', 'portrait'].map((format) => ({ id: `video:${row.project}:${row.id}:${format}`, project: String(row.project),
          label: `${format} master · ${String(row.id).slice(0, 8)}`, kind: 'video' as const }))),
      ...db.prepare('SELECT project,id,spec FROM thumbnail_revisions WHERE approval IS NOT NULL ORDER BY created DESC LIMIT 60').all().map((row) =>
        ({ id: `thumbnail:${row.project}:${row.id}`, project: String(row.project),
          label: String(JSON.parse(String(row.spec)).headline).slice(0, 100), kind: 'thumbnail' as const })),
      ...db.prepare('SELECT project,platform FROM publication_drafts WHERE folder IS NOT NULL AND exported IS NOT NULL LIMIT 80').all().map((row) =>
        ({ id: `package:${row.project}:${row.platform}`, project: String(row.project),
          label: platformPresets[row.platform as Platform]?.label ?? 'Package', kind: 'package' as const })),
    ];
  }

  state(): OperationsState {
    const account = this.auth.state();
    const transfers = this.studio.db.prepare('SELECT id,name,status,remote,bytes,detail FROM ops_transfers WHERE account=? ORDER BY rowid DESC LIMIT 60')
      .all(account.active ?? '') as unknown as OperationsState['transfers'];
    return { ...account, transfers, working: this.progress, archive: this.get<string>('archive'),
      restored: this.get<string>('restored'), secondary: this.secondary, workspace: this.secondary ? this.root : undefined, schedule: this.get<BackupSchedule>('schedule'),
      publications: this.publicationItems(), providers: this.providers.state(), limits: this.providers.limits(),
      cloudBackups: this.remote.map(({ id, name, size }) => ({ id, name: String(name).slice(0, 180), bytes: Number(size) })) };
  }

  private idle() {
    if (this.closed || this.busy) throw new Error('Wait for the current operation or cancel it first.');
  }

  private report = (detail: string, completed?: number, total?: number) => { this.progress = { detail, completed, total }; };

  private async work<T>(label: string, perform: (signal: AbortSignal) => Promise<T>) {
    this.idle();
    const controller = new AbortController();
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    this.busy = { controller, done };
    this.report(label);
    try { return await perform(controller.signal); }
    catch (error) {
      if (controller.signal.aborted) throw new OperationCancelled('Operation cancelled. Your existing files were preserved.');
      throw new Error(message(error));
    }
    finally { this.progress = undefined; this.busy = undefined; finish(); }
  }

  isBusy(): boolean {
    return Boolean(this.busy);
  }

  cancel() { this.busy?.controller.abort(); }

  async close() {
    this.closed = true;
    clearInterval(this.scheduler);
    this.scheduler = undefined;
    const pending = this.busy;
    pending?.controller.abort();
    await pending?.done;
    this.drive.clearSessions();
  }

  async setup(file: string) {
    await this.work('Reading desktop OAuth configuration', async () => {
      const info = await lstat(file);
      if (!info.isFile() || info.size > 64 * 1024) throw new Error('Choose a downloaded Desktop OAuth JSON file up to 64 KiB.');
      let content: unknown;
      try { content = JSON.parse(await readFile(file, 'utf8')); } catch { throw new Error('The OAuth client JSON is invalid.'); }
      this.auth.configure(content);
    });
    return this.state();
  }

  async connect(openBrowser: (url: string) => Promise<void>) {
    await this.work('Waiting for Google sign-in', (signal) => {
      enforceProvider(this.studio, 'Google Drive', Date.now());
      return this.auth.connect(openBrowser, signal);
    });
    this.remote = [];
    return this.state();
  }

  select(account: string) {
    this.idle();
    this.auth.select(account);
    this.drive.clearSessions();
    this.remote = [];
    return this.state();
  }

  async disconnect(revoke: boolean) {
    await this.work('Disconnecting Drive account', (signal) => this.auth.disconnect(revoke, signal));
    this.drive.clearSessions();
    this.remote = [];
    return this.state();
  }

  private async refresh(signal: AbortSignal) {
    enforceProvider(this.studio, 'Google Drive', Date.now());
    await this.auth.quota(signal);
    const access = await this.auth.access(signal);
    this.remote = (await this.drive.list(access.token, signal)).filter(({ size, trashed }) =>
      !trashed && Number.isSafeInteger(Number(size)) && Number(size) > 0 && Number(size) <= archiveLimit);
  }

  async quota() {
    await this.work('Refreshing reported quota and Drive backups', (signal) => retryGoogleRead(() => this.refresh(signal), signal));
    return this.state();
  }

  private async target(folder: string) {
    const [candidate, home] = await Promise.all([realpath(folder), realpath(this.root)]);
    const rel = relative(home, candidate);
    if (!rel || (!rel.startsWith('../') && rel !== '..')) throw new Error('Choose a destination outside the active workspace.');
    if (!(await lstat(candidate)).isDirectory()) throw new Error('Choose a writable local folder.');
    return candidate;
  }

  private async createArchive(folder: string, includeMedia: boolean, signal: AbortSignal, phrase?: string) {
    const output = join(await this.target(folder), `Y4-Studio-${new Date().toISOString().slice(0, 10)}-${randomUUID()}.y4archive`);
    if (phrase) {
      const temporary = await mkdtemp(join(dirname(output), '.y4-plaintext-'));
      try {
        const plain = join(temporary, 'backup.y4archive');
        await backUp(this.studio, this.root, plain, includeMedia, signal, this.report);
        this.report('Encrypting backup');
        await encryptArchive(plain, output, phrase, signal);
      } finally { await rm(temporary, { recursive: true, force: true }); }
    } else await backUp(this.studio, this.root, output, includeMedia, signal, this.report);
    this.set('archive', output);
    return output;
  }

  async backup(folder: string, includeMedia: boolean, phrase?: string) {
    await this.work('Creating a local backup', (signal) => this.createArchive(folder, includeMedia, signal, phrase));
    return this.state();
  }

  private async restoreLocal(file: string, folder: string, signal: AbortSignal, ask?: Passphrase) {
    if (!await encryptedArchive(file)) return restoreArchive(file, folder, signal, this.report);
    const phrase = await ask?.(signal);
    if (!phrase) throw new Error('Enter the archive passphrase to restore this encrypted backup.');
    signal.throwIfAborted();
    const temporary = await mkdtemp(join(folder, '.y4-decrypt-'));
    try {
      const plain = join(temporary, 'backup.y4archive');
      this.report('Authenticating encrypted backup');
      await decryptArchive(file, plain, phrase, signal);
      return await restoreArchive(plain, folder, signal, this.report);
    } finally { await rm(temporary, { recursive: true, force: true }); }
  }

  async restore(file: string, folder: string, ask?: Passphrase) {
    const output = await this.work('Validating local backup', async (signal) =>
      this.restoreLocal(file, await this.target(folder), signal, ask));
    this.set('restored', output);
    return { status: 'restored' as const, workspace: output, state: this.state() };
  }

  restored() { this.idle(); return this.get<string>('restored'); }

  returnToOriginal() {
    this.idle();
    if (!this.secondary) throw new Error('The original workspace is already open.');
  }

  async schedule(hours: number, folder: string | undefined, includeMedia: boolean, cloud: boolean, confirmedAccount?: string) {
    this.idle();
    const configured = hours > 0;
    const account = cloud && configured ? this.auth.state().active : undefined;
    if (cloud && configured && (!account || account !== confirmedAccount)) {
      throw new Error('The selected Drive account changed. Review the scheduled upload destination again.');
    }
    const now = Date.now();
    const next: BackupSchedule = { hours, folder: configured ? await this.target(folder ?? '') : '',
      includeMedia, cloud: account, next: configured ? now + hours * 3600_000 : undefined };
    this.set('schedule', next);
    return this.state();
  }

  startScheduler() {
    if (this.secondary || this.closed || this.scheduler) return;
    this.scheduler = setInterval(() => { void this.tick().catch(() => {}); }, 60_000);
    this.scheduler.unref();
    void this.tick().catch(() => {});
  }

  async tick(now = Date.now()) {
    const schedule = this.get<BackupSchedule>('schedule');
    if (this.busy || this.closed || !schedule?.next || schedule.next > now || schedule.hours <= 0) return;
    if (motionRenderBusy() || this.assets.exports?.isBusy?.()) return;
    // Advance before work so a persistent disk or connection failure cannot cause a retry loop.
    this.set('schedule', { ...schedule, next: now + schedule.hours * 3600_000, error: undefined });
    try {
      await this.work('Running scheduled backup', async (signal) => {
        const archive = await this.createArchive(schedule.folder, schedule.includeMedia, signal);
        this.set('schedule', { ...schedule, last: now, next: now + schedule.hours * 3600_000, error: undefined });
        if (schedule.cloud) {
          if (this.auth.state().active !== schedule.cloud) throw new Error('The scheduled Drive account is inactive. The local backup was saved.');
          await this.prepareTransfer('backup', archive, signal);
        }
      });
    } catch (error) {
      const latest = this.get<BackupSchedule>('schedule')!;
      this.set('schedule', { ...latest, error: message(error) });
    }
  }

  private transferStatus(id: string, status: string, detail: string, remote?: RemoteFile) {
    this.studio.db.prepare('UPDATE ops_transfers SET status=?,detail=?,remote=COALESCE(?,remote),version=COALESCE(?,version) WHERE id=?')
      .run(status, detail, remote?.id ?? null, remote?.version ?? null, id);
  }

  private async source(selection: string, signal: AbortSignal) {
    const [kind, project, third, fourth] = selection.split(':');
    if (!project || !uid.test(project)) throw new Error('Select an approved delivery item.');
    if (kind === 'video' && (fourth === 'landscape' || fourth === 'portrait')) {
      const job = this.assets.exports.approvedMasters(project).find(({ id }) => id === third);
      if (!job) throw new Error('This master is no longer current or verified.');
      return join(job.folder, fourth + '.mp4');
    }
    if (kind === 'thumbnail') {
      const thumb = this.assets.thumbnails.approvedList(project).find(({ id }) => id === third);
      if (!thumb) throw new Error('This thumbnail is no longer approved.');
      return this.assets.thumbnails.approved(project, third, thumb.spec.format).path;
    }
    if (kind === 'package' && Object.hasOwn(platformPresets, third)) {
      const platform = third as Platform;
      const draft = this.assets.publishing.state(project).publications.find((row) => row.platform === platform);
      if (!draft || !['exported', 'published'].includes(draft.status) || draft.issues.length || !draft.metadata.thumbnail) {
        throw new Error('Export a currently approved publishing package first.');
      }
      const format: Format = platformPresets[platform].format;
      const pair = this.assets.exports.approvedMasters(project).find(({ id }) => id === draft.metadata.master);
      if (!pair) throw new Error('Choose a currently verified master pair.');
      const thumb = this.assets.thumbnails.approved(project, draft.metadata.thumbnail, format, platform);
      const folder = this.assets.publishing.folder(project, platform);
      const check = async (a: string, b: string) => {
        const [one, two] = await Promise.all([fileHash(a, signal), fileHash(b, signal)]);
        if (one.hash !== two.hash) throw new Error('A package asset differs from its approved original. Export a new package.');
      };
      await check(join(folder, 'video.mp4'), join(pair.folder, format + '.mp4'));
      await check(join(folder, 'cover.jpg'), thumb.path);
      const metadata = draft.metadata;
      const expected = { 'title.txt': metadata.title, 'description.txt': metadata.description,
        'caption.txt': publicationCaption(metadata, platform), 'hashtags.txt': metadata.hashtags.join(' '),
        'keywords.txt': metadata.keywords.join(', ') };
      for (const [filename, content] of Object.entries(expected)) {
        const path = join(folder, filename);
        const info = await lstat(path);
        if (!info.isFile() || info.size > 32 * 1024 || await readFile(path, 'utf8') !== content + '\n') {
          throw new Error('Package metadata differs from its approved draft. Export a new package.');
        }
      }
      const list = (await archiveFiles(folder, '', signal)).filter(({ name }) => allowedPackage.test(name));
      const spool = join(this.root, 'drive-spool');
      await mkdir(spool, { recursive: true, mode: 0o700 });
      return writeArchive(list, 'package', join(spool, `Y4-${platform}-${randomUUID()}.y4archive`), signal, this.report);
    }
    throw new Error('Select an approved delivery item.');
  }

  private async prepareTransfer(selection: string, path: string, signal: AbortSignal) {
    const account = this.auth.state().active;
    if (!account) throw new Error('Connect Drive before uploading.');
    this.report('Checking the local file and duplicate identity');
    const { hash, bytes } = await fileHash(path, signal);
    const logical = digest(selection);
    const row = this.studio.db.prepare('SELECT * FROM ops_transfers WHERE account=? AND logical=? AND hash=?')
      .get(account, logical, hash) as Transfer | undefined;
    if (row && row.path !== path && path.startsWith(join(this.root, 'drive-spool') + '/')) await rm(path, { force: true });
    const name = selection.startsWith('video:') ? `Y4-${selection.split(':')[2]}-${basename(path)}` : basename(path);
    if (!row && /^(video|thumbnail):/.test(selection)) {
      const spool = join(this.root, 'drive-spool');
      await mkdir(spool, { recursive: true, mode: 0o700 });
      await diskCheck(spool, bytes);
      const snapshot = join(spool, randomUUID() + (selection.startsWith('video:') ? '.mp4' : '.jpg'));
      try {
        await copyFile(path, snapshot);
        if ((await fileHash(snapshot, signal)).hash !== hash) throw new Error('The approved asset changed during upload preparation.');
        path = snapshot;
      } catch (error) { await rm(snapshot, { force: true }); throw error; }
    }
    const item = row ?? { id: randomUUID(), account, selection, logical, path, hash, bytes,
      name,
      remote: null, version: null, status: 'queued', detail: 'Waiting for Drive' };
    if (!row) this.studio.db.prepare('INSERT INTO ops_transfers VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(
      item.id, account, logical, selection, item.name, path, bytes, hash, null, null, item.status, item.detail);
    await this.transfer(item, signal);
  }

  async upload(selection: string) {
    await this.work('Preparing a Drive upload', async (signal) => {
      enforceProvider(this.studio, 'Google Drive', Date.now());
      if (!this.auth.state().active) throw new Error('Connect Drive before uploading.');
      const source = selection === 'backup' ? this.get<string>('archive') : await this.source(selection, signal);
      if (!source) throw new Error('Create a local backup before uploading.');
      if (selection === 'backup' && !await encryptedArchive(source) && (await inspectArchive(source, signal)).manifest.kind !== 'studio') throw new Error('Select a studio backup.');
      await this.prepareTransfer(selection, source, signal);
    });
    return this.state();
  }

  async retry(id: string, separate = false) {
    const row = this.studio.db.prepare('SELECT * FROM ops_transfers WHERE id=? AND account=?')
      .get(id, this.auth.state().active ?? '') as Transfer | undefined;
    if (!row) throw new Error('Select a transfer for the active account.');
    await this.work('Checking Drive before retry', async (signal) => {
      if (row.selection !== 'backup') {
        const current = await this.source(row.selection, signal);
        const approved = await fileHash(current, signal);
        if (current !== row.path && current.startsWith(join(this.root, 'drive-spool') + '/')) await rm(current, { force: true });
        if (approved.hash !== row.hash) throw new Error('The approved source changed. Create a new upload.');
      }
      const local = await fileHash(row.path, signal);
      if (local.hash !== row.hash || local.bytes !== row.bytes) throw new Error('The local source changed. Select the approved file again.');
      await this.transfer(row, signal, separate);
    });
    return this.state();
  }

  private async transfer(item: Transfer, signal: AbortSignal, separate = false) {
    enforceProvider(this.studio, 'Google Drive', Date.now(), true);
    try {
      if (item.status === 'conflict' && !separate) throw new Error('Synchronization conflict: choose to preserve both versions before retrying.');
      const access = await this.auth.access(signal);
      if (access.id !== item.account) throw new Error('Switch back to the original Drive account to retry.');
      const prior = item.status === 'complete' ? item : this.studio.db.prepare(`SELECT * FROM ops_transfers
        WHERE account=? AND logical=? AND status='complete' ORDER BY rowid DESC LIMIT 1`)
        .get(item.account, item.logical) as Transfer | undefined;
      if (prior?.remote && !separate) {
        const previous = await this.drive.get(prior.remote, access.token, signal);
        if (!previous || previous.version !== prior.version || previous.sha256Checksum !== prior.hash || previous.trashed) {
          throw new Error('Synchronization conflict: the previous Drive version changed or is missing. Both copies were preserved.');
        }
      }
      let remote = item.remote ? await this.drive.get(item.remote, access.token, signal) : null;
      if (separate && remote && (remote.sha256Checksum !== item.hash || remote.trashed)) remote = null;
      if (!remote) {
        const matches = await this.drive.list(access.token, signal, item);
        remote = matches.find((candidate) => !candidate.trashed && candidate.sha256Checksum === item.hash && Number(candidate.size) === item.bytes) ?? null;
        if (!remote && matches.length && !separate) throw new Error('Synchronization conflict: a matching Drive record has different bytes.');
      }
      if (!remote) {
        quotaCheck(await this.auth.quota(signal), item.bytes);
        const id = (!separate && item.remote) || await this.drive.allocate(access.token, signal);
        this.transferStatus(item.id, 'uploading', 'Uploading verified local file', { id, name: item.name });
        try {
          remote = await this.drive.upload({ ...item, id, kind: item.selection === 'backup' ? 'backup' : 'delivery' },
            access.token, signal, (completed, total) => this.report('Uploading to Google Drive', completed, total));
        } catch (error) {
          if (!(error instanceof GoogleFailure) || error.status !== 409) throw error;
          remote = await this.drive.get(id, access.token, signal);
          if (!remote) throw new Error('Drive has an unresolved upload conflict. Retry later.');
        }
        if (remote.id !== id) throw new Error('Drive returned an unexpected file identity.');
      }
      checkRemote(remote, item.hash, item.bytes);
      signal.throwIfAborted();
      this.transferStatus(item.id, 'complete', 'Drive checksum verified', remote);
    } catch (error) {
      const detail = message(error);
      this.transferStatus(item.id, signal.aborted ? 'cancelled' : /conflict|differs/.test(detail) ? 'conflict' : 'failed',
        signal.aborted ? 'Cancelled. The local file remains available for retry.' : detail);
      throw error;
    }
  }

  async download(id: string, folder: string, ask?: Passphrase) {
    try {
      const output = await this.work('Checking Drive backup', async (signal) => {
        enforceProvider(this.studio, 'Google Drive', Date.now(), true);
        const parent = await this.target(folder);
        const access = (rejected?: string) => retryGoogleRead(() => this.auth.access(signal, rejected), signal);
        let account = await access();
        let file: RemoteFile | null;
        try {
          file = await retryGoogleRead(() => this.drive.get(id, account.token, signal), signal);
        } catch (error) {
          if (!(error instanceof GoogleFailure) || error.status !== 401) throw error;
          account = await access(account.token);
          file = await retryGoogleRead(() => this.drive.get(id, account.token, signal), signal);
        }
        const bytes = Number(file?.size);
        if (!file || file.trashed || file.appProperties?.y4Kind !== 'backup' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > archiveLimit) {
          throw new Error('This Y4 backup is unavailable to the active Drive account. Refresh the backup list.');
        }
        await diskCheck(parent, bytes * 2);
        const temporary = await mkdtemp(join(parent, '.y4-download-'));
        const path = join(temporary, 'backup.part');
        try {
          await this.drive.download(file, path, account.token, signal, (completed, total, speed, detail) => {
            this.progress = { detail: detail ?? 'Downloading Drive backup', completed, total, speed,
              remaining: !detail && speed > 0 ? (total - completed) / speed : undefined };
          }, async (rejected, transferSignal) => {
            const renewed = await retryGoogleRead(() => this.auth.access(transferSignal, rejected), transferSignal);
            if (renewed.id !== account.id) throw new Error('The active Drive account changed. Select the account and retry.');
            return renewed.token;
          });
          this.report('Checking backup archive');
          return await this.restoreLocal(path, parent, signal, ask);
        } finally { await rm(temporary, { recursive: true, force: true }); }
      });
      this.set('restored', output);
      return { status: 'restored' as const, workspace: output, state: this.state() };
    } catch (error) {
      if (error instanceof OperationCancelled) return { status: 'cancelled' as const, state: this.state() };
      throw error;
    }
  }
}
