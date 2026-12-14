import { demoFocus, demoScore, type DemoFocus } from './demonstration.ts';
import { enforceProvider, providerRecord } from '../operations/providers.ts';
import { flowModels, flowUrl } from '../../flow-contracts.ts';
import { imageFormats, prepareImage } from './image.ts';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createReadStream, lstatSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import type { StudioDatabase } from '../database.ts';
import { publicUrl } from '../research/public-web.ts';
import { ResearchData } from '../research/data.ts';
import { projectId } from '../validation.ts';
import { approvedVersion, workingVersion } from '../content/preview.ts';
import { isFollowMe, maxBatchReview, maxSceneClips, stockProviders, type StockProvider, type MediaDiscovery, type MediaSearchAttempt } from '../../media-contracts.ts';
import type { FlowOrigin, FootageBatch, FootageGrant, FootageProvider, MediaAsset, MediaCandidate, MediaProgress, MediaState, OfficialFootageSource, Orientation, SceneAssignment, SceneClip, SceneTiming } from '../../media-contracts.ts';
import { eligibleClip, fitClips, planScenes, sceneKey, clipRelevance, suggestClips } from './plan.ts';
import { prepareVideo } from './video.ts';
import { hostname, MediaHttpError, mediaRobots, publicResponse, type StockQuota } from './network.ts';
import { commonsTerms, findCommons } from './discovery.ts';
import { ProviderCooldown, requestWithCooldown, type Cooldown } from './throttle.ts';
import { findStock, mediaProvider, type StockSearch } from './stock.ts';
import { footageTopic, footageQueries, sceneFootageQueries, searchAlternatives, type FootageQuery } from './search-terms.ts';
import { compareFootage, rankFootage, type ProviderResults } from './search-results.ts';
import { directVideoExtensions, officialFootageSources, promotionalLink, stageSearchCandidates } from './automation.ts';
import type { MediaProviderCredentials } from './provider-credentials.ts';

