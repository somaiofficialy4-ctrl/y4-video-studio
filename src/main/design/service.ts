import { editorialTextFindings } from './text-quality.ts';
import { sceneMatchScore } from '../media/plan.ts';
import type { TypographyFonts } from './typography-fonts.ts';
import { publicationHeadline } from '../../design/headline.ts';
import { editionLayouts } from '../../design/edition-layouts.ts';
import { closingTemplateIssue, projectTemplate } from '../../design/segments.ts';
import type { TimelineService } from '../timeline/service.ts';
import type { TemplateId } from '../../design/catalog.ts';
import { galleryPreferences, noteTemplateUse, setGalleryFavorite } from './gallery.ts';
import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { defaultDesign, outroStart, type DesignState, type DesignSettings, type Format, type QualityFinding } from '../../design/contracts.ts';
import { narrationTimingIssue, previewTiming, productionCoverageIssue } from '../../design/timing.ts';
import { recommend, sequenceStoryboard } from '../../design/planning.ts';
import type { StudioDatabase } from '../database.ts';
import { imageFormats, prepareImage } from '../media/image.ts';
import type { MediaService } from '../media/service.ts';
import { draftPreviewWarning } from '../../content-contracts.ts';
import { approvedVersion, draftPreviewVersion, workingVersion } from '../content/preview.ts';
import type { VoiceService } from '../voice/service.ts';
import type { LocalMedia } from './files.ts';
import type { ProofEngine } from './render.ts';

