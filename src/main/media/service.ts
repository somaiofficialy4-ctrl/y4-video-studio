import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createReadStream, lstatSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import type { StudioDatabase } from '../database.ts';
import { publicUrl } from '../research/public-web.ts';
import { ResearchData } from '../research/data.ts';
import { projectId } from '../validation.ts';
import { approvedVersion } from '../voice/service.ts';
import type { MediaAsset, MediaCandidate, MediaProgress, MediaScene, MediaState, Orientation } from '../../media-contracts.ts';
import { matchScenes, planScenes } from './plan.ts';
import { prepareVideo } from './video.ts';
import { isWikimedia, mediaRobots, publicResponse } from './network.ts';
import { commonsTerms, findCommons } from './discovery.ts';
import { requestWithCooldown } from './throttle.ts';

type MediaOrigin = Pick<MediaAsset, 'title' | 'source' | 'kind' | 'rights' | 'license'>;
type Recorder = (url: string, orientation: Orientation, folder: string, demo: string) => Promise<{ path: string; title: string }>;
const maxFile = 200 * 1024 * 1024;
const maxDownload = 50 * 1024 * 1024;
const accepted = /^video\/(?:mp4|quicktime|webm|x-matroska)$/;
const supportedExtensions = ['.mp4', '.mov', '.webm', '.mkv'];

export class MediaService {
  private busy = false;
  private commonsBusy = false;
  private transfer: { project: string; progress: MediaProgress } | null = null;
  private readonly cache: ResearchData;
  private readonly searches = new Map<string, Promise<{ items: MediaCandidate[]; note: string }>>();
  constructor(private readonly db: StudioDatabase, private readonly root: string, private readonly recorder: Recorder,
    private readonly processor = prepareVideo,
    private readonly network = { search: findCommons, robots: mediaRobots, response: publicResponse }) {
    this.cache = new ResearchData(db.db);
  }

