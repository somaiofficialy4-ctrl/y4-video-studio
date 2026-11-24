import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createReadStream, lstatSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import type { StudioDatabase } from '../database.ts';
import { publicUrl } from '../research/public-web.ts';
import { ResearchData } from '../research/data.ts';
import { topicTerms } from '../../research-relevance.ts';
import { projectId } from '../validation.ts';
import { approvedVersion } from '../voice/service.ts';
import { stockProviders, type StockProvider } from '../../media-contracts.ts';
import type { FootageProvider, MediaAsset, MediaCandidate, MediaProgress, MediaScene, MediaState, Orientation } from '../../media-contracts.ts';
import { matchScenes, planScenes } from './plan.ts';
import { prepareVideo } from './video.ts';
import { hostname, MediaHttpError, mediaRobots, publicResponse, type StockQuota } from './network.ts';
import { commonsTerms, findCommons } from './discovery.ts';
import { ProviderCooldown, requestWithCooldown, type Cooldown } from './throttle.ts';
import { findStock, mediaProvider, stockQuery, type StockSearch } from './stock.ts';
import type { MediaProviderCredentials } from './provider-credentials.ts';

const commons = 'Wikimedia Commons';
const cacheLifetime = 86_400_000;
type DiscoveryContext = { topic: string; narration: string; duration: number; cacheKey: string };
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

type MediaOrigin = Pick<MediaAsset, 'title' | 'source' | 'kind' | 'rights' | 'license' | 'provider'>;
type Recorder = (url: string, orientation: Orientation, folder: string, demo: string) => Promise<{ path: string; title: string }>;
const maxFile = 200 * 1024 * 1024;
const maxDownload = 50 * 1024 * 1024;
const accepted = /^video\/(?:mp4|quicktime|webm|x-matroska)$/;
const supportedExtensions = ['.mp4', '.mov', '.webm', '.mkv'];