type DesignRow = { revision: number; settings: string; logo: string | null; approval: string | null };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const knownId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export class DesignService {
  private logoBusy = false;
  private readonly reviewedRenders = new Map<string, { fingerprint: string; findings: QualityFinding[] }>();

  constructor(private readonly studio: StudioDatabase, private readonly media: MediaService,
    private readonly voice: VoiceService, private readonly folder: string, private readonly engine?: ProofEngine, private readonly timeline?: TimelineService, readonly typographyFonts?: TypographyFonts) {}

  private row(project: string) {
    return this.studio.db.prepare('SELECT revision,settings,logo,approval FROM project_designs WHERE project=?').get(project) as
      DesignRow | undefined;
  }

  private logoFile(project: string, id: string): string {
    if (!knownId.test(project) || !knownId.test(id) || !lstatSync(this.folder).isDirectory()) throw new Error('Logo unavailable.');
    const folder = join(this.folder, project);
    const path = join(folder, id + '.png');
    if (!lstatSync(folder).isDirectory() || !lstatSync(path).isFile()) throw new Error('Logo unavailable.');
    return path;
  }

  private inspect(project: string) {
    const brief = this.studio.open(project);
    const row = this.row(project);
    const script = workingVersion(this.studio, project);
    const draft = !!draftPreviewVersion(this.studio, project);
    const storyboard = this.media.state(project);
    const baseline = sequenceStoryboard(storyboard);
    const timeline = this.timeline?.projection(project, storyboard, script?.revision);
    const { narrationFrames, assets } = baseline;
    const scenes = timeline?.scenes ?? baseline.scenes;
    const issues = timeline ? timeline.issues.map(({ message }) => message) : baseline.issues;
    const files = new Map<string, LocalMedia>();
    const sourceIssues = new Set<string>();
    for (const scene of scenes) for (const clip of scene.clips) {
      clip.url = `y4-media://design/clip/${project}/${clip.id}`;
      if (files.has(clip.id)) continue;
      try {
        const path = this.media.approvedSource(project, clip.id);
        files.set(clip.id, { path, contentType: 'application/octet-stream' });
      } catch { delete clip.url; sourceIssues.add(`Scene ${scene.index + 1} is missing an original approved clip. Reimport and approve the source.`); }
    }
    issues.push(...sourceIssues);
    if (!issues.length && storyboard.voiceDuration !== null && !narrationTimingIssue(storyboard.voiceDuration)) {
      const coverageIssue = productionCoverageIssue(storyboard.voiceDuration, scenes);
      if (coverageIssue) issues.push(coverageIssue);
    }
    if (draft) issues.unshift(draftPreviewWarning);
    if (!script || !/^Ma ogtahay\b/i.test(script.narration.hook.trim())) {
      issues.unshift('Approve a script with narration beginning “Ma ogtahay”.');
    }
    const voiceId = storyboard.voice;
    let narration: string | undefined;
    if (voiceId) {
      try {
        files.set('narration', { path: this.voice.workingFile(project, voiceId), contentType: 'audio/wav' });
        narration = `y4-media://design/voice/${project}/${voiceId}`;
      } catch { issues.push('The approved narration audio is unavailable.'); }
    }
    let logo: string | undefined;
    if (row?.logo) {
      try {
        files.set('logo', { path: this.logoFile(project, row.logo), contentType: 'image/png' });
        logo = `y4-media://design/logo/${project}/${row.logo}`;
      } catch { /* The original brand asset must be available before approval. */ }
    }
    if (!logo) issues.push('Import the original Y4 logo to approve the design.');

    const assigned = new Set(scenes.flatMap(({ clips }) => clips.map(({ id }) => id)));
    const suggested = recommend(brief, script ? Object.values(script.narration).join(' ') : '', assets.filter(({ id }) => assigned.has(id)));
    const settings = row ? JSON.parse(row.settings) as DesignSettings : defaultDesign;
    const typographyScenes = !draft && (settings.typography || scenes.some((scene) => scene.typography))
      ? scenes.map((scene) => ({ ...scene, ...(scene.branding ? {} : { typographyContext: storyboard.scenes.find(({ index }) =>
        index === scene.index)?.narration }) }))
      : scenes;
    const fontIds = new Set([settings.typography, ...scenes.map(({ typography }) => typography)]
      .flatMap((typography) => [typography?.font, typography?.pairing].filter((id): id is string => id?.startsWith('custom-') ?? false)));
    const importedFonts = [...fontIds].flatMap((id) => {
      const font = this.typographyFonts?.get(id);
      if (!font) { issues.push('Restore the selected imported font or choose another font.'); return []; }
      files.set(id, this.typographyFonts!.file(id));
      return [font];
    });
    const manifest = { ...(importedFonts.length ? { importedFonts } : {}), title: publicationHeadline(script, draft), scenes: typographyScenes, narration, narrationFrames, logo };
    const closingIssue = closingTemplateIssue({ settings, recommendation: suggested.template, manifest }, outroStart);
    if (closingIssue) issues.push(closingIssue);
    const inputs = [settings, suggested.template, script?.revision, voiceId, manifest];
    // Previously approved designs must be reviewed again if their edition changed.
    const selected = new Set([projectTemplate({ settings, recommendation: suggested.template }),
      ...scenes.flatMap(({ template }) => template ? [template] : [])]);
    const revised = [...selected].flatMap((id) => {
      const layout = editionLayouts.get(id);
      return layout ? [{ id, layout }] : [];
    });
    const versioned = revised.length ? [...inputs, revised] : inputs;
    const fingerprint = hash(timeline ? [...versioned, timeline.epoch] : versioned);
    const approval = row?.approval ? row.approval === fingerprint && !issues.length ? 'approved' : 'outdated' : 'draft';
    const state: DesignState = { ...(draft ? { draftPreview: true } : {}), timelineEpoch: timeline?.epoch, settings, recommendation: suggested.template, reason: suggested.reason,
      revision: row?.revision ?? 0, approval, issues, manifest, narrationSeconds: storyboard.voiceDuration,
      preview: previewTiming(storyboard.voiceDuration, scenes) };
    return { state, files, fingerprint };
  }

  state(project: string) { return this.inspect(project).state; }

  private checkedRow(project: string, revision: number) {
    this.studio.open(project);
    const row = this.row(project);
    if ((row?.revision ?? 0) !== revision) throw new Error('The saved design changed. Reload it before continuing.');
    return row;
  }

  private write(project: string, revision: number, settings: DesignSettings, logo: string | null, approval: string | null) {
    this.studio.db.prepare(`INSERT INTO project_designs VALUES (?,?,?,?,?)
      ON CONFLICT(project) DO UPDATE SET revision=excluded.revision, settings=excluded.settings,
        logo=excluded.logo, approval=excluded.approval`).run(project, revision + 1, JSON.stringify(settings), logo, approval);
  }

  gallery() { return galleryPreferences(this.studio.db); }

  favorite(id: TemplateId, favorite: boolean) { return setGalleryFavorite(this.studio.db, id, favorite); }

  save(project: string, revision: number, settings: DesignSettings) {
    const row = this.checkedRow(project, revision);
    if (row?.settings === JSON.stringify(settings)) return this.state(project);
    const db = this.studio.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      this.write(project, revision, settings, row?.logo ?? null, null);
      const state = this.state(project);
      noteTemplateUse(db, settings.template === 'automatic' ? state.recommendation : settings.template);
      db.exec('COMMIT');
      return state;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  approve(project: string, revision: number) {
    const row = this.checkedRow(project, revision);
    const { state, fingerprint } = this.inspect(project);
    if (!row || state.issues.length) throw new Error(state.issues[0] ?? 'Save the design before approving.');
    this.write(project, revision, state.settings, row.logo, fingerprint);
    return this.state(project);
  }

  async importLogo(project: string, revision: number, selected: string) {
    const row = this.checkedRow(project, revision);
    if (this.logoBusy) throw new Error('Wait for the current logo import.');
    const extension = extname(selected).toLowerCase();
    if (!imageFormats.has(extension)) throw new Error('Choose the original PNG, JPEG, or WebP logo.');
    this.logoBusy = true;
    let staging: string | undefined;
    let published: string | undefined;
    try {
      const stat = await lstat(selected);
      if (!stat.isFile() || stat.size < 1 || stat.size > 10 * 1024 * 1024) throw new Error('Choose a regular image up to 10 MB.');
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      if (!(await lstat(this.folder)).isDirectory()) throw new Error('Logo storage is unavailable.');
      const folder = join(this.folder, project);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      if (!(await lstat(folder)).isDirectory()) throw new Error('Project logo storage is unavailable.');
      staging = await mkdtemp(join(folder, '.logo-'));
      const input = join(staging, 'original' + extension);
      await copyFile(selected, input, constants.COPYFILE_EXCL);
      if ((await lstat(input)).size > 10 * 1024 * 1024) throw new Error('Choose a regular image up to 10 MB.');
      const normalized = join(staging, 'logo.png');
      await prepareImage(input, normalized);
      const logo = randomUUID();
      const destination = join(folder, logo + '.png');
      await rename(normalized, destination);
      published = destination;
      this.checkedRow(project, revision);
      this.write(project, revision, row ? JSON.parse(row.settings) as DesignSettings : defaultDesign, logo, null);
      published = undefined;
      return this.state(project);
    } finally {
      this.logoBusy = false;
      if (staging) await rm(staging, { recursive: true, force: true });
      if (published) await rm(published, { force: true });
    }
  }

  productionInputs(project: string, revision: number) {
    this.checkedRow(project, revision);
    const { state, files, fingerprint } = this.inspect(project);
    if (state.issues.length) throw new Error(state.issues[0]);
    if (!approvedVersion(this.studio, project) || state.approval !== 'approved') throw new Error('Approve the current, complete design before rendering.');
    const revalidate = () => {
      const current = this.inspect(project);
      if (current.fingerprint !== fingerprint || current.state.approval !== 'approved') {
        throw new Error('The approved production inputs changed during rendering.');
      }
    };
    return { state, files, revalidate, fingerprint };
  }

  productionReviewInputs(project: string, revision: number) {
    const inputs = this.productionInputs(project, revision);
    const issue = narrationTimingIssue(inputs.state.narrationSeconds) ??
      productionCoverageIssue(inputs.state.narrationSeconds!, inputs.state.manifest.scenes);
    if (issue) throw new Error(issue);
    const currentFingerprint = () => hash(['native-review-v1', inputs.fingerprint, [...inputs.files].map(([id, file]) => {
      const stat = lstatSync(file.path, { bigint: true });
      return [id, stat.ino, stat.dev, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    })]);
    const fingerprint = currentFingerprint();
    return { ...inputs, fingerprint, revalidate: () => {
      inputs.revalidate();
      if (currentFingerprint() !== fingerprint) throw new Error('Approved local media changed during rendering.');
    } };
  }

  reviewedMaster(project: string, format: Format, fingerprint: string) {
    return this.engine?.reviewFile(hash(['review', project, format, fingerprint]));
  }

  hasReviewRender(project: string, format: Format, fingerprint: string) {
    return this.reviewedRenders.get(`${project}/${format}`)?.fingerprint === fingerprint;
  }

  reviewFindings(project: string, format: Format, fingerprint: string) {
    const review = this.reviewedRenders.get(`${project}/${format}`);
    return review?.fingerprint === fingerprint ? review.findings : [];
  }

  async saveAnalysisProxy(project: string, revision: number,
    format: Format, reviewUrl: string, destination: string) {
    const inputs = this.productionReviewInputs(project, revision);
    const source = this.reviewedMaster(project, format, inputs.fingerprint);
    if (!source || !this.hasReviewRender(project, format, inputs.fingerprint)) {
      throw new Error('Render the current production review first.');
    }
    const mediaId = reviewUrl.match(/^y4-media:\/\/design\/proof\/([a-f0-9-]+)$/i)?.[1];
    if (!mediaId || this.engine?.file(mediaId).path !== source) {
      throw new Error('The displayed review is no longer current.');
    }
    if (extname(destination).toLowerCase() !== '.mp4') {
      throw new Error('Choose an MP4 destination.');
    }
    inputs.revalidate();
    await copyFile(source, destination, constants.COPYFILE_EXCL);
    try {
      inputs.revalidate();
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
    return true;
  }

  async renderProductionReview(project: string, revision: number, format: Format) {
    if (!this.engine) throw new Error('The review encoder is unavailable.');
    const { state, files, revalidate, fingerprint } = this.productionReviewInputs(project, revision);
    const result = await this.engine.proof(state, files, format, revalidate, 'review', hash(['review', project, format, fingerprint]));
    const key = `${project}/${format}`;
    const storyboard = this.media.state(project);
    const assets = new Map(storyboard.assets.map((asset) => [asset.id, asset]));
    const narration = new Map(storyboard.scenes.map((scene) => [scene.index, scene.narration]));
    const relevance = state.manifest.scenes.flatMap((scene) => scene.clips.flatMap((clip): QualityFinding[] => {
      const asset = assets.get(clip.id);
      const words = narration.get(scene.index);
      if (!asset || !words || asset.flow || sceneMatchScore(words, [asset.title, asset.description].filter(Boolean).join(' '))) return [];
      return [{ check: 'relevance', from: clip.from / 30, to: (clip.from + clip.frames) / 30,
        detail: `Scene ${scene.index + 1}: footage metadata has weak overlap with the narration. Verify visual relevance and source rights.` }];
    }));
    const findings = [...(result.findings ?? []), ...relevance, ...editorialTextFindings(state, format)].sort((a, b) => a.from - b.from).slice(0, 60);
    this.reviewedRenders.set(key, { fingerprint, findings });
    if (this.reviewedRenders.size > 32) this.reviewedRenders.delete(this.reviewedRenders.keys().next().value!);
    return { ...result, findings };
  }

  async renderProof(project: string, revision: number, format: Format, segment: 'opening' | 'outro' = 'opening') {
    if (!this.engine) throw new Error('The proof encoder is unavailable.');
    this.checkedRow(project, revision);
    const { state, files, fingerprint } = this.inspect(project);
    return this.engine.proof(state, files, format, () => {
      this.checkedRow(project, revision);
      if (this.inspect(project).fingerprint !== fingerprint) throw new Error('The proof inputs changed. Render the current saved design.');
    }, segment === 'outro' ? 'outro-proof' : 'proof', hash(['design-proof', project, revision, format, segment, fingerprint]));
  }

  async renderHyperFramesPreview(project: string, revision: number, format: Format) {
    if (!this.engine) throw new Error('The HyperFrames preview encoder is unavailable.');
    this.checkedRow(project, revision);
    const { state, files, fingerprint } = this.inspect(project);
    return this.engine.proof(state, files, format, () => {
      this.checkedRow(project, revision);
      if (this.inspect(project).fingerprint !== fingerprint) throw new Error('The preview inputs changed during rendering.');
    }, 'preview', hash([project, revision, format, fingerprint, state.preview]));
  }

  cancelRender() { this.engine?.cancel(); }

  file(parts: string[]): LocalMedia {
    const [kind, project, id] = parts;
    if (kind === 'font' && parts.length === 2 && this.typographyFonts) return this.typographyFonts.file(project);
    if (kind === 'proof' && parts.length === 2 && this.engine) return this.engine.file(project);
    if (parts.length !== 3 || !knownId.test(project) || !knownId.test(id)) throw new Error('Invalid production media.');
    if (kind === 'clip') {
      this.media.approvedSource(project, id);
      return this.media.preview(id);
    }
    if (kind === 'voice') return { path: this.voice.workingFile(project, id), contentType: 'audio/wav' };
    if (kind === 'logo' && this.row(project)?.logo === id) {
      return { path: this.logoFile(project, id), contentType: 'image/png' };
    }
    throw new Error('Production media is unavailable.');
  }
}