const commons = 'Wikimedia Commons';
const cacheLifetime = 86_400_000;
type DiscoveryContext = { rejectedSources?: ReadonlySet<string>; narration: string; queries: FootageQuery[]; duration: number; cacheKey: string; sceneTarget?: string };
type Progress = (message: string, received?: number, total?: number | null) => void;
const stockLicense = (provider?: FootageProvider) => provider === 'Pexels' || provider === 'Pixabay';
function connectionError(error: unknown): boolean {
  return error instanceof Error && (/^(?:TimeoutError|AbortError)$/.test(error.name) ||
    ('code' in error && /^(?:ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/.test(String(error.code))));
}
function mayFallback(error: unknown): boolean {
  return error instanceof ProviderCooldown || connectionError(error) ||
    (error instanceof MediaHttpError && ([403, 404, 410].includes(error.status) || error.status >= 500));
}
const describe = (error: unknown) => connectionError(error) ? 'The connection failed or timed out.' :
  error instanceof Error ? error.message : 'The operation failed.';

function manualAssets(plan: SavedScene[]) {
  return new Set(plan.flatMap((scene) => scene.mode === 'manual' ? (scene.clips ?? []).map(({ assetId }) => assetId) : []));
}

type SavedScene = SceneTiming & { clips?: SceneClip[]; mode?: 'automatic' | 'manual' };
type MediaOrigin = Pick<MediaAsset, 'title' | 'source' | 'kind' | 'rights' | 'license' | 'provider' | 'footageKind' | 'description' | 'downloadSource' | 'recordedPage' | 'flow'>;
type Recorder = (url: string, orientation: Orientation, folder: string, demo: string, navigate?: boolean, progress?: (message: string) => void, options?: { seconds: number; zoom?: number; signal: AbortSignal; focus?: DemoFocus }) => Promise<{ path: string; title: string; recordedPage?: string; heading?: string }>;
const maxFile = 200 * 1024 * 1024;
const maxDownload = 50 * 1024 * 1024;
const accepted = /^video\/(?:mp4|quicktime|webm|x-matroska)$/;
const supportedExtensions = directVideoExtensions;

export class MediaService {
  private busy = false;
  private batch: { project: string; progress: MediaProgress } | null = null;
  private readonly activeProviders = new Set<string>();
  private transfer: { project: string; progress: MediaProgress } | null = null;
  private readonly cache: ResearchData;
  private readonly searches = new Map<string, Promise<MediaDiscovery>>();
  constructor(private readonly db: StudioDatabase, private readonly root: string, private readonly recorder: Recorder,
    private readonly processor = prepareVideo,
    private readonly network: {
      search: (query: string, exact?: boolean) => Promise<ProviderResults | MediaCandidate[]>; robots: typeof mediaRobots; response: typeof publicResponse;
      stock?: StockSearch; enabled?: (provider: StockProvider) => boolean;
    } = { search: findCommons, robots: mediaRobots, response: publicResponse },
    private readonly keys?: MediaProviderCredentials) {
    this.cache = new ResearchData(db.db);
  }

  private approved(project: string) {
    const script = workingVersion(this.db, project);
    if (!script) return null;
    const voice = this.db.db.prepare(`SELECT v.id,a.duration FROM voice_versions v JOIN voice_assets a ON a.asset=v.asset
      WHERE v.project=? AND v.scriptRevision=? AND v.status='approved' LIMIT 1`).get(project, script.revision);
    if (typeof voice?.id !== 'string' || typeof voice.duration !== 'number') return null;
    return { script, voice: voice.id, duration: voice.duration };
  }
  private savedPlan(project: string, voice: string | undefined): SavedScene[] | null {
    if (!voice) return null;
    const plan = this.db.db.prepare('SELECT payload FROM media_plans WHERE project=? AND voice=?').get(project, voice) ??
      this.db.db.prepare('SELECT payload FROM media_plan_history WHERE project=? AND voice=?').get(project, voice);
    if (typeof plan?.payload === 'string') return JSON.parse(plan.payload) as SavedScene[];
    const adjustment = this.db.db.prepare(`SELECT j.original,j.originalDuration,a.duration FROM voice_adjustments j
      JOIN voice_versions v ON v.id=j.take JOIN voice_assets a ON a.asset=v.asset
      WHERE v.project=? AND j.take=?`).get(project, voice);
    if (!adjustment) return null;
    const original = this.savedPlan(project, String(adjustment.original));
    const ratio = Number(adjustment.duration) / Number(adjustment.originalDuration);
    if (!original) return null;
    const durations = new Map(this.db.db.prepare("SELECT id,json_extract(payload,'$.duration') AS duration FROM media_items WHERE project=?")
      .all(project).map(({ id, duration }) => [String(id), Number(duration)]));
    return original.map((scene, index) => ({
      ...scene, start: scene.start * ratio, end: index === original.length - 1 ? Number(adjustment.duration) : scene.end * ratio,
      clips: scene.clips?.flatMap((clip) => {
        const duration = Math.min(clip.duration * ratio, (durations.get(clip.assetId) ?? 0) - clip.sourceIn);
        // The original frame count belongs to the previous narration speed.
        const retimed = { ...clip, duration };
        delete retimed.cutFrames;
        return duration > 0 ? [retimed] : [];
      }),
    }));
  }

  private atomic<T>(write: () => T): T {
    this.db.db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      this.db.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.db.exec('ROLLBACK');
      throw error;
    }
  }

  private savePlan(project: string, voice: string, scenes: SavedScene[]) {
    this.db.db.prepare(`INSERT INTO media_plan_history SELECT project,voice,payload FROM media_plans WHERE project=? AND voice<>?
      ON CONFLICT(project,voice) DO UPDATE SET payload=excluded.payload`).run(project, voice);
    this.db.db.prepare(`INSERT INTO media_plans VALUES (?,?,?) ON CONFLICT(project)
      DO UPDATE SET voice=excluded.voice,payload=excluded.payload`).run(project, voice, JSON.stringify(scenes));
  }

  private available(asset: MediaAsset): boolean {
    return eligibleClip(asset) && this.playable(asset);
  }

  private playable(asset: MediaAsset) {
    try {
      this.previewFile(asset.id, !!asset.flow && asset.flow.purpose !== 'video');
      return true;
    } catch { return false; }
  }

  private topicFor(project: string, reports = this.cache.reports(project)) {
    const title = this.db.open(project).title;
    const script = approvedVersion(this.db, project);
    return (narration: string) => footageTopic(narration, title, script, reports);
  }

  state(project: string): MediaState {
    const reports = this.cache.reports(project);
    const topic = this.topicFor(project, reports);
    const available = new Set<string>();
    const revision = workingVersion(this.db, project)?.revision;
    const assets = this.db.db.prepare('SELECT payload FROM media_items WHERE project=? ORDER BY rowid DESC')
      .all(project).map(({ payload }) => {
        const asset = JSON.parse(String(payload)) as MediaAsset;
        if ((!asset.flow || asset.flow.revision === revision) && this.available(asset)) available.add(asset.id);
        return asset;
      });
    const approved = this.approved(project);
    const eligible = assets.filter(({ id }) => available.has(id));
    const byId = new Map(eligible.map((asset) => [asset.id, asset]));
    const plan = this.savedPlan(project, approved?.voice) ?? [];
    const used = manualAssets(plan);
    const reviewUsed = new Set(used);
    const scenes = plan.map(({ index, start, end, narration, clips, mode }, position, plan) => {
      const branding = position === plan.length - 1 && isFollowMe(narration);
      const timing = { index, start, end, narration, ...(branding ? { branding: true } : {}) };
      const current = branding ? [] : (clips ?? []).filter(({ assetId }) => {
        const asset = byId.get(assetId);
        return asset && (mode === 'manual' || clipRelevance(timing, asset, topic(narration)));
      });
      const proposal = mode === 'manual' ? [] : suggestClips(timing, eligible, used, topic(narration));
      if (mode !== 'manual') for (const clip of proposal) used.add(clip.assetId);
      const suggestions = JSON.stringify(current) === JSON.stringify(proposal) ? [] : proposal;
      return { ...timing, clips: current, suggestions, mode: mode ?? 'automatic' as const,
        covered: branding ? end - start : current.reduce((sum, clip) => sum + clip.duration, 0) };
    });
    const pending = assets.filter((asset) => asset.status === 'pending' && asset.batchTargets?.length && this.playable(asset));
    const review = new Map<string, number[]>();
    const pendingIds = new Set(pending.map(({ id }) => id));
    const scenesPending = scenes.filter(({ mode, branding }) => mode !== 'manual' && !branding).map((scene) => {
      const key = sceneKey(scene);
      const clips = suggestClips(scene, [...eligible, ...pending.filter(({ batchTargets }) =>
        batchTargets?.includes(key)).map((asset) => ({ ...asset, status: 'approved' as const }))], reviewUsed, topic(scene.narration));
      for (const clip of clips) reviewUsed.add(clip.assetId);
      for (const { assetId } of clips.filter(({ assetId }) => pendingIds.has(assetId))) {
        review.set(assetId, [...(review.get(assetId) ?? []), scene.index]);
      }
      return { index: scene.index, covered: clips.reduce((sum, clip) => sum + clip.duration, 0) };
    });
    return { assets, scenes, assignable: [...available], voiceDuration: approved?.duration ?? null, ready: !!approved,
      voice: approved?.voice ?? null, scenesPending, reviewClips: [...review].map(([id, indices]) => ({ id, scenes: indices })),
      officialSources: approved ? officialFootageSources(scenes.length ? scenes : planScenes(approved.script, approved.duration),
        reports, topic, approvedVersion(this.db, project)) : [] };
  }

  plan(project: string): MediaState {
    this.db.open(project);
    const approved = this.approved(project);
    if (!approved) throw new Error('Approve the current script and its voiceover before planning scenes.');
    const { assets, assignable, scenes } = this.state(project);
    const current = new Map(scenes.map((scene) => [sceneKey(scene), scene]));
    const eligible = assets.filter(({ id }) => assignable.includes(id));
    const used = manualAssets(scenes);
    const topic = this.topicFor(project);
    this.savePlan(project, approved.voice, planScenes(approved.script, approved.duration).map((timing) => {
      const prior = current.get(sceneKey(timing));
      const clips = prior?.mode === 'manual' ? prior.clips : suggestClips(timing, eligible, used, topic(timing.narration));
      for (const clip of clips) used.add(clip.assetId);
      return { ...timing, clips, mode: prior?.mode ?? 'automatic' };
    }));
    return this.state(project);
  }

  assign({ project, voice, scene, assets }: SceneAssignment): MediaState {
    const approved = this.approved(project);
    const plan = approved?.voice === voice ? this.savedPlan(project, voice) : null;
    const target = plan?.find(({ index }) => index === scene);
    if (target && target === plan?.at(-1) && isFollowMe(target.narration)) throw new Error('The branded Follow Me outro uses the Y4 logo.');
    if (!plan || !target) throw new Error('The scene plan changed. Reopen the Storyboard and try again.');
    if (assets && (assets.length > maxSceneClips || new Set(assets).size !== assets.length)) {
      throw new Error('Choose up to 12 distinct clips per scene.');
    }
    if (assets) {
      const selected = assets.map((id) => this.asset(id));
      if (selected.some((asset) => asset.project !== project || !this.available(asset) ||
        (asset.flow && (asset.flow.revision !== approved?.script.revision || asset.flow.sceneKey !== sceneKey(target))))) {
        throw new Error('Choose available, approved moving footage from this project.');
      }
      target.clips = fitClips(target, selected);
      target.mode = 'manual';
    } else {
      const { assets, assignable } = this.state(project);
      const used = new Set(plan.flatMap((other) => other === target ? [] : (other.clips ?? []).map(({ assetId }) => assetId)));
      target.clips = suggestClips(target, assets.filter(({ id }) => assignable.includes(id)), used, this.topicFor(project)(target.narration));
      target.mode = 'automatic';
    }
    this.savePlan(project, voice, plan);
    return this.state(project);
  }
  private checkBatchVoice(project: string, voice: string) {
    const approved = this.approved(project);
    if (approved?.voice !== voice) throw new Error('The approved narration changed. Run footage discovery again.');
    return approved;
  }

  private assertAcquisitionIdle() {
    if (this.busy || this.transfer || this.batch) throw new Error('Wait for the current footage operation to finish.');
  }

  async findAll(project: string, voice: string, grants: FootageGrant[]): Promise<FootageBatch> {
    this.assertAcquisitionIdle();
    const approved = this.checkBatchVoice(project, voice);
    const offered = this.state(project).officialSources;
    const authorized = grants.map((grant) => {
      const source = offered.find(({ id }) => id === grant.sourceId);
      if (!source || !grant.permission.trim()) throw new Error('Confirm reuse permission for each selected official source.');
      return { grant, source };
    });
    authorized.sort((a, b) => offered.indexOf(a.source) - offered.indexOf(b.source));
    if (new Set(grants.map(({ sourceId }) => sourceId)).size !== grants.length) throw new Error('Select each source once.');
    if (!this.savedPlan(project, voice)) this.savePlan(project, voice, planScenes(approved.script, approved.duration));
    const topic = this.topicFor(project);
    const providers: FootageProvider[] = [commons, ...(['Pixabay', 'Pexels'] as const).filter((provider) => this.providerEnabled(provider))];
    const unavailable = new Map<FootageProvider, string>();
    const downloaded = new Map<string, MediaAsset | null>();
    const report: FootageBatch['scenes'] = [];
    let searches = 36;
    let acquisitions = 16;
    const update: Progress = (message, received = 0, total = null) => {
      this.batch = { project, progress: { message, received, total } };
    };
    update('Preparing English visual searches…');
    try {
      for (const scene of this.state(project).scenes) {
        this.checkBatchVoice(project, voice);
        const queries = scene.branding ? [] : sceneFootageQueries(scene.narration, topic(scene.narration));
        const notes: string[] = [];
        report.push({ index: scene.index, keywords: queries.map(({ text }) => text), notes });
        if (scene.branding) { notes.push('The animated Y4 outro needs no external footage.'); continue; }
        if (scene.mode === 'manual') {
          notes.push('Manual footage choices were kept.');
          continue;
        }
        const length = scene.end - scene.start;
        let sceneAttempts = 6;
        const canAcquire = () => acquisitions > 0 && sceneAttempts > 0;
        const reserveAcquisition = () => {
          acquisitions--;
          sceneAttempts--;
        };
        const coverage = () => this.state(project).scenesPending.find(({ index }) => index === scene.index)?.covered ?? 0;
        let covered = coverage();
        const full = () => length - covered <= 0.000001;
        const saveTarget = (asset: MediaAsset) => {
          this.checkBatchVoice(project, voice);
          if (asset.status === 'rejected') return;
          this.targetScene(asset, sceneKey(scene), true);
          covered = coverage();
        };
        for (const { grant, source } of authorized.filter(({ source }) => source.scenes.includes(scene.index))) {
          if (!canAcquire()) break;
          const focus = demoFocus(scene.narration, topic(scene.narration));
          const key = 'official:' + source.id + JSON.stringify(focus);
          if (!downloaded.has(key)) {
            reserveAcquisition();
            try {
              update(`Preparing authorized footage for scene ${scene.index + 1}…`);
              const asset = await this.acquireOfficial(project, source, grant, update, notes, focus);
              downloaded.set(key, asset);
            } catch (error) {
              downloaded.set(key, null);
              notes.push(`${source.title}: ${describe(error)}`);
            }
          }
          const asset = downloaded.get(key);
          if (asset) saveTarget(asset);
          if (full()) break;
        }

        const tried = new Set<string>();
        const descriptions = new Set<string>();
        const stage = async (candidate: MediaCandidate) => {
          const titleKey = candidate.title.normalize('NFKC').trim().toLowerCase();
          if (tried.has(candidate.id) || descriptions.has(titleKey) || full()) return;
          tried.add(candidate.id);
          descriptions.add(titleKey);
          if (!downloaded.has(candidate.id)) {
            if (!canAcquire()) return;
            reserveAcquisition();
            try {
              this.checkBatchVoice(project, voice);
              downloaded.set(candidate.id, await this.fetchClip(project, candidate, null, '', '',
                (message, received, total) => update(`Scene ${scene.index + 1} · ${message}`, received, total), undefined, true));
            } catch (error) {
              downloaded.set(candidate.id, null);
              notes.push(`${candidate.provider ?? commons}: ${describe(error)}`);
            }
          }
          const asset = downloaded.get(candidate.id);
          if (asset) saveTarget(asset);
        };

        await stageSearchCandidates({ narration: scene.narration, queries, providers,
          canStage: () => !full() && canAcquire(),
          search: async (query, provider) => {
            this.checkBatchVoice(project, voice);
            if (unavailable.has(provider) || searches <= 0) return [];
            update(`Scene ${scene.index + 1} · Searching ${provider} for “${query.text}”…`);
            searches--;
            try { return (await this.searchProvider(provider, query, length, scene.narration)).items; }
            catch (error) {
              unavailable.set(provider, describe(error));
              return [];
            }
          }, stage });
        if (!full()) {
          if (!queries.length) notes.push('No scene-specific English visual terms were identified.');
          if (queries.length && providers.length === 1) notes.push('Pixabay and Pexels are unavailable without configured free API keys.');
          if (!canAcquire() || searches <= 0) notes.push('This run reached its search or download limit.');
          for (const [provider, message] of unavailable) notes.push(`${provider}: ${message}`);
          notes.push(`${Math.max(0, length - covered).toFixed(2)} s still need relevant moving footage.`);
        }
      }
      this.checkBatchVoice(project, voice);
      return { state: this.applyAutomaticAssignments(project, voice), scenes: report };
    } finally { this.batch = null; }
  }

  private async acquireOfficial(project: string, source: OfficialFootageSource, grant: FootageGrant, update: Progress, notes: string[], focus?: DemoFocus) {
    const target = publicUrl(source.url);
    if (grant.allowPromo && (!focus || demoScore(source.title, focus))) {
      try {
        const direct = supportedExtensions.includes(extname(target.pathname).toLowerCase()) ? target : await (async () => {
          await this.network.robots(target);
          const response = await this.providerRequest(hostname(target), () =>
            this.network.response(target.href, 1024 * 1024, (next) => next.origin === target.origin,
              (type) => type === 'text/html'), undefined, false);
          return promotionalLink(publicUrl(response.url), response.bytes.toString('utf8'));
        })();
        if (direct) return await this.fetchClip(project, undefined, direct.href, source.title, grant.permission, update,
          { source: source.url, title: source.title, kind: 'download', rights: 'user-authorized', downloadSource: direct.href,
            license: grant.permission, footageKind: 'authorized-promo' }, true);
      } catch (error) {
        if (error instanceof ProviderCooldown) throw error;
        notes.push(`Promotional video from ${source.title}: ${describe(error)}`);
      }
    }
    if (supportedExtensions.includes(extname(target.pathname).toLowerCase())) {
      throw new Error(grant.allowPromo ? 'No matching feature was found in the promotional video metadata.' :
        'Authorize promotional downloads for this video source.');
    }
    const existing = this.state(project).assets.find((asset) => asset.source === source.url &&
      asset.footageKind === 'official-recording' && (!focus || demoScore(asset.description ?? '', focus)) && asset.license === grant.permission && this.playable(asset));
    if (existing) return existing;
    update(`Recording ${source.title} in sandboxed Chrome…`);
    return this.acquire(project, { title: source.title, source: source.url, kind: 'recording', rights: 'user-authorized',
      license: grant.permission, footageKind: 'official-recording' },
    async (folder, meta) => {
      const result = await this.recorder(source.url, 'landscape', folder, '', true, update,
        focus ? { seconds: 8, zoom: 120, signal: new AbortController().signal, focus } : undefined);
      meta.recordedPage = result.recordedPage ?? source.url;
      meta.description = [result.title.slice(0, 200), result.heading].filter(Boolean).join(' ').slice(0, 500);
      if (focus && !demoScore(meta.description, focus)) throw new Error('Recorded page did not demonstrate the narrated feature.');
      return result.path;
    }, true);
  }

  private applyAutomaticAssignments(project: string, voice: string): MediaState {
    const plan = this.savedPlan(project, voice);
    if (!plan) throw new Error('Plan scenes for this narration first.');
    const { assets, assignable } = this.state(project);
    const eligible = assets.filter(({ id }) => assignable.includes(id));
    const used = manualAssets(plan);
    const topic = this.topicFor(project);
    this.savePlan(project, voice, plan.map((scene) => {
      if (scene.mode === 'manual') return scene;
      const clips = suggestClips(scene, eligible, used, topic(scene.narration));
      for (const clip of clips) used.add(clip.assetId);
      return { ...scene, clips, mode: 'automatic' };
    }));
    return this.state(project);
  }

  reviewBatch(project: string, voice: string, ids: string[], approve: boolean): MediaState {
    this.assertAcquisitionIdle();
    this.checkBatchVoice(project, voice);
    if (!ids.length || ids.length > maxBatchReview || ids.length !== new Set(ids).size) throw new Error('Select distinct clips to review.');
    const state = this.state(project);
    const requested = new Set(state.reviewClips.map(({ id }) => id));
    const assets = ids.map((id) => this.asset(id));
    if (assets.some((asset) => asset.project !== project || !requested.has(asset.id) ||
        asset.status !== 'pending' || asset.rights === 'unverified' || !this.playable(asset))) {
      throw new Error('Review only available recommendations with documented reuse rights.');
    }
    return this.atomic(() => {
      const statement = this.db.db.prepare('UPDATE media_items SET payload=? WHERE id=?');
      for (const asset of assets) statement.run(JSON.stringify({ ...asset, status: approve ? 'approved' : 'rejected' }), asset.id);
      return approve ? this.applyAutomaticAssignments(project, voice) : this.state(project);
    });
  }

  private discoveryKeys(project: string) {
    const { title, category } = this.db.open(project);
    const { scenes, assets } = this.state(project);
    const rejectedSources = new Set(assets.flatMap((asset) => asset.status === 'rejected' && asset.source ? [asset.source] : []));
    const report = this.cache.reports(project).find(({ query }) => query && query !== 'Public links');
    const topic = commonsTerms(title).length ? title : report?.query ?? title;
    const key = (narration = '') => 'commons-video:v4:' +
      createHash('sha256').update(JSON.stringify([project, topic, narration])).digest('hex');
    return { topic, scenes, key, category, rejectedSources };
  }
  private context(project: string, scene?: number, keywords = ''): DiscoveryContext {
    const { topic, scenes, key, category, rejectedSources } = this.discoveryKeys(project);
    const selected = scene === undefined ? undefined : scenes.find(({ index }) => index === scene);
    if (scene !== undefined && !selected) throw new Error('Plan scenes before requesting footage for this scene.');
    if (selected?.branding) throw new Error('The branded Follow Me outro needs no external footage.');
    const narration = selected?.narration ?? '';
    const subject = selected ? this.topicFor(project)(narration) : topic;
    return { rejectedSources, narration, queries: selected && !keywords.trim() ? sceneFootageQueries(narration, subject) : footageQueries(topic, narration, keywords, category), duration: selected ? selected.end - selected.start : 0,
      cacheKey: keywords ? key(narration + '\0' + keywords) : key(narration + '\0auto\0' + subject), sceneTarget: selected ? sceneKey(selected) : undefined };
  }
  assertProviderIdle(provider: string) {
    if (this.activeProviders.has(provider)) throw new Error(`${provider} already has a request in progress.`);
  }
  private async providerRequest<T>(provider: string, request: () => Promise<T>, waiting?: (until: number) => void, retry = true) {
    this.assertProviderIdle(provider);
    const key = 'media-throttle:' + (provider === commons ? 'wikimedia' : provider);
    this.activeProviders.add(provider);
    try {
      return await requestWithCooldown(request, {
        read: () => {
          const value = this.cache.cached<Cooldown | number>(key)?.value;
          return typeof value === 'number' ? { until: value, failures: 0 } : value ?? { until: 0, failures: 0 };
        },
        save: (state) => this.cache.cache(key, state, Date.now()),
        waiting, retry,
      });
    } finally { this.activeProviders.delete(provider); }
  }
  private cachedCandidates(key: string) {
    const hit = this.cache.cached<{ items: MediaCandidate[] }>(key);
    return hit && Date.now() - hit.created < cacheLifetime ? hit.value.items : undefined;
  }
  private requestStock(provider: StockProvider, query: string, verify = false, retry = !verify) {
    return this.providerRequest(provider, async () => {
      const quotaKey = 'media-quota:' + provider;
      const previous = this.cache.cached<StockQuota>(quotaKey)?.value;
      if (previous?.exhausted && previous.resetAt > Date.now()) throw new ProviderCooldown(previous.resetAt);
      if (verify) {
        const key = 'media-test:' + provider;
        const last = this.cache.cached<boolean>(key);
        const now = Date.now();
        if (last && now - last.created < 10_000) throw new Error('Wait 10 seconds between connection tests.');
        this.cache.cache(key, true, now);
      }
      enforceProvider(this.db, provider, Date.now(), true);
      const result = this.network.stock
        ? await this.network.stock(provider, query, previous?.resetAt, verify)
        : await findStock(provider, query, this.keys?.read(provider) ?? '', previous?.resetAt, verify);
      if (result.quota) this.cache.cache(quotaKey, result.quota, Date.now());
      return result;
    }, undefined, retry);
  }
  async testProvider(provider: StockProvider) {
    if (!this.providerEnabled(provider)) throw new Error(`Configure an available ${provider} API key in Settings.`);
    const version = this.keys?.testVersion(provider) ?? 'fixture';
    const key = 'media-test-success:' + provider;
    const last = this.cache.cached<string>(key);
    if (last?.value === version && Date.now() - last.created < cacheLifetime) {
      return { checkedAt: last.created, cached: true };
    }
    try {
      await this.requestStock(provider, 'nature', true);
      const checkedAt = Date.now();
      this.cache.cache(key, version, checkedAt);
      return { checkedAt, cached: false };
    }
    catch (error) {
      if (error instanceof MediaHttpError && [400, 401, 403].includes(error.status)) {
        throw new Error(`${provider} rejected this request (HTTP ${error.status}). Check the key and its free API access.`);
      }
      throw error;
    }
  }
  private providerEnabled(provider: StockProvider) {
    return providerRecord(this.db, provider).settings.enabled && (this.network.enabled?.(provider) ?? this.keys?.enabled(provider) ?? false);
  }
  private enabledStock() {
    return stockProviders.filter((provider) => this.providerEnabled(provider));
  }
  private async searchProvider(provider: FootageProvider, query: FootageQuery, duration: number, narration = '') {
    const cacheKey = (provider === commons ? 'commons-search:' : 'stock-video:') + 'v2:' +
      createHash('sha256').update(JSON.stringify([provider, query.text.toLowerCase(), provider === commons && query.kind === 'exact'])).digest('hex');
    const hit = this.cache.cached<ProviderResults>(cacheKey);
    const cached = Boolean(hit && Date.now() - hit.created < cacheLifetime);
    let raw = cached ? hit?.value : undefined;
    if (!raw) {
      const response = provider === commons
        ? await this.providerRequest(commons, () => this.network.search(query.text, query.kind === 'exact'), undefined, false)
        : await this.requestStock(provider, query.text, false, false);
      raw = Array.isArray(response) ? { items: response, received: response.length, rejected: {} }
        : { items: response.items, received: response.received ?? response.items.length, rejected: response.rejected ?? {} };
      this.cache.cache(cacheKey, raw, Date.now());
    }
    const result = rankFootage(raw, query, duration, narration);
    return {
      items: result.items,
      attempt: { provider, query: query.text, tier: query.kind, status: cached ? 'cached' : 'searched',
        received: result.received, accepted: result.items.length, rejected: result.rejected, rejectedClips: result.rejectedClips } satisfies MediaSearchAttempt,
    };
  }
  private async searchFootage(context: DiscoveryContext, providers: readonly FootageProvider[],
    accept: (item: MediaCandidate) => boolean = () => true, progress?: Progress) {
    const diagnostics: MediaSearchAttempt[] = [];
    const unavailable = new Set<FootageProvider>();
    const items = new Map<string, MediaCandidate>();
    // Search exact terms across providers before sending broader searches.
    for (const query of context.queries) {
      let suitable = false;
      for (const provider of providers) {
        if (unavailable.has(provider)) continue;
        progress?.(`Searching ${provider} for “${query.text}”…`);
        try {
          const result = await this.searchProvider(provider, query, context.duration, context.narration);
          const ignored = result.items.filter(({ page }) => context.rejectedSources?.has(page));
          if (ignored.length) {
            result.attempt.rejected['Previously rejected in this project'] = ignored.length;
            result.attempt.accepted -= ignored.length;
          }
          diagnostics.push(result.attempt);
          for (const item of result.items.filter((item) => !context.rejectedSources?.has(item.page) && accept(item))) {
            const previous = items.get(item.id);
            if (!previous || compareFootage(item, previous) < 0) items.set(item.id, item);
            suitable ||= query.kind !== 'exact' || item.footageKind === 'product-demo';
          }
        } catch (error) {
          unavailable.add(provider);
          const auth = error instanceof MediaHttpError && [400, 401, 403].includes(error.status);
          diagnostics.push({ provider, query: query.text, tier: query.kind, status: 'unavailable',
            received: 0, accepted: 0, rejected: {}, message: describe(error) + (auth ? ' Check the configured API key and permissions.' : '') });
        }
      }
      if (suitable) break;
    }
    return { items: [...items.values()].sort(compareFootage).slice(0, 12), diagnostics };
  }
  private async discoverFootage(context: DiscoveryContext): Promise<MediaDiscovery> {
    const result = await this.searchFootage(context, [commons, ...this.enabledStock()]);
    if (result.items.length) {
      const combined = new Map([...(this.cachedCandidates(context.cacheKey) ?? []), ...result.items].map((item) => [item.id, item]));
      this.cache.cache(context.cacheKey, { items: [...combined.values()].slice(-24) }, Date.now());
    }
    const unavailable = result.diagnostics.filter(({ status }) => status === 'unavailable')
      .map(({ provider, message }) => `${provider}: ${message}`).join(' ');
    const note = result.items.length ? 'Review the source, visual content and reuse terms before approving.' :
      'No suitable footage found. Try manual English keywords or adjust the scene.';
    const tried = new Set(result.diagnostics.map(({ query }) => query.toLowerCase()));
    const alternatives = [...new Set([...context.queries.map(({ text }) => text),
      ...context.queries.flatMap(({ text }) => searchAlternatives(text))])].filter((text) => !tried.has(text.toLowerCase())).slice(0, 4);
    return { ...result, alternatives, note: [note, unavailable,
      !result.items.length && !this.enabledStock().length ? 'Configure a free Pexels or Pixabay API key in Settings to enable stock fallback.' : ''].filter(Boolean).join(' ') };
  }
  discover(project: string, scene?: number, keywords = '') {
    const context = this.context(project, scene, keywords);
    const pending = this.searches.get(context.cacheKey);
    if (pending) return pending;
    const lookup = this.discoverFootage(context).finally(() => this.searches.delete(context.cacheKey));
    this.searches.set(context.cacheKey, lookup);
    return lookup;
  }
  progress(project: string) {
    return this.batch?.project === project ? this.batch.progress : this.transfer?.project === project ? this.transfer.progress : null;
  }
  importVideo(project: string, selected: string, title: string, source: string | null, permission: string) {
    this.assertAcquisitionIdle();
    const extension = extname(selected).toLowerCase();
    if (!supportedExtensions.includes(extension)) throw new Error('Choose an MP4, MOV, MKV, or WebM video.');
    return this.acquire(project, { title, source, kind: 'local', rights: permission ? 'user-authorized' : 'unverified', license: permission },
      async (folder) => {
        const stat = await lstat(selected);
        if (!stat.isFile() || stat.size > maxFile) throw new Error('Choose a regular video file up to 200 MB.');
        const path = join(folder, 'source' + extension);
        await copyFile(selected, path);
        return path;
      });
  }
  importFlow(project: string, selected: string, flow: FlowOrigin, validate: () => unknown) {
    this.assertAcquisitionIdle();
    const image = flow.purpose !== 'video';
    const maxBytes = image ? 20 * 1024 * 1024 : maxFile;
    const extension = extname(selected).toLowerCase();
    if (image ? !imageFormats.has(extension) : !supportedExtensions.includes(extension)) {
      throw new Error('Choose a supported downloaded Flow file.');
    }
    const target = flow.scene === null ? 'Thumbnail' : `Scene ${flow.scene + 1}`;
    return this.acquire(project, {
      title: `AI illustration · ${target} · ${flowModels[flow.model].label}`, source: flowUrl, kind: 'generated',
      rights: 'user-authorized', license: 'User confirmed reuse permission for this Google Flow output.', flow,
    }, async (folder) => {
      const stat = await lstat(selected);
      if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw new Error('Choose a regular file within the import size limit.');
      const path = join(folder, 'source' + extension);
      await copyFile(selected, path);
      return path;
    }, false, validate);
  }

  async download(project: string, candidateId: string | null, url: string | null, title: string, permission: string, scene?: number, keywords = '') {
    this.assertAcquisitionIdle();
    let context: DiscoveryContext | undefined;
    let clip: MediaCandidate | undefined;
    if (candidateId) {
      context = this.context(project, scene, keywords);
      clip = this.cachedCandidates(context.cacheKey)?.find(({ id }) => id === candidateId);
      if (!clip || context.rejectedSources?.has(clip.page)) throw new Error('Run footage discovery again for this project or scene.');
    }
    const update: Progress = (message, received = 0, total = null) => {
      this.transfer = { project, progress: { message, received, total } };
    };
    update('Preparing video download…');
    try {
      return this.targetScene(await this.fetchClip(project, clip, url, title, permission, update), context?.sceneTarget);
    } catch (error) {
      const failure = `${clip?.provider ?? (clip ? commons : 'Video download')}: ${describe(error)}`;
      if (!context || !clip || !mayFallback(error)) throw new Error(failure);
      const notes = [failure];
      const original = clip.provider ?? commons;
      const providers = ([commons, ...this.enabledStock()] as const).filter((provider) => provider !== original);
      for (const provider of providers) {
        const result = await this.searchFootage(context, [provider], (item) => {
          const sameOrientation = !clip.width || !clip.height || (item.width && item.height &&
            Math.sign(clip.width - clip.height) === Math.sign(item.width - item.height));
          return Boolean(sameOrientation) && (clip.footageKind !== 'product-demo' || item.footageKind === 'product-demo');
        }, (message) => update(`${message} ${failure}`));
        const replacement = result.items[0];
        if (!replacement) {
          notes.push(`${provider}: ${result.diagnostics.find(({ message }) => message)?.message ?? 'no suitable alternative was found.'}`);
          continue;
        }
        try {
          return this.targetScene(await this.fetchClip(project, replacement, null, '', '', (message, received, total) =>
            update(`Trying an alternative after ${failure} ${message}`, received, total)), context.sceneTarget);
        } catch (fallbackError) { notes.push(`${provider}: ${describe(fallbackError)}`); }
      }
      if (!this.enabledStock().length) notes.push('Configure a free Pexels or Pixabay API key to enable fallback.');
      throw new Error(notes.join(' '));
    } finally { this.transfer = null; }
  }
  private targetScene(asset: MediaAsset, target: string | undefined, batch = false) {
    if (target) {
      const field = batch ? 'batchTargets' : 'sceneTargets';
      if (!asset[field]?.includes(target)) {
        asset[field] = [...(asset[field] ?? []), target].slice(-16);
        this.db.db.prepare('UPDATE media_items SET payload=? WHERE id=?').run(JSON.stringify(asset), asset.id);
      }
    }
    return asset;
  }
  private async fetchClip(project: string, clip: MediaCandidate | undefined, url: string | null, title: string,
    permission: string, update: Progress, override?: MediaOrigin, batch = false) {
    const target = publicUrl(clip?.download ?? url ?? '');
    if (!clip && (!permission || !supportedExtensions.includes(extname(target.pathname).toLowerCase()))) {
      throw new Error('Enter a direct public video URL and record permission to download and reuse it. Watch pages, manifests and protected streams are unsupported.');
    }
    if (/\.(?:m3u8|mpd)$/i.test(target.pathname)) throw new Error('Streaming manifests are unsupported.');
    const origin = target.origin;
    const provider = mediaProvider(target) ?? hostname(target);
    if (clip?.provider && provider !== clip.provider) throw new Error('The download is outside the provider’s permitted hosts.');
    const stock = stockLicense(clip?.provider);
    if (stock && (hostname(target) !== (clip?.provider === 'Pexels' ? 'videos.pexels.com' : 'cdn.pixabay.com') ||
        target.search || !/\.mp4$/i.test(target.pathname))) throw new Error('Invalid stock video rendition.');
    const meta = override ?? { provider: clip?.provider, footageKind: clip?.footageKind, description: clip?.description, title: clip?.title ?? title, source: clip?.page ?? target.href, kind: 'download' as const,
      rights: stockLicense(clip?.provider) ? 'provider-license' as const : clip ? 'open-license' as const : 'user-authorized' as const,
      license: clip ? `${clip.license} · ${clip.attribution}` : permission };
    const cacheKey = 'media-file:' + createHash('sha256').update(JSON.stringify([project, target.href,
      { title: meta.title, source: meta.source, kind: meta.kind, rights: meta.rights, license: meta.license }])).digest('hex');
    const cached = this.cache.cached<string>(cacheKey);
    if (cached) {
      try {
        const asset = this.asset(cached.value);
        this.preview(asset.id);
        if (asset.project === project && this.sameDownload(asset, meta) &&
            lstatSync(join(this.root, asset.id, 'source.video')).isFile()) return asset;
      } catch { /* A missing clip can be downloaded again. */ }
    }
    const asset = await this.acquire(project, meta, async (folder) => {
      const response = await this.providerRequest(provider, async () => {
        // API-issued stock MP4s are explicit download links, not website crawl targets.
        // Require the exact authorized CDN URL and honor its HTTP access and retry responses.
        if (!stock) {
          update(`Checking download permissions for ${provider}…`);
          await this.network.robots(target);
        }
        update(`Connecting to ${provider}…`);
        return this.network.response(target.href, maxDownload, (next) => stock ? next.href === target.href : next.origin === origin, (type) => accepted.test(type),
          (received, total) => update(`Downloading from ${provider}…`, received, total));
      }, (until) => update(`${provider} returned HTTP 429. Retrying after ${new Date(until).toISOString()} (UTC)…`));
      update(`Verifying video from ${provider} and creating its preview…`);
      const path = join(folder, 'source.video');
      await writeFile(path, response.bytes, { mode: 0o600, flag: 'wx' });
      return path;
    }, batch);
    this.cache.cache(cacheKey, asset.id, Date.now());
    return asset;
  }
  private recording?: { project: string; controller: AbortController };

  cancelRecording(project: string) {
    if (this.recording?.project === project) this.recording.controller.abort();
  }
  close() { this.recording?.controller.abort(); }

  async record(project: string, url: string, orientation: Orientation, permission: string, demo: string, seconds = 8, zoom = 120) {
    this.assertAcquisitionIdle();
    url = publicUrl(url).href;
    const controller = new AbortController();
    const signal = controller.signal;
    const update = (message: string) => { this.transfer = { project, progress: { message, received: 0, total: null } }; };
    this.recording = { project, controller };
    try {
      return await this.acquire(project, { title: '', source: url, kind: 'recording', rights: permission ? 'user-authorized' : 'unverified', license: permission },
        async (folder, meta) => {
          update('Preparing website recording…');
          const result = await this.recorder(url, orientation, folder, demo, false, update, { seconds, zoom, signal });
          signal.throwIfAborted();
          meta.title = result.title.slice(0, 200);
          meta.recordedPage = result.recordedPage ?? url;
          update('Preparing the Media Library preview…');
          return result.path;
        }, false, () => signal.throwIfAborted());
    } catch (error) {
      if (signal.aborted) throw new Error('Website recording cancelled. No new asset was saved.');
      throw error;
    } finally { this.recording = undefined; this.transfer = null; }
  }
  review(project: string, id: string, approve: boolean, permission: string): MediaAsset {
    if (this.batch) throw new Error('Wait for the footage search to finish.');
    const asset = this.asset(id);
    if (asset.project !== project) throw new Error('Media is outside the selected project.');
    if (permission && asset.rights === 'unverified') {
      asset.rights = 'user-authorized';
      asset.license = permission;
    }
    if (approve && asset.rights === 'unverified') throw new Error('Record reuse permission before approving this clip.');
    if (approve && asset.flow && asset.flow.revision !== approvedVersion(this.db, project)?.revision) {
      throw new Error('This output belongs to a previous script approval.');
    }
    if (approve) this.preview(id);
    asset.status = approve ? 'approved' : 'rejected';
    const approved = this.approved(project);
    this.atomic(() => {
      this.db.db.prepare('UPDATE media_items SET payload=? WHERE id=?').run(JSON.stringify(asset), id);
      if (approved && (!asset.flow || asset.flow.purpose === 'video')) {
        const plan = this.savedPlan(project, approved.voice);
        if (approve && !plan) {
          this.savePlan(project, approved.voice, planScenes(approved.script, approved.duration));
          if (asset.flow) this.applyAutomaticAssignments(project, approved.voice);
        } else if (approve && plan && (asset.flow || asset.batchTargets?.some((key) => plan.some((scene) => sceneKey(scene) === key)))) {
          this.applyAutomaticAssignments(project, approved.voice);
        } else if (!approve && plan?.some(({ clips }) => clips?.some(({ assetId }) => assetId === id))) {
          for (const scene of plan) scene.clips = scene.clips?.filter(({ assetId }) => assetId !== id);
          this.savePlan(project, approved.voice, plan);
          if (asset.flow) this.applyAutomaticAssignments(project, approved.voice);
        }
      }
    });
    return asset;
  }
  approvedFlowSource(project: string, id: string) {
    const asset = this.asset(id);

    if (
      asset.project !== project ||
      asset.status !== 'approved' ||
      asset.rights === 'unverified'
    ) {
      throw new Error('Approved Flow source is unavailable.');
    }

    const image = asset.duration === 0;

    const extensions = image
      ? [...imageFormats.keys()]
      : [...supportedExtensions];

    const folder = join(this.root, id);

    if (
      !lstatSync(this.root).isDirectory() ||
      !lstatSync(folder).isDirectory()
    ) {
      throw new Error('Media storage is unavailable.');
    }

    for (const extension of extensions) {
      const path = join(folder, 'source' + extension);
      const info = lstatSync(path, { throwIfNoEntry: false });

      if (
        info?.isFile() &&
        info.size > 0 &&
        info.size <= (image ? 20 * 1024 * 1024 : maxFile)
      ) {
        return {
          path,
          extension,
          asset,
        };
      }
    }

    throw new Error('The original Flow source file is unavailable.');
  }

  approvedSource(project: string, id: string) {
    const asset = this.asset(id);
    if (asset.project !== project || !this.available(asset)) throw new Error('Approved moving footage is unavailable.');
    const folder = join(this.root, id);
    for (const extension of [...supportedExtensions, '.video']) {
      const path = join(folder, 'source' + extension);
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (info?.isFile() && info.size > 0 && info.size <= maxFile) return path;
    }
    throw new Error('The original approved footage is unavailable.');
  }

  preview(id: string) {
    const { flow } = this.asset(id);
    return this.previewFile(id, !!flow && flow.purpose !== 'video');
  }
  private previewFile(id: string, image = false) {
    const folder = join(this.root, id);
    if (!lstatSync(this.root).isDirectory() || !lstatSync(folder).isDirectory()) throw new Error('Clip files are unavailable.');
    const path = join(folder, image ? 'preview.png' : 'preview.mp4');
    const info = lstatSync(path);
    if (!info.isFile() || info.size < 1) throw new Error('Clip is unavailable.');
    return { path, size: info.size, contentType: image ? 'image/png' : 'video/mp4' };
  }
  private asset(id: string): MediaAsset {
    const row = this.db.db.prepare('SELECT payload FROM media_items WHERE id=?').get(projectId(id));
    if (typeof row?.payload !== 'string') throw new Error('Clip was not found.');
    return JSON.parse(row.payload) as MediaAsset;
  }
  private sameDownload(asset: MediaAsset, meta: MediaOrigin): boolean {
    return asset.kind === 'download' && asset.source === meta.source && asset.rights === meta.rights && asset.license === meta.license && (meta.footageKind !== 'authorized-promo' ||
        (asset.footageKind === meta.footageKind && asset.downloadSource === meta.downloadSource));
  }
  private async acquire(project: string, meta: MediaOrigin,
    stage: (folder: string, meta: MediaOrigin) => Promise<string>, batch = false, validate?: () => unknown) {
    this.db.open(project);
    if (this.busy || (this.batch && !batch) || (this.transfer && meta.kind !== 'download')) throw new Error('Wait for the current media operation to finish.');
    this.busy = true;
    let folder: string | undefined;
    let published: string | undefined;
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      if (!(await lstat(this.root)).isDirectory()) throw new Error('Media storage is unavailable.');
      folder = await mkdtemp(join(this.root, '.work-'));
      const source = await stage(folder, meta);
      const info = await lstat(source);
      if (dirname(resolve(source)) !== resolve(folder) || !info.isFile() || info.size > maxFile) {
        throw new Error('The source clip did not produce a bounded local media file.');
      }
      const hash = createHash('sha256');
      for await (const data of createReadStream(source)) hash.update(data);
      let digest = hash.digest('hex');
      if (meta.flow) digest = createHash('sha256').update(JSON.stringify([digest, meta.flow.requestId])).digest('hex');
      validate?.();
      const lookup = this.db.db.prepare('SELECT payload FROM media_items WHERE project=? AND hash=?');
      const duplicate = lookup.get(project, digest);
      if (typeof duplicate?.payload === 'string') {
        const existing = JSON.parse(duplicate.payload) as MediaAsset;
        const recording = meta.kind === 'recording';
        if (meta.kind === 'download' ? this.sameDownload(existing, meta) :
          !recording || (existing.kind === meta.kind && existing.recordedPage === meta.recordedPage && existing.footageKind === meta.footageKind && existing.source === meta.source && existing.license === meta.license)) {
          return existing;
        }
        // Identical bytes can have distinct provenance. Keep both review records.
        const provenance = [digest, meta.source, meta.rights, meta.license];
        if (recording) provenance.push(meta.recordedPage ?? null);
        if (recording || meta.footageKind === 'authorized-promo') provenance.push(meta.footageKind ?? null, meta.downloadSource ?? null);
        digest = createHash('sha256').update(JSON.stringify(provenance)).digest('hex');
        const authorized = lookup.get(project, digest);
        if (typeof authorized?.payload === 'string') return JSON.parse(authorized.payload) as MediaAsset;
      }
      const metadata = meta.flow && meta.flow.purpose !== 'video'
        ? await prepareImage(source, join(folder, 'preview.png'))
        : await this.processor(source, join(folder, 'preview.mp4'));
      const id = randomUUID();
      const asset: MediaAsset = { ...meta, ...metadata, project, id, status: 'pending' };
      const destination = join(this.root, id);
      await rename(folder, destination);
      published = destination;
      validate?.();
      this.db.db.prepare('INSERT INTO media_items VALUES (?,?,?,?)').run(id, project, digest, JSON.stringify(asset));
      return asset;
    } catch (error) {
      if (published) await rm(published, { recursive: true, force: true });
      throw error;
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true });
      this.busy = false;
    }
  }
}
