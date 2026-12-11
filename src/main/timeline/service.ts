import { publicationHeadline } from '../../design/headline.ts';
import { rankTemplates } from '../../design/recommendations.ts';
import { galleryPreferences } from '../design/gallery.ts';
import { availableParallelism } from 'node:os';
import { catalog, type TemplateId } from '../../design/catalog.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { StudioDatabase } from '../database.ts';
import type { MediaService } from '../media/service.ts';
import type { MediaState } from '../../media-contracts.ts';
import { maxSceneClips } from '../../media-contracts.ts';
import { sceneKey } from '../media/plan.ts';
import { ResearchData } from '../research/data.ts';
import { canPreviewScript, draftPreviewVersion, workingVersion } from '../content/preview.ts';
import type { VoiceService } from '../voice/service.ts';
import { provenance, recommend, sequenceStoryboard } from '../../design/planning.ts';
import { previewTiming } from '../../design/timing.ts';
import { outroStart, totalFrames, type Format } from '../../design/contracts.ts';
import { isBrandingScene, projectTimeline, reviewTimeline, sourceFrames, toFrame } from '../../timeline/planning.ts';
import type { TimelineContent, TimelineEdit, TimelineScene, TimelineState } from '../../timeline/contracts.ts';

type Head = { version: number; epoch: number; redo: string };
type Snapshot = { payload: string; parent: number | null };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const storyboardDigest = (media: MediaState) => digest(media.scenes.map(({ index, start, end, narration, clips }) =>
  [index, start, end, narration, clips]));

export class TimelineService {
  constructor(private readonly studio: StudioDatabase, private readonly media: MediaService, private readonly voice: VoiceService) {}

  private head(project: string) {
    return this.studio.db.prepare('SELECT version,epoch,redo FROM timeline_heads WHERE project=?').get(project) as Head | undefined;
  }

  private snapshot(project: string, version: number) {
    const row = this.studio.db.prepare('SELECT payload,parent FROM timeline_versions WHERE project=? AND version=?')
      .get(project, version) as Snapshot | undefined;
    if (!row) throw new Error('The timeline revision is no longer available.');
    return { content: JSON.parse(row.payload) as TimelineContent, parent: row.parent };
  }

  private assets(media: MediaState) {
    const allowed = new Set(media.assignable);
    return new Map(media.assets.filter(({ id }) => allowed.has(id)).map((asset) => [asset.id, asset]));
  }

  private previewAssets(project: string, media: MediaState, content: TimelineContent | null) {
    const assets = this.assets(media);
    const used = new Set(content?.scenes.flatMap(({ clips }) => clips.map(({ asset }) => asset)));
    for (const id of used) {
      if (!assets.has(id)) continue;
      try { this.media.approvedSource(project, id); } catch { assets.delete(id); }
    }
    return assets;
  }

  projection(project: string, media: MediaState, script: number | undefined) {
    const head = this.head(project);
    if (!head) return null;
    const { content } = this.snapshot(project, head.version);
    const assets = this.previewAssets(project, media, content);
    const issues = reviewTimeline(content, assets, media.voice, script, media.voiceDuration);
    return { epoch: head.epoch, scenes: projectTimeline(content, assets), issues };
  }

  private storyboardImport(project: string, revision: number | undefined, media: MediaState):
    { blocker: string } | { revision: number; voice: string; duration: number } {
    if (revision === undefined) {
      const script = new ResearchData(this.studio.db).latest(project);
      return { blocker: canPreviewScript(script)
        ? 'Enable Draft Preview Mode for the current revision in Content Import.'
        : 'Timeline import requires a current approved script or a complete Somali imported script eligible for Draft Preview.' };
    }
    if (!media.voice) return { blocker: 'Accept a take for the current script in Voice Studio.' };
    if (media.voiceDuration === null || !Number.isFinite(media.voiceDuration) || media.voiceDuration <= 0) {
      return { blocker: 'The accepted take has no valid measured duration. Choose another saved take in Voice Studio.' };
    }
    try { this.voice.workingFile(project, media.voice); }
    catch { return { blocker: 'The accepted take’s WAV file is unavailable. Restore it or choose another saved take in Voice Studio.' }; }
    if (!media.scenes.length) return { blocker: 'Plan scenes in Storyboard for the currently accepted take.' };
    return { revision, voice: media.voice, duration: media.voiceDuration };
  }