export class MediaService {
  private busy = false;
  private readonly activeProviders = new Set<string>();
  private transfer: { project: string; progress: MediaProgress } | null = null;
  private readonly cache: ResearchData;
  private readonly searches = new Map<string, Promise<{ items: MediaCandidate[]; note: string }>>();
  constructor(private readonly db: StudioDatabase, private readonly root: string, private readonly recorder: Recorder,
    private readonly processor = prepareVideo,
    private readonly network: {
      search: typeof findCommons; robots: typeof mediaRobots; response: typeof publicResponse;
      stock?: StockSearch; enabled?: (provider: StockProvider) => boolean;
    } = { search: findCommons, robots: mediaRobots, response: publicResponse },
    private readonly keys?: MediaProviderCredentials) {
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
  private context(project: string, scene?: number): DiscoveryContext {
    const { topic, scenes, key } = this.discoveryKeys(project);
    const selected = scene === undefined ? undefined : scenes.find(({ index }) => index === scene);
    if (scene !== undefined && !selected) throw new Error('Plan scenes before requesting footage for this scene.');
    const narration = selected?.narration ?? '';
    return { topic, narration, duration: selected ? selected.end - selected.start : 0, cacheKey: key(narration) };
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
  private async stockSearch(provider: StockProvider, context: DiscoveryContext) {
    const query = stockQuery(context.topic, context.narration);
    if (!query) return [];
    const key = 'stock-video:' + createHash('sha256').update(JSON.stringify([provider, query])).digest('hex');
    const items = this.cachedCandidates(key) ?? (await this.requestStock(provider, query)).items;
    if (!this.cachedCandidates(key)) this.cache.cache(key, { items }, Date.now());
    const sceneTerms = new Set(topicTerms(context.narration));
    const score = (title: string) => topicTerms(title).filter((term) => sceneTerms.has(term)).length;
    return items.filter(({ duration }) => duration !== undefined && duration + 0.15 >= context.duration)
      .sort((a, b) => score(b.title) - score(a.title));
  }
  private requestStock(provider: StockProvider, query: string, verify = false) {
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
      const result = this.network.stock
        ? await this.network.stock(provider, query, previous?.resetAt, verify)
        : await findStock(provider, query, this.keys?.read(provider) ?? '', previous?.resetAt, verify);
      if (result.quota) this.cache.cache(quotaKey, result.quota, Date.now());
      return result;
    }, undefined, !verify);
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
    return this.network.enabled?.(provider) ?? this.keys?.enabled(provider) ?? false;
  }
  private enabledStock() {
    return stockProviders.filter((provider) => this.providerEnabled(provider));
  }
  private async commonsSearch(context: DiscoveryContext) {
    const cacheKey = 'commons-search:' + context.cacheKey;
    let items = this.cachedCandidates(cacheKey);
    if (!items) {
      items = await this.providerRequest(commons, () => this.network.search(context.topic, context.narration));
      this.cache.cache(cacheKey, { items }, Date.now());
    }
    return items.filter(({ duration }) => duration === undefined || duration + 0.15 >= context.duration);
  }
  private async discoverFootage(context: DiscoveryContext) {
    const messages: string[] = [];
    const previouslyShown = this.cachedCandidates(context.cacheKey) ?? [];
    let items: MediaCandidate[] = [];
    try { items = await this.commonsSearch(context); }
    catch (error) { messages.push(`${commons}: ${describe(error)}`); }
    for (const provider of this.enabledStock()) {
      if (items.length) break;
      try { items = await this.stockSearch(provider, context); }
      catch (error) {
        const authFailure = error instanceof MediaHttpError && [401, 403].includes(error.status);
        messages.push(`${provider}: ${describe(error)}${authFailure ? ' Check the configured API key and permissions.' : ''}`);
      }
    }
    if (items.length) {
      const combined = new Map([...previouslyShown, ...items].map((item) => [item.id, item]));
      this.cache.cache(context.cacheKey, { items: [...combined.values()].slice(-24) }, Date.now());
      messages.push(`Review the ${items[0].provider ?? commons} source and reuse terms before approving.`);
    } else {
      messages.push('No relevant authorized footage is available from the configured providers.');
      if (!this.enabledStock().length) messages.push('Configure a free Pexels or Pixabay API key to enable fallback.');
    }
    return { items, note: messages.join(' ') };
  }
  discover(project: string, scene?: number) {
    const context = this.context(project, scene);
    const pending = this.searches.get(context.cacheKey);
    if (pending) return pending;
    const lookup = this.discoverFootage(context).finally(() => this.searches.delete(context.cacheKey));
    this.searches.set(context.cacheKey, lookup);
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
  async download(project: string, candidateId: string | null, url: string | null, title: string, permission: string, scene?: number) {
    if (this.busy || this.transfer) throw new Error('Wait for the current recording, download or media import to finish.');
    let context: DiscoveryContext | undefined;
    let clip: MediaCandidate | undefined;
    if (candidateId) {
      context = this.context(project, scene);
      clip = this.cachedCandidates(context.cacheKey)?.find(({ id }) => id === candidateId);
      if (!clip) throw new Error('Run footage discovery again for this project or scene.');
    }
    const update: Progress = (message, received = 0, total = null) => {
      this.transfer = { project, progress: { message, received, total } };
    };
    update('Preparing video download…');
    try {
      return await this.fetchClip(project, clip, url, title, permission, update);
    } catch (error) {
      const failure = `${clip?.provider ?? (clip ? commons : 'Video download')}: ${describe(error)}`;
      if (!context || !clip || !mayFallback(error)) throw new Error(failure);
      const notes = [failure];
      const original = clip.provider ?? commons;
      const providers = [commons, ...this.enabledStock()] as const;
      for (const provider of providers) {
        if (provider === original) continue;
        update(`Checking ${provider} for an alternative… ${failure}`);
        try {
          const alternatives = provider === commons ? await this.commonsSearch(context) : await this.stockSearch(provider, context);
          const replacement = alternatives.find((item) => !clip.width || !clip.height ||
            (item.width && item.height && Math.sign(clip.width - clip.height) === Math.sign(item.width - item.height)));
          if (!replacement) { notes.push(`${provider}: no suitable alternative was found.`); continue; }
          return await this.fetchClip(project, replacement, null, '', '', (message, received, total) =>
            update(`Trying an alternative after ${failure} ${message}`, received, total));
        } catch (fallbackError) { notes.push(`${provider}: ${describe(fallbackError)}`); }
      }
      if (!this.enabledStock().length) notes.push('Configure a free Pexels or Pixabay API key to enable fallback.');
      throw new Error(notes.join(' '));
    } finally { this.transfer = null; }
  }
  private async fetchClip(project: string, clip: MediaCandidate | undefined, url: string | null, title: string,
    permission: string, update: Progress) {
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
    const meta = { provider: clip?.provider, title: clip?.title ?? title, source: clip?.page ?? target.href, kind: 'download' as const,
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
    });
    this.cache.cache(cacheKey, asset.id, Date.now());
    return asset;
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
    if (this.busy || (this.transfer && meta.kind !== 'download')) throw new Error('Wait for the current media operation to finish.');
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
