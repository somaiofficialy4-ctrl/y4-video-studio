import { enforceProvider } from '../operations/providers.ts';
import { readImportReview } from '../content/review.ts';
import { hasY4Hook } from '../../content-contracts.ts';
import { approvedVersion, draftPreviewVersion, workingVersion } from '../content/preview.ts';
export { approvedVersion } from '../content/preview.ts';
import { speechHash, speechStyle } from './speech-profile.ts';
import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, mkdirSync, mkdtempSync, openSync, fstatSync, readFileSync, readdirSync, closeSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StudioDatabase } from '../database.ts';
import { ResearchData } from '../research/data.ts';
import { projectId } from '../validation.ts';
import { defaultGeminiVoice, geminiTtsModel, matchingGeminiSettings, muuse, voiceTestText } from '../../voice-contracts.ts';
import type { AudioFormat, GeminiVoiceSettings, Pronunciation, VoiceGeneration, VoiceProvider, VoiceSample, VoiceState, VoiceVersion, VoiceAdjustment, TempoRequest } from '../../voice-contracts.ts';
import { applyPronunciation, pronunciationEntry, pronunciationTerm, spokenNarration } from './pronunciation.ts';
import { adjustTempo, type VoiceAudio } from './audio.ts';

type Asset = Pick<VoiceVersion, 'duration' | 'voice' | 'provider' | 'model'> & { asset: string };
type VersionRow = Asset & Omit<VoiceVersion, 'outdated' | 'adjustment'> & Partial<VoiceAdjustment>;
type SampleRow = Omit<VoiceSample, 'settings'> & { settings: string | null };
type VoiceSpec = { text: string; rate: number; settings: GeminiVoiceSettings | null; sample: boolean };
type GeminiSpeech = Pick<import('../ai-service.ts').AiService, 'synthesizeSpeech' | 'noteSpeechCache'>;
const assetColumns = 'a.asset,a.duration,a.provider,a.model,a.voice';
const versionColumns = `v.id,v.scriptRevision,v.rate,v.status,v.created,${assetColumns},j.original,j.originalDuration,j.speed,j.target`;
const versionSource = 'voice_versions v JOIN voice_assets a ON a.asset=v.asset LEFT JOIN voice_adjustments j ON j.take=v.id';
const hashInput = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const audioLimit = 24 * 1024 * 1024;

export function savedRate(db: StudioDatabase, project: string): number {
  return Number(db.db.prepare('SELECT rate FROM voice_settings WHERE project=?').get(project)?.rate ?? 0);
}