  private approved(project: string) {
    const script = approvedVersion(this.db, project);
    if (!script) return null;
    const voice = this.db.db.prepare(`SELECT v.id,a.duration FROM voice_versions v JOIN voice_assets a ON a.asset=v.asset
      WHERE v.project=? AND v.scriptRevision=? AND v.status='approved' LIMIT 1`).get(project, script.revision);
    if (typeof voice?.id !== 'string' || typeof voice.duration !== 'number') return null;
    return { script, voice: voice.id, duration: voice.duration };
  }
  state(project: string): MediaState {
    const { title } = this.db.open(project);
    const assets = this.db.db.prepare('SELECT payload FROM media_items WHERE project=? ORDER BY rowid DESC')
      .all(project).map(({ payload }) => JSON.parse(String(payload)) as MediaAsset);
    const approved = this.approved(project);
    const plan = this.db.db.prepare('SELECT payload,voice FROM media_plans WHERE project=?').get(project);
    const scenes = plan?.voice === approved?.voice && typeof plan?.payload === 'string'
      ? matchScenes(JSON.parse(plan.payload) as MediaScene[], assets, title) : [];
    return { assets, scenes, voiceDuration: approved?.duration ?? null, ready: !!approved };
  }
  plan(project: string): MediaState {
    this.db.open(project);
    const approved = this.approved(project);
    if (!approved) throw new Error('Approve the current script and its voiceover before planning scenes.');
    const scenes = planScenes(approved.script, approved.duration);
    this.db.db.prepare(`INSERT INTO media_plans VALUES (?,?,?) ON CONFLICT(project)
      DO UPDATE SET voice=excluded.voice,payload=excluded.payload`).run(project, approved.voice, JSON.stringify(scenes));
    return this.state(project);
  }
  private discoveryKeys(project: string) {
    const { title } = this.db.open(project);
    const scenes = this.state(project).scenes;
    const report = this.cache.reports(project).find(({ query }) => query && query !== 'Public links');
    const topic = commonsTerms(title).length ? title : report?.query ?? title;
    const key = (narration = '') => 'commons-video:v2:' +
      createHash('sha256').update(JSON.stringify([project, topic, narration])).digest('hex');
    return { topic, scenes, key };
  }
  private async providerRequest<T>(url: URL, request: () => Promise<T>, waiting?: (until: number) => void) {
    const commons = isWikimedia(url);
    if (commons && this.commonsBusy) throw new Error('A Wikimedia request is already running. Try again when it finishes.');
    const key = 'media-throttle:' + (commons ? 'wikimedia' : url.origin);
    if (commons) this.commonsBusy = true;
    try {
      return await requestWithCooldown(request, {
        read: () => this.cache.cached<number>(key)?.value ?? 0,
        save: (until) => this.cache.cache(key, until, Date.now()),
        waiting,
      });
    } finally {
      if (commons) this.commonsBusy = false;
    }
  }
  discover(project: string, scene?: number) {
    const { topic, scenes, key } = this.discoveryKeys(project);
    const narration = scene === undefined ? '' : scenes.find(({ index }) => index === scene)?.narration;
    if (narration === undefined) throw new Error('Plan scenes before requesting footage for this scene.');
    const cacheKey = key(narration);
    const cached = this.cache.cached<{ items: MediaCandidate[]; note: string }>(cacheKey);
    if (cached && Date.now() - cached.created < 86_400_000) return Promise.resolve(cached.value);
    const pending = this.searches.get(cacheKey);
    if (pending) return pending;
    const lookup = this.providerRequest(new URL('https://commons.wikimedia.org'), () => this.network.search(topic, narration)).then((items) => {
      const note = items.length ? 'Review the Commons file page and attribution before approving.' :
        'No relevant openly licensed video results were found. Record an authorized page or import moving footage.';
      const result = { items, note };
      this.cache.cache(cacheKey, result, Date.now());
      return result;
    }).finally(() => this.searches.delete(cacheKey));
    this.searches.set(cacheKey, lookup);
    return lookup;
  }
  progress(project: string) {
    return this.transfer?.project === project ? this.transfer.progress : null;
  }
  importVideo(project: string, selected: string, title: string, source: string | null, permission: string) {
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
  async download(project: string, candidateId: string | null, url: string | null, title: string, permission: string) {
    let clip: MediaCandidate | undefined;
    if (candidateId) {
      const { key, scenes } = this.discoveryKeys(project);
      clip = ['', ...scenes.map(({ narration }) => narration)].flatMap((narration) => {
        const hit = this.cache.cached<{ items: MediaCandidate[] }>(key(narration));
        return hit && Date.now() - hit.created < 86_400_000 ? hit.value.items : [];
      }).find(({ id }) => id === candidateId);
      if (!clip) throw new Error('Run video discovery before selecting a Commons result.');
    }
    const target = publicUrl(clip?.download ?? url ?? '');
    if (!clip && (!permission || !supportedExtensions.includes(extname(target.pathname).toLowerCase()))) {
      throw new Error('Enter a direct public video URL and record permission to download and reuse it. Watch pages, manifests and protected streams are unsupported.');
    }
    if (/\.(?:m3u8|mpd)$/i.test(target.pathname)) throw new Error('Streaming manifests are unsupported.');
    const origin = target.origin;
    if (this.busy) throw new Error('Wait for the current recording or media import to finish.');
    const meta = { title: clip?.title ?? title, source: clip?.page ?? target.href, kind: 'download' as const,
      rights: clip ? 'open-license' as const : 'user-authorized' as const,
      license: clip ? `${clip.license} · ${clip.attribution}` : permission };
    const cacheKey = 'media-file:' + createHash('sha256').update(JSON.stringify([project, target.href, meta])).digest('hex');
    const cached = this.cache.cached<string>(cacheKey);
    if (cached) {
      try {
        const asset = this.asset(cached.value);
        this.preview(asset.id);
        if (asset.project === project && this.sameDownload(asset, meta) &&
            lstatSync(join(this.root, asset.id, 'source.video')).isFile()) return asset;
      } catch { /* A missing clip can be downloaded again. */ }
    }
    const update = (message: string, received = 0, total: number | null = null) => {
      this.transfer = { project, progress: { message, received, total } };
    };
    update('Checking download permissions…');
    try {
      const asset = await this.acquire(project, meta, async (folder) => {
        const response = await this.providerRequest(target, async () => {
          update('Checking download permissions…');
          await this.network.robots(target);
          update('Connecting to the video provider…');
          return this.network.response(target.href, maxDownload, (next) => next.origin === origin, (type) => accepted.test(type),
            (received, total) => update('Downloading video…', received, total));
        }, (until) => update(`HTTP 429. Retrying after ${new Date(until).toISOString()} (UTC)…`));
        update('Validating and preparing the video preview…');
        const path = join(folder, 'source.video');
        await writeFile(path, response.bytes, { mode: 0o600, flag: 'wx' });
        return path;
      });
      this.cache.cache(cacheKey, asset.id, Date.now());
      return asset;
    } catch (error) {
      if (error instanceof Error && /^(?:TimeoutError|AbortError)$/.test(error.name)) {
        throw new Error('The video download timed out. Try again later.');
      }
      if (error instanceof Error && 'code' in error && /^(?:ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/.test(String(error.code))) {
        throw new Error('The video provider could not be reached. Check the connection and try again.');
      }
      throw error;
    } finally { this.transfer = null; }
  }
  record(project: string, url: string, orientation: Orientation, permission: string, demo: string) {
    url = publicUrl(url).href;
    return this.acquire(project, { title: '', source: url, kind: 'recording', rights: permission ? 'user-authorized' : 'unverified', license: permission },
      async (folder, meta) => {
        const result = await this.recorder(url, orientation, folder, demo);
        meta.title = result.title.slice(0, 200);
        return result.path;
      });
  }
  review(project: string, id: string, approve: boolean, permission: string): MediaAsset {
    const asset = this.asset(id);
    if (asset.project !== project) throw new Error('Media is outside the selected project.');
    if (permission && asset.rights === 'unverified') {
      asset.rights = 'user-authorized';
      asset.license = permission;
    }
    if (approve && asset.rights === 'unverified') throw new Error('Record reuse permission before approving this clip.');
    if (approve) this.preview(id);
    asset.status = approve ? 'approved' : 'rejected';
    this.db.db.prepare('UPDATE media_items SET payload=? WHERE id=?').run(JSON.stringify(asset), id);
    return asset;
  }
  preview(id: string) {
    this.asset(id);
    const folder = join(this.root, id);
    if (!lstatSync(this.root).isDirectory() || !lstatSync(folder).isDirectory()) throw new Error('Clip files are unavailable.');
    const path = join(folder, 'preview.mp4');
    const info = lstatSync(path);
    if (!info.isFile() || info.size < 1) throw new Error('Clip is unavailable.');
    return { path, size: info.size };
  }
  private asset(id: string): MediaAsset {
    const row = this.db.db.prepare('SELECT payload FROM media_items WHERE id=?').get(projectId(id));
    if (typeof row?.payload !== 'string') throw new Error('Clip was not found.');
    return JSON.parse(row.payload) as MediaAsset;
  }
  private sameDownload(asset: MediaAsset, meta: MediaOrigin): boolean {
    return asset.kind === 'download' && asset.source === meta.source && asset.rights === meta.rights && asset.license === meta.license;
  }
  private async acquire(project: string, meta: MediaOrigin,
    stage: (folder: string, meta: Pick<MediaAsset, 'title'>) => Promise<string>) {
    this.db.open(project);
    if (this.busy) throw new Error('Wait for the current recording or media import to finish.');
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
      const lookup = this.db.db.prepare('SELECT payload FROM media_items WHERE project=? AND hash=?');
      const duplicate = lookup.get(project, digest);
      if (typeof duplicate?.payload === 'string') {
        const existing = JSON.parse(duplicate.payload) as MediaAsset;
        if (meta.kind !== 'download' || this.sameDownload(existing, meta)) return existing;
        // Identical bytes can have distinct provenance. Keep both review records.
        digest = createHash('sha256').update(JSON.stringify([digest, meta.source, meta.rights, meta.license])).digest('hex');
        const authorized = lookup.get(project, digest);
        if (typeof authorized?.payload === 'string') return JSON.parse(authorized.payload) as MediaAsset;
      }
      const metadata = await this.processor(source, join(folder, 'preview.mp4'));
      const id = randomUUID();
      const asset: MediaAsset = { ...meta, ...metadata, project, id, status: 'pending' };
      const destination = join(this.root, id);
      await rename(folder, destination);
      published = destination;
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
