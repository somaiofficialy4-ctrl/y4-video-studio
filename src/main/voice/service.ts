import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, mkdirSync, mkdtempSync, openSync, fstatSync, readFileSync, readdirSync, closeSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StudioDatabase } from '../database.ts';
import { ResearchData } from '../research/data.ts';
import { projectId } from '../validation.ts';
import { muuse } from '../../voice-contracts.ts';
import type { AudioFormat, Pronunciation, VoiceState, VoiceVersion } from '../../voice-contracts.ts';
import { applyPronunciation, pronunciationEntry, pronunciationTerm, spokenNarration } from './pronunciation.ts';
import type { VoiceAudio } from './audio.ts';

type Asset = { asset: string; duration: number };
type VersionRow = Asset & Omit<VoiceVersion, 'outdated' | 'voice'>;
const audioLimit = 24 * 1024 * 1024;

export function approvedVersion(db: StudioDatabase, project: string) {
  const latest = new ResearchData(db.db).versions(project)[0];
  return latest?.state === 'approved' ? latest : undefined;
}

export function savedRate(db: StudioDatabase, project: string): number {
  return Number(db.db.prepare('SELECT rate FROM voice_settings WHERE project=?').get(project)?.rate ?? 0);
}

export class VoiceService {
  private job?: { project: string; controller: AbortController };
  private probing?: ReturnType<VoiceAudio['check']>;
  constructor(private readonly db: StudioDatabase, private readonly folder: string, private readonly audio: VoiceAudio) {
    // Recover interrupted staging directories after the single-instance lock is acquired.
    try {
      this.assertDirectory(folder);
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.isDirectory() && /^\.work-[a-zA-Z0-9]{6}$/.test(entry.name)) {
          rmSync(join(folder, entry.name), { recursive: true, force: true });
        }
      }
    } catch { /* The storage directory is checked again when needed. */ }
  }

  close(): void { this.job?.controller.abort(); }
  check() {
    this.probing ??= this.audio.check().finally(() => { this.probing = undefined; });
    return this.probing;
  }
  dictionary(): Pronunciation[] {
    return this.db.db.prepare('SELECT term, spoken FROM voice_dictionary ORDER BY lower(term)').all() as unknown as Pronunciation[];
  }
  savePronunciation(input: Pronunciation): Pronunciation[] {
    const value = pronunciationEntry(input.term, input.spoken);
    const existing = this.dictionary().find(({ term }) => pronunciationTerm(term) === pronunciationTerm(value.term));
    if (!existing && this.dictionary().length >= 100) throw new Error('Remove an entry before adding more pronunciation overrides.');
    this.db.db.prepare('INSERT INTO voice_dictionary VALUES (?,?) ON CONFLICT(term) DO UPDATE SET spoken=excluded.spoken')
      .run(existing?.term ?? value.term, value.spoken);
    return this.dictionary();
  }
  removePronunciation(term: string): Pronunciation[] {
    this.db.db.prepare('DELETE FROM voice_dictionary WHERE term=?').run(term);
    return this.dictionary();
  }
  setRate(project: string, rate: number): VoiceState {
    this.db.open(project);
    if (this.job?.project === project) throw new Error('Wait for voice generation before changing its rate.');
    if (!Number.isInteger(rate) || rate < -10 || rate > 10) throw new Error('Choose a rate between −10% and +10%.');
    this.db.db.prepare('INSERT INTO voice_settings VALUES (?,?) ON CONFLICT(project) DO UPDATE SET rate=excluded.rate').run(project, rate);
    return this.state(project);
  }
  state(project: string): VoiceState {
    this.db.open(project);
    const approved = approvedVersion(this.db, project);
    return {
      approved: approved ? { revision: approved.revision, narration: spokenNarration(approved) } : null,
      rate: savedRate(this.db, project), busy: this.job?.project === project,
      versions: this.rows(project).map((row) => this.version(row, approved?.revision)),
    };
  }
  cancel(project: string): void {
    if (this.job?.project === project) this.job.controller.abort();
  }

  async generate(project: string, revision: number, forceReview: boolean, expectedRate?: number,
    finish?: (version: VoiceVersion) => void): Promise<VoiceVersion> {
    if (this.job) throw new Error('Another voiceover is running. Wait or cancel it first.');
    this.db.open(project);
    const script = approvedVersion(this.db, project);
    if (!script || script.revision !== revision) throw new Error('Approve the latest script version before generating voiceover.');
    const rate = savedRate(this.db, project);
    if (expectedRate !== undefined && rate !== expectedRate) throw new Error('The voice rate changed. Ask for a new proposal or use Voice Studio.');
    const text = applyPronunciation(spokenNarration(script), this.dictionary());
    if (!text.trim() || text.length > 12_000) throw new Error('Approved narration is empty or exceeds the synthesis text limit.');
    const hash = createHash('sha256').update(JSON.stringify(['edge-tts-muuse-v1', muuse, rate, text])).digest('hex');
    const existing = this.db.db.prepare('SELECT asset,duration FROM voice_assets WHERE project=? AND hash=?')
      .get(project, hash) as Asset | undefined;
    if (existing) {
      const prior = this.rows(project).find((row) => row.asset === existing.asset && row.scriptRevision === revision);
      if (this.fileIsAvailable(existing.asset)) {
        return this.transaction(() => {
          const version = !forceReview && prior && prior.status !== 'rejected'
            ? this.version(prior, revision) : this.addVersion(project, revision, existing, rate);
          finish?.(version);
          return version;
        });
      }
    }

    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    this.assertDirectory(this.folder);
    const staging = mkdtempSync(join(this.folder, '.work-'));
    const controller = new AbortController();
    this.job = { project, controller };
    const { signal } = controller;
    const textFile = join(staging, 'narration.txt');
    const raw = join(staging, 'raw.mp3');
    let published: string | undefined;
    try {
      writeFileSync(textFile, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await this.audio.synthesize(textFile, raw, rate, signal);
      signal.throwIfAborted();
      const duration = await this.audio.process(raw, join(staging, 'voice.wav'), join(staging, 'voice.mp3'), signal);
      signal.throwIfAborted();
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('The generated voiceover has no measurable duration.');
      this.assertAudioFile(join(staging, 'voice.wav'));
      this.assertAudioFile(join(staging, 'voice.mp3'));
      if (approvedVersion(this.db, project)?.revision !== revision) throw new Error('The approved script changed during synthesis. Generate again from the new approval.');
      rmSync(textFile);
      rmSync(raw);
      const asset = randomUUID();
      const destination = join(this.folder, asset);
      renameSync(staging, destination);
      published = destination;
      return this.storeAsset(project, hash, asset, duration, revision, rate, existing, finish);
    } catch (error) {
      if (published) rmSync(published, { force: true, recursive: true });
      if (signal.aborted) throw new Error('Voice generation was cancelled. No new take was saved.');
      throw error;
    } finally {
      rmSync(staging, { force: true, recursive: true });
      this.job = undefined;
    }
  }

  review(project: string, id: string, decision: 'approved' | 'rejected'): VoiceVersion {
    const row = this.row(project, id);
    const revision = approvedVersion(this.db, project)?.revision;
    if (row.scriptRevision !== revision) throw new Error('This take belongs to an outdated script.');
    if (!this.fileIsAvailable(row.asset)) throw new Error('The audio files are missing. Regenerate this voiceover.');
    return this.transaction(() => {
      if (decision === 'approved') this.db.db.prepare(
        "UPDATE voice_versions SET status='preview' WHERE project=? AND status='approved'").run(project);
      this.db.db.prepare('UPDATE voice_versions SET status=? WHERE project=? AND id=?').run(decision, project, id);
      return this.version({ ...row, status: decision }, revision);
    });
  }

  bytes(project: string, id: string, format: AudioFormat): Uint8Array {
    const { asset } = this.row(project, id);
    return this.assetBytes(asset, format);
  }

  approvedFile(project: string, id: string) {
    const row = this.row(project, id);
    if (row.status !== 'approved' || row.scriptRevision !== approvedVersion(this.db, project)?.revision) {
      throw new Error('Approve the current Muuse narration.');
    }
    return this.validateFile(row.asset, 'wav');
  }

  private storeAsset(project: string, hash: string, asset: string, duration: number, revision: number, rate: number,
    previous?: Asset, finish?: (version: VoiceVersion) => void): VoiceVersion {
    return this.transaction(() => {
      if (previous) {
        // Keep previous history and redirect the cache key to the replacement files.
        this.db.db.prepare('UPDATE voice_assets SET hash=? WHERE project=? AND hash=?').run('replaced-' + previous.asset, project, hash);
      }
      this.db.db.prepare('INSERT INTO voice_assets VALUES (?,?,?,?)').run(project, hash, asset, duration);
      const version = this.addVersion(project, revision, { asset, duration }, rate);
      finish?.(version);
      return version;
    });
  }
  private addVersion(project: string, scriptRevision: number, file: Asset, rate: number): VoiceVersion {
    const row: VersionRow = { ...file, id: randomUUID(), scriptRevision, rate, status: 'preview', created: Date.now() };
    this.db.db.prepare('INSERT INTO voice_versions VALUES (?,?,?,?,?,?,?)')
      .run(row.id, project, scriptRevision, file.asset, rate, row.status, row.created);
    return this.version(row, scriptRevision);
  }
  private rows(project: string): VersionRow[] {
    return this.db.db.prepare(`SELECT v.id,v.scriptRevision,v.rate,v.status,v.created,a.asset,a.duration
      FROM voice_versions v JOIN voice_assets a ON a.asset=v.asset WHERE v.project=? ORDER BY v.created DESC,v.rowid DESC LIMIT 50`)
      .all(project) as unknown as VersionRow[];
  }
  private row(project: string, id: string): VersionRow {
    const row = this.db.db.prepare(`SELECT v.id,v.scriptRevision,v.rate,v.status,v.created,a.asset,a.duration
      FROM voice_versions v JOIN voice_assets a ON a.asset=v.asset WHERE v.project=? AND v.id=?`).get(project, id);
    if (!row) throw new Error('Voiceover version could not be found for this project.');
    return row as unknown as VersionRow;
  }
  private version(row: VersionRow, current?: number): VoiceVersion {
    const { id, scriptRevision, rate, status, created, duration } = row;
    return { id, scriptRevision, rate, status: scriptRevision !== current && status === 'approved' ? 'preview' : status,
      created, duration, voice: muuse, outdated: scriptRevision !== current };
  }
  private assertDirectory(path: string): void {
    if (!lstatSync(path).isDirectory()) throw new Error('Voiceover storage must be a regular local directory.');
  }
  private fileIsAvailable(asset: string): boolean {
    try {
      this.validateFile(asset, 'wav');
      this.validateFile(asset, 'mp3');
      return true;
    } catch { return false; }
  }
  private validateFile(asset: string, format: AudioFormat): string {
    projectId(asset);
    this.assertDirectory(this.folder);
    const folder = join(this.folder, asset);
    this.assertDirectory(folder);
    const path = join(folder, format === 'wav' ? 'voice.wav' : 'voice.mp3');
    this.assertAudioFile(path);
    return path;
  }
  private assertAudioFile(path: string): void {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size < 1 || stat.size > audioLimit) throw new Error('Voiceover file is missing or invalid.');
  }
  private assetBytes(asset: string, format: AudioFormat): Uint8Array {
    try {
      const fd = openSync(this.validateFile(asset, format), constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size < 1 || stat.size > audioLimit) throw new Error();
        return new Uint8Array(readFileSync(fd));
      } finally { closeSync(fd); }
    } catch { throw new Error('Voiceover audio is unavailable or exceeds the preview limit.'); }
  }
  private transaction<T>(work: () => T): T {
    this.db.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.db.exec('ROLLBACK');
      throw error;
    }
  }
}