export class VoiceService {
  private job?: { project: string; controller: AbortController; startedAt: number };
  private probing?: ReturnType<VoiceAudio['check']>;
  constructor(private readonly db: StudioDatabase, private readonly folder: string, private readonly audio: VoiceAudio,
    private readonly gemini?: GeminiSpeech) {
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
  setPreferences(project: string, provider: VoiceProvider, settings: GeminiVoiceSettings): VoiceState {
    this.db.open(project);
    if (this.job?.project === project) throw new Error('Wait for voice generation before changing its settings.');
    this.db.db.prepare(`INSERT INTO voice_preferences VALUES (?,?,?)
      ON CONFLICT(project) DO UPDATE SET provider=excluded.provider,settings=excluded.settings`)
      .run(project, provider, JSON.stringify(settings));
    return this.state(project);
  }
  state(project: string): VoiceState {
    this.db.open(project);
    const approved = workingVersion(this.db, project);
    const samples = this.samples(project).map((row) => this.sampleVersion(row));
    const preferredGemini = this.preferred(project);
    const cached = samples.find((sample) => sample.provider === 'gemini')?.settings;
    const saved = this.db.db.prepare('SELECT provider, settings FROM voice_preferences WHERE project=?').get(project);
    return {
      provider: saved?.provider === 'edge' ? 'edge' : saved || preferredGemini || cached ? 'gemini' : 'edge',
      geminiSettings: typeof saved?.settings === 'string' ? JSON.parse(saved.settings) as GeminiVoiceSettings :
        preferredGemini ?? cached ?? defaultGeminiVoice,
      startedAt: this.job?.project === project ? this.job.startedAt : undefined,
      ...(draftPreviewVersion(this.db, project) ? { draftPreview: true } : {}),
      approved: approved ? { revision: approved.revision, narration: spokenNarration(approved) } : null,
      rate: savedRate(this.db, project), busy: this.job?.project === project,
      versions: this.rows(project).map((row) => this.version(row, approved?.revision)),
      preferredGemini, samples,
    };
  }
  cancel(project: string): void {
    if (this.job?.project === project) this.job.controller.abort();
  }

  private preferred(project: string): GeminiVoiceSettings | null {
    const row = this.db.db.prepare('SELECT settings FROM preferred_gemini_voice WHERE project=?').get(project);
    return typeof row?.settings === 'string' ? JSON.parse(row.settings) as GeminiVoiceSettings : null;
  }

  private samples(project: string) {
    return this.db.db.prepare(`SELECT s.asset AS id,s.provider,a.voice,a.duration,s.status,s.settings
      FROM voice_samples s JOIN voice_assets a ON a.asset=s.asset WHERE s.project=?`).all(project) as unknown as SampleRow[];
  }

  private sampleVersion(row: SampleRow): VoiceSample {
    return { ...row, settings: row.settings === null ? null : JSON.parse(row.settings) as GeminiVoiceSettings };
  }

  sampleBytes(project: string, id: string): Uint8Array {
    if (!this.samples(project).some((sample) => sample.id === id)) throw new Error('This test audio is no longer selected.');
    return this.assetBytes(id, 'mp3');
  }

  reviewSample(project: string, id: string, approve: boolean): VoiceState {
    if (this.job?.project === project) throw new Error('Wait for the current voice generation.');
    const sample = this.samples(project).find((row) => row.id === id && row.provider === 'gemini');
    if (!sample?.settings || !this.fileIsAvailable(id)) throw new Error('Generate and listen to a Gemini sample first.');
    this.transaction(() => {
      this.db.db.prepare('UPDATE voice_samples SET status=? WHERE project=? AND provider=?')
        .run(approve ? 'approved' : 'rejected', project, 'gemini');
      if (approve) {
        this.db.db.prepare(`INSERT INTO preferred_gemini_voice VALUES (?,?)
          ON CONFLICT(project) DO UPDATE SET settings=excluded.settings`).run(project, sample.settings);
        this.db.db.prepare(`INSERT INTO voice_preferences VALUES (?,'gemini',?)
          ON CONFLICT(project) DO UPDATE SET provider=excluded.provider,settings=excluded.settings`).run(project, sample.settings);
      }
      else this.db.db.prepare('DELETE FROM preferred_gemini_voice WHERE project=? AND settings=?').run(project, sample.settings);
    });
    return this.state(project);
  }

  async sample(project: string, provider: VoiceProvider, settings?: GeminiVoiceSettings, fresh = false, confirmed = false) {
    this.db.open(project);
    if (provider === 'gemini' && !settings) throw new Error('Choose a Gemini test voice.');
    const useGemini = provider === 'gemini' ? settings! : null;
    return this.makeAudio(project, {
      settings: useGemini, rate: 0, sample: true,
      text: useGemini ? voiceTestText : applyPronunciation(voiceTestText, this.dictionary()),
    }, fresh, (asset) => {
      const serialized = useGemini ? JSON.stringify(useGemini) : null;
      const previous = this.samples(project).find((row) => row.provider === provider);
      const status = previous?.id === asset.asset ? previous.status : 'preview';
      this.db.db.prepare(`INSERT INTO voice_samples VALUES (?,?,?,?,?)
        ON CONFLICT(project,provider) DO UPDATE SET asset=excluded.asset,settings=excluded.settings,status=excluded.status`)
        .run(project, provider, asset.asset, serialized, status);
      return { id: asset.asset, provider, settings: useGemini, status, voice: asset.voice, duration: asset.duration } satisfies VoiceSample;
    }, confirmed);
  }

  async generateSelected(input: VoiceGeneration) {
    const { project, scriptRevision, provider, confirmed, fresh, forceReview } = input;
    if (provider !== 'gemini') return this.generateTake(project, scriptRevision, forceReview, null, false, undefined, undefined, true);
    if (confirmed !== true) throw new Error('Explicitly approve this Gemini narration request first.');
    const settings = this.preferred(project);
    if (!settings || !matchingGeminiSettings(settings, this.state(project).geminiSettings)) {
      throw new Error('Generate, review, and approve a Gemini test matching the current settings before full narration.');
    }
    return this.generateTake(project, scriptRevision, forceReview, settings, fresh === true, undefined, undefined, true);
  }

  generate(project: string, revision: number, forceReview: boolean, expectedRate?: number,
    finish?: (version: VoiceVersion) => void): Promise<VoiceVersion> {
    return this.generateTake(project, revision, forceReview, null, false, expectedRate, finish);
  }

  private async generateTake(project: string, revision: number, forceReview: boolean, settings: GeminiVoiceSettings | null,
    fresh: boolean, expectedRate?: number, finish?: (version: VoiceVersion) => void, allowPreview = false) {
    this.db.open(project);
    const allowedScript = () => (allowPreview ? workingVersion : approvedVersion)(this.db, project);
    const script = allowedScript();
    if (!script || script.revision !== revision) throw new Error('Approve the latest script version before generating voiceover.');
    const rate = settings ? 0 : savedRate(this.db, project);
    if (expectedRate !== undefined && rate !== expectedRate) throw new Error('The voice rate changed. Ask for a new proposal or use Voice Studio.');
    const narration = spokenNarration(script);
    const text = settings ? narration : applyPronunciation(narration, this.dictionary());
    if (!hasY4Hook(narration) || !text.trim() || text.length > 12_000) {
      throw new Error('Use an approved narration beginning “Ma ogtahay” within the synthesis text limit.');
    }
    if (settings && /[<>]/.test(text)) throw new Error('Remove angle-bracket speech tags in Script Editor and reapprove the script.');
    return this.makeAudio(project, { text, rate, settings, sample: false }, fresh, (file) => {
      if (allowedScript()?.revision !== revision) {
        throw new Error('The approved script changed during synthesis. Generate again from the new approval.');
      }
      const prior = !forceReview && this.rows(project).find((row) =>
        row.asset === file.asset && row.scriptRevision === revision);
      const version = prior && prior.status !== 'rejected'
        ? this.version(prior, revision) : this.addVersion(project, revision, file, rate);
      finish?.(version);
      return version;
    });
  }

  private async makeAudio<T>(project: string, spec: VoiceSpec, fresh: boolean, save: (asset: Asset) => T, confirmed = true): Promise<T> {
    if (this.job) throw new Error('Another voiceover is running. Wait or cancel it first.');
    const { settings, rate, text, sample } = spec;
    const style = settings ? speechStyle(settings, sample) : '';
    const profile = settings && !sample ? speechHash(settings.voice, '', style, false) : null;
    const hash = settings ? speechHash(settings.voice, text, style, sample) :
      sample ? hashInput(['edge-sample-v1', muuse, rate, text]) : hashInput(['edge-tts-muuse-v1', muuse, rate, text]);
    const existing = this.db.db.prepare('SELECT asset,duration,provider,model,voice FROM voice_assets WHERE project=? AND hash=?')
      .get(project, hash) as Asset | undefined;
    if (!fresh && existing && this.fileIsAvailable(existing.asset)) {
      return this.transaction(() => {
        const result = save(existing);
        if (settings) this.gemini?.noteSpeechCache(sample);
        return result;
      });
    }

    if (sample && settings && !confirmed) throw new Error('Authorize one Gemini request to generate a new test.');
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    this.assertDirectory(this.folder);
    const staging = mkdtempSync(join(this.folder, '.work-'));
    const controller = new AbortController();
    this.job = { project, controller, startedAt: Date.now() };
    const { signal } = controller;
    const format = settings ? 'wav' : 'mp3';
    const raw = join(staging, 'raw.' + format);
    let published: string | undefined;
    try {
      if (settings) {
        if (!this.gemini) throw new Error('Gemini TTS is unavailable.');
        const bytes = await this.gemini.synthesizeSpeech(settings.voice, text, style, sample, signal);
        signal.throwIfAborted();
        writeFileSync(raw, bytes, { mode: 0o600, flag: 'wx' });
      } else {
        const textFile = join(staging, 'narration.txt');
        writeFileSync(textFile, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        enforceProvider(this.db, 'Muuse Neural', Date.now(), true);
        await this.audio.synthesize(textFile, raw, rate, signal);
        rmSync(textFile);
      }
      signal.throwIfAborted();
      const duration = await this.audio.process(raw, join(staging, 'voice.wav'), join(staging, 'voice.mp3'), signal, format);
      signal.throwIfAborted();
      if (!Number.isFinite(duration) || duration <= 0 || (sample && (duration < 1 || duration > 25))) {
        throw new Error(sample ? 'The short test returned an invalid duration (expected 1–25 seconds).' : 'The generated voiceover has no measurable duration.');
      }
      this.assertAudioFile(join(staging, 'voice.wav'));
      this.assertAudioFile(join(staging, 'voice.mp3'));
      rmSync(raw);
      const asset = randomUUID();
      const destination = join(this.folder, asset);
      renameSync(staging, destination);
      published = destination;
      const file: Asset = { asset, duration, voice: settings?.voice ?? muuse,
        provider: settings ? 'gemini' : 'edge', model: settings ? geminiTtsModel : null };
      return this.transaction(() => {
        if (existing) this.db.db.prepare('UPDATE voice_assets SET hash=?,calibrationProfile=COALESCE(calibrationProfile,?) WHERE project=? AND hash=?')
          .run('replaced-' + existing.asset, profile, project, hash);
        this.db.db.prepare('INSERT INTO voice_assets(project,hash,asset,duration,provider,model,voice,calibrationProfile) VALUES (?,?,?,?,?,?,?,?)')
          .run(project, hash, asset, duration, file.provider, file.model, file.voice, profile);
        return save(file);
      });
    } catch (error) {
      if (published) rmSync(published, { force: true, recursive: true });
      if (signal.aborted) throw new Error('Voice generation was cancelled. No new take was saved.');
      throw error;
    } finally {
      rmSync(staging, { force: true, recursive: true });
      this.job = undefined;
    }
  }

  async adjust({ project, id, mode, value }: TempoRequest): Promise<VoiceVersion> {
    if (this.job) throw new Error('Wait for the current Voice Studio operation.');
    if (!Number.isFinite(value) || value <= 0) throw new Error('Enter a valid target duration or speed multiplier.');
    const selected = this.row(project, id);
    const original = selected.original ? this.row(project, selected.original) : selected;
    const revision = original.scriptRevision;
    const checkScript = () => {
      if (approvedVersion(this.db, project)?.revision !== revision) {
        throw new Error('Choose an original take for the current approved script.');
      }
    };
    checkScript();
    const source = this.validateFile(original.asset, 'wav');
    const hash = hashInput(['voice-tempo-v2', original.id, mode, value]);
    const cached = this.db.db.prepare(`SELECT ${versionColumns} FROM ${versionSource}
      WHERE v.project=? AND a.hash=?`).get(project, hash) as VersionRow | undefined;
    if (cached && this.fileIsAvailable(cached.asset)) return this.version(cached, revision);

    const staging = mkdtempSync(join(this.folder, '.work-'));
    const controller = new AbortController();
    const { signal } = controller;
    this.job = { project, controller, startedAt: Date.now() };
    let published: string | undefined;
    try {
      const wav = join(staging, 'voice.wav');
      const mp3 = join(staging, 'voice.mp3');
      const measured = await adjustTempo(source, wav, mp3, { mode, value }, signal);
      signal.throwIfAborted();
      checkScript();
      this.assertAudioFile(wav);
      this.assertAudioFile(mp3);
      const asset = randomUUID();
      const destination = join(this.folder, asset);
      renameSync(staging, destination);
      published = destination;
      return this.transaction(() => {
        if (cached) this.db.db.prepare('UPDATE voice_assets SET hash=? WHERE asset=?').run('replaced-' + cached.asset, cached.asset);
        this.db.db.prepare('INSERT INTO voice_assets(project,hash,asset,duration,provider,model,voice) VALUES (?,?,?,?,?,?,?)')
          .run(project, hash, asset, measured.duration, original.provider, original.model, original.voice);
        const adjustment = { original: original.id, originalDuration: measured.originalDuration, speed: measured.speed, target: measured.target };
        return this.addVersion(project, revision, { ...original, asset, duration: measured.duration }, original.rate, adjustment);
      });
    } catch (error) {
      if (published) rmSync(published, { force: true, recursive: true });
      if (signal.aborted) throw new Error('Audio adjustment cancelled. No new take was saved.');
      throw error;
    } finally {
      this.job = undefined;
      rmSync(staging, { force: true, recursive: true });
    }
  }

  review(project: string, id: string, decision: 'approved' | 'rejected', listened = false): VoiceVersion {
    const row = this.row(project, id);
    if (row.original && decision === 'approved' && !listened) throw new Error('Listen to the adjusted take and confirm your review before approving it.');
    const draft = draftPreviewVersion(this.db, project);
    const revision = (draft ?? approvedVersion(this.db, project))?.revision;
    if (row.scriptRevision !== revision) throw new Error('This take belongs to an outdated script.');
    if (!this.fileIsAvailable(row.asset)) throw new Error('The audio files are missing. Regenerate this voiceover.');
    return this.transaction(() => {
      if (decision === 'approved') this.db.db.prepare(
        "UPDATE voice_versions SET status='preview' WHERE project=? AND status='approved' AND (?=0 OR scriptRevision=?)")
        .run(project, draft ? 1 : 0, revision);
      this.db.db.prepare(`UPDATE voice_versions SET status=?,
        calibrationApprovedAt=CASE WHEN ?='approved' THEN ? ELSE calibrationApprovedAt END WHERE project=? AND id=?`)
        .run(decision, draft || row.original ? null : decision, Date.now(), project, id);
      return this.version({ ...row, status: decision }, revision);
    });
  }

  bytes(project: string, id: string, format: AudioFormat): Uint8Array {
    const { asset } = this.row(project, id);
    return this.assetBytes(asset, format);
  }

  assertExportable(project: string, id: string) {
    const row = this.row(project, id);
    const script = new ResearchData(this.db.db).version(project, row.scriptRevision);
    if (draftPreviewVersion(this.db, project) || (script?.imported && (script.state !== 'approved' || !readImportReview(this.db, project, script)))) {
      throw new Error('Draft Preview narration cannot be exported. Use a verified and approved imported script.');
    }
  }

  approvedFile(project: string, id: string) { return this.narrationFile(project, id, false); }

  workingFile(project: string, id: string) { return this.narrationFile(project, id, true); }

  private narrationFile(project: string, id: string, preview: boolean) {
    const row = this.row(project, id);
    if (row.status !== 'approved' || row.scriptRevision !== (preview ? workingVersion : approvedVersion)(this.db, project)?.revision) {
      throw new Error('Approve the current narration.');
    }
    return this.validateFile(row.asset, 'wav');
  }

  private addVersion(project: string, scriptRevision: number, file: Asset, rate: number, adjustment?: VoiceAdjustment): VoiceVersion {
    const row: VersionRow = { ...file, ...adjustment, id: randomUUID(), scriptRevision, rate, status: 'preview', created: Date.now() };
    this.db.db.prepare('INSERT INTO voice_versions(id,project,scriptRevision,asset,rate,status,created) VALUES (?,?,?,?,?,?,?)')
      .run(row.id, project, scriptRevision, file.asset, rate, row.status, row.created);
    if (adjustment) this.db.db.prepare('INSERT INTO voice_adjustments VALUES (?,?,?,?,?)')
      .run(row.id, adjustment.original, adjustment.originalDuration, adjustment.speed, adjustment.target);
    return this.version(row, scriptRevision);
  }
  private rows(project: string): VersionRow[] {
    return this.db.db.prepare(`SELECT ${versionColumns}
      FROM ${versionSource} WHERE v.project=? AND (v.status='approved' OR v.rowid IN (
        SELECT rowid FROM voice_versions WHERE project=? ORDER BY created DESC,rowid DESC LIMIT 50))
      ORDER BY v.created DESC,v.rowid DESC`)
      .all(project, project) as unknown as VersionRow[];
  }
  private row(project: string, id: string): VersionRow {
    const row = this.db.db.prepare(`SELECT ${versionColumns}
      FROM ${versionSource} WHERE v.project=? AND v.id=?`).get(project, id);
    if (!row) throw new Error('Voiceover version could not be found for this project.');
    return row as unknown as VersionRow;
  }
  private version(row: VersionRow, current?: number): VoiceVersion {
    const { id, scriptRevision, rate, status, created, duration, voice, provider, model } = row;
    return { id, scriptRevision, rate, status: scriptRevision !== current && status === 'approved' ? 'preview' : status,
      ...(row.original ? { adjustment: { original: row.original, originalDuration: row.originalDuration!, speed: row.speed!, target: row.target ?? null } } : {}),
      created, duration, voice, provider, model, outdated: scriptRevision !== current };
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