  state(project: string): TimelineState {
    const media = this.media.state(project);
    const scriptVersion = workingVersion(this.studio, project);
    const script = scriptVersion?.revision;
    const head = this.head(project);
    const saved = head ? this.snapshot(project, head.version) : null;
    const content = saved?.content ?? null;
    const assets = this.previewAssets(project, media, content);
    const issues = content ? reviewTimeline(content, assets, media.voice, script, media.voiceDuration) : [];
    const previewScenes = content ? projectTimeline(content, assets) : sequenceStoryboard(media).scenes;
    let narrationUrl: string | null = null;
    if (content && !issues.some(({ code }) => code === 'source')) {
      try {
        this.voice.workingFile(project, content.source.voice);
        narrationUrl = `y4-media://design/voice/${project}/${content.source.voice}`;
      } catch { issues.push({ code: 'narration', message: 'The approved narration audio is unavailable.' }); }
    }
    const eligibility = this.storyboardImport(project, script, media);
    const importBlocker = 'blocker' in eligibility ? eligibility.blocker : null;
    return {
      publicationHeadline: publicationHeadline(scriptVersion, !!draftPreviewVersion(this.studio, project)),
      version: head?.version ?? null, epoch: head?.epoch ?? 0, content, issues, previewScenes,
      preview: previewTiming(media.voiceDuration, previewScenes),
      canUndo: saved?.parent != null, canRedo: !!head && (JSON.parse(head.redo) as number[]).length > 0,
      canImport: importBlocker === null, importBlocker,
      canReconcile: !!content && content.source.script === script && this.reconcile(content, media) !== null,
      storyboardChanged: !!content && storyboardDigest(media) !== content.source.storyboard,
      narrationUrl,
      hasLogo: typeof this.studio.db.prepare('SELECT logo FROM project_designs WHERE project=?').get(project)?.logo === 'string',
      history: this.studio.db.prepare(`SELECT version,parent,operation FROM timeline_versions WHERE project=?
        ORDER BY version DESC LIMIT 12`).all(project) as unknown as TimelineState['history'],
      assets: [...assets.values()].map((asset) => ({
        id: asset.id, title: asset.title, frames: sourceFrames(asset.duration), generated: provenance(asset) === 'AI illustration',
        scenes: asset.flow && content ? content.scenes.filter((scene) => sceneKey(scene) === asset.flow?.sceneKey).map(({ index }) => index) : null,
      })),
    };
  }

  change(project: string, expected: number, edit: TimelineEdit | 'import' | 'reconcile' | 'undo' | 'redo') {
    this.studio.open(project);
    const db = this.studio.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const head = this.head(project);
      if ((head?.epoch ?? 0) !== expected) throw new Error('The timeline changed. Reload it before editing.');
      const parent = head?.version ?? null;
      const saved = head ? this.snapshot(project, head.version) : null;
      const epoch = expected + 1;
      let version = epoch;
      let redo: number[] = [];
      if (edit === 'undo' || edit === 'redo') {
        if (!head || !saved) throw new Error('Import a Storyboard first.');
        redo = JSON.parse(head.redo) as number[];
        const target = edit === 'undo' ? saved.parent : redo.at(-1);
        if (target == null) throw new Error(edit === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.');
        if (edit === 'undo') redo.push(head.version);
        else redo.pop();
        version = target;
      } else {
        const content = edit === 'reconcile' ? saved && this.reconcile(saved.content, this.media.state(project)) :
          edit === 'import' ? this.import(project, saved?.content) : this.edit(project, saved ? structuredClone(saved.content) : undefined, edit);
        if (!content) throw new Error('No untouched footage slots can be reconciled.');
        if (saved && JSON.stringify(saved.content) === JSON.stringify(content)) {
          const state = this.state(project);
          db.exec('COMMIT');
          return state;
        }
        db.prepare('INSERT INTO timeline_versions VALUES (?,?,?,?,?,?)')
          .run(project, version, parent, Date.now(), edit === 'import' ? 'Storyboard import' : edit === 'reconcile' ? 'Fill available footage slots' : edit.kind, JSON.stringify(content));
      }
      db.prepare(`INSERT INTO timeline_heads VALUES (?,?,?,?) ON CONFLICT(project)
        DO UPDATE SET version=excluded.version,epoch=excluded.epoch,redo=excluded.redo`)
        .run(project, version, epoch, JSON.stringify(redo));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return this.state(project);
  }

  private import(project: string, previous?: TimelineContent): TimelineContent {
    const script = workingVersion(this.studio, project);
    const media = this.media.state(project);
    const eligibility = this.storyboardImport(project, script?.revision, media);
    if ('blocker' in eligibility) throw new Error(eligibility.blocker);
    const { scenes } = sequenceStoryboard(media);
    const overrides = new Map(previous?.source.script === eligibility.revision
      ? previous.scenes.map((scene) => [sceneKey(scene), {
        ...(scene.template ? { template: scene.template } : {}),
        ...(scene.typography ? { typography: scene.typography } : {}),
      }]) : []);
    return {
      source: { script: eligibility.revision, voice: eligibility.voice, storyboard: storyboardDigest(media) },
      narrationFrames: toFrame(eligibility.duration),
      scenes: scenes.map((scene, index) => ({
        index: scene.index, from: scene.from, frames: scene.frames, narration: media.scenes[index].narration, motion: true,
        ...overrides.get(sceneKey(media.scenes[index])),
        ...(!scene.clips.length && !scene.branding && media.scenes[index].mode !== 'manual' ? { fillFromStoryboard: true } : {}),
        clips: scene.clips.map(({ id, from, frames, trim, framing, edit }, slot) => ({
          id: `${scene.index}:${slot}`, asset: id, from, frames, trim, framing, ...(edit ? { edit } : {}),
        })),
      })),
    };
  }

  private reconcile(content: TimelineContent, media: MediaState): TimelineContent | null {
    if (content.source.voice !== media.voice || content.source.storyboard === storyboardDigest(media)) return null;
    const current = sequenceStoryboard(media).scenes;
    if (current.length !== content.scenes.length || current.some((scene, index) =>
      scene.index !== content.scenes[index].index || scene.from !== content.scenes[index].from ||
      scene.frames !== content.scenes[index].frames || media.scenes[index].narration !== content.scenes[index].narration)) return null;
    let changed = false;
    const scenes = content.scenes.map((scene, index) => {
      if (!scene.fillFromStoryboard || scene.clips.length || !current[index].clips.length) return scene;
      changed = true;
      return { ...scene, fillFromStoryboard: false, clips: current[index].clips.map(({ id, from, frames, trim, framing, edit }, slot) =>
        ({ id: `${scene.index}:${slot}`, asset: id, from, frames, trim, framing, ...(edit ? { edit } : {}) })) };
    });
    return changed ? { ...content, source: { ...content.source, storyboard: storyboardDigest(media) }, scenes } : null;
  }

  private applySceneRecommendations(project: string, content: TimelineContent, media: MediaState,
    scenes: TimelineScene[], format: Format) {
    const brief = this.studio.open(project);
    const preferences = galleryPreferences(this.studio.db);
    const sceneClips = new Map(projectTimeline(content, this.assets(media)).map(({ index, clips }) => [index, clips]));
    const usage: TemplateId[] = [];
    for (const scene of scenes) {
      const ids = new Set(scene.clips.map(({ asset }) => asset));
      const suggestion = recommend(brief, scene.narration, media.assets.filter(({ id }) => ids.has(id)));
      const current = rankTemplates({
        ...preferences, recent: [...new Set([...usage, ...preferences.recent])], primary: suggestion.template,
        reason: suggestion.reason, topic: scene.narration, clips: sceneClips.get(scene.index) ?? [],
        format, compact: availableParallelism() <= 4,
      })[0].id;
      scene.template = scene.from > outroStart && usage.length ? usage[0] : current;
      usage.unshift(scene.template);
    }
  }

  private edit(project: string, content: TimelineContent | undefined, edit: TimelineEdit): TimelineContent {
    if (!content) throw new Error('Import a Storyboard first.');
    const media = this.media.state(project);
    if (content.source.voice !== media.voice || content.source.script !== workingVersion(this.studio, project)?.revision) {
      throw new Error('The approved script or narration changed. Reimport the current Storyboard.');
    }
    if (edit.kind === 'director-look') {
      for (const look of edit.looks) {
        const scene = content.scenes.find(({ index }) => index === look.scene);
        if (!scene || scene.from >= outroStart || isBrandingScene(content, scene.index)) throw new Error('Refresh the proposed scene looks.');
        if (look.template && !scene.template) scene.template = look.template;
        if (look.typography && !scene.typography) scene.typography = look.typography;
      }
      return content;
    }
    if (edit.kind === 'design-all') {
      if (edit.mode === 'reset') {
        for (const scene of content.scenes) delete scene.template;
      } else {
        this.applySceneRecommendations(project, content, media,
          content.scenes.filter(({ index }) => !isBrandingScene(content, index)), edit.format);
      }
      return content;
    }
    const scene = content.scenes.find(({ index }) => index === edit.scene);
    if (!scene) throw new Error('Choose a saved timeline scene.');
    if (edit.kind === 'typography') {
      if (isBrandingScene(content, scene.index)) throw new Error('The branded outro uses its original typography.');
      if (edit.typography) scene.typography = edit.typography;
      else delete scene.typography;
    } else if (edit.kind === 'design') {
      if (isBrandingScene(content, scene.index)) throw new Error('The branded outro follows the preceding scene design.');
      if (edit.template === null) delete scene.template;
      else if (edit.template === 'automatic') {
        this.applySceneRecommendations(project, content, media, [scene], edit.format ?? 'landscape');
      } else {
        if (!catalog.some(({ id }) => id === edit.template)) throw new Error('Choose a known template.');
        scene.template = edit.template;
      }
    } else if (edit.kind === 'scene') {
      const delta = edit.frames - scene.frames;
      const last = content.scenes.at(-1)!;
      if (last.from + last.frames + delta > totalFrames) throw new Error('Scene timing must fit inside 1,800 frames.');
      scene.frames = edit.frames;
      scene.motion = edit.motion;
      for (const following of content.scenes.slice(content.scenes.indexOf(scene) + 1)) {
        following.from += delta;
        for (const clip of following.clips) clip.from += delta;
      }
    } else if (edit.kind !== 'remove' && isBrandingScene(content, scene.index)) {
      throw new Error('The branded Follow Me outro needs no external footage.');
    } else if (edit.kind === 'add') {
      delete scene.fillFromStoryboard;
      const asset = this.assets(media).get(edit.asset);
      if (!asset || (asset.flow && asset.flow.sceneKey !== sceneKey(scene))) throw new Error('Choose approved footage for this scene.');
      this.media.approvedSource(project, asset.id);
      if (scene.clips.length >= maxSceneClips) throw new Error('A scene can hold up to 12 clips.');
      const ratio = asset.width / asset.height;
      const fit = (target: number) => Math.min(ratio / target, target / ratio) >= 0.75 ? 'cover' : 'contain';
      scene.clips.push({ id: randomUUID(), asset: asset.id, from: edit.from, frames: edit.frames, trim: edit.trim,
        framing: { portrait: fit(9 / 16), landscape: fit(16 / 9) } });
    } else {
      const index = scene.clips.findIndex(({ id }) => id === edit.clip);
      if (index === -1) throw new Error('Choose a saved timeline clip.');
      delete scene.fillFromStoryboard;
      if (edit.kind === 'remove') scene.clips.splice(index, 1);
      else Object.assign(scene.clips[index], { from: edit.from, frames: edit.frames, trim: edit.trim });
    }
    return content;
  }
}
