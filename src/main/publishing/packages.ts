import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { copyFile, link, mkdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ManualPlan } from '../../publishing-queue.ts';
import { publicationHeadline } from '../../design/headline.ts';
import { publicationChecklist, platforms, platformPresets, type Metadata, type Platform, type Publication, type PublishingState } from '../../publishing-contracts.ts';
import { approvedVersion } from '../content/preview.ts';
import type { StudioDatabase } from '../database.ts';
import type { DesignService } from '../design/service.ts';
import type { MediaService } from '../media/service.ts';
import type { ExportService } from '../export/service.ts';
import { verifyMaster } from '../export/verify.ts';
import { metadataInput, metadataIssues, publicationCaption, publicationUrl } from './validation.ts';
import type { AiService } from '../ai-service.ts';
import type { ThumbnailService } from './thumbnails.ts';

type Row = { version: number; metadata: string; approval: string | null; exported: string | null; folder: string | null; url: string | null };
type Selection = { id: string; folder: string };

export class PublishingService {
  private running?: { project: string; controller: AbortController; done: Promise<void> };
  constructor(private readonly studio: StudioDatabase, private readonly design: DesignService, private readonly media: MediaService,
    private readonly exports: ExportService, private readonly thumbs: ThumbnailService, private readonly ai?: Pick<AiService, 'structured'>) {}

  async close() {
    const operation = this.running;
    operation?.controller.abort();
    await operation?.done;
  }
  cancel(project: string) { if (this.running?.project === project) this.running.controller.abort(); }

  private row(project: string, platform: Platform) {
    return this.studio.db.prepare('SELECT * FROM publication_drafts WHERE project=? AND platform=?').get(project, platform) as Row | undefined;
  }

  private defaultMetadata(project: string): Metadata {
    const script = approvedVersion(this.studio, project);
    // Use the approved publication wording. Never use the project's internal title.
    const title = script ? publicationHeadline(script, false) : '';
    const description = script ? `Ma ogtahay? Muuqaalkan waxaan ku eegaynaa ${title.replace(/[.!?]+$/, '')}.\n\nNala wadaag aragtidaada.` : '';
    return { title, description, hashtags: ['#AfSoomaali', '#Teknoolojiyad', '#Tech'], keywords: ['Af Soomaali', 'Teknoolojiyad'],
      thumbnail: null, master: null, checklist: false };
  }

  private inspect(project: string, platform: Platform, metadata: Metadata, masters: Selection[]) {
    const issues = metadataIssues(metadata, platform);
    const master = masters.find(({ id }) => id === metadata.master);
    if (!master) issues.push('Select a verified master pair for the current production approval.');
    let thumbnail: ReturnType<ThumbnailService['approved']> | undefined;
    if (metadata.thumbnail) {
      try { thumbnail = this.thumbs.approved(project, metadata.thumbnail, platformPresets[platform].format, platform); }
      catch { /* report stale selection */ }
    }
    if (!thumbnail) issues.push('Select an approved thumbnail or cover for this platform.');
    const key = master && thumbnail && !issues.length ? createHash('sha256')
      .update(JSON.stringify([platform, metadata, master.id, thumbnail.approval])).digest('hex') : undefined;
    return { issues, key, master, thumbnail };
  }

  state(project: string): PublishingState {
    this.studio.open(project);
    const masters = this.exports.approvedMasters(project);
    const history = this.studio.db.prepare(`SELECT platform,action,at,detail FROM publication_history WHERE project=?
      ORDER BY rowid DESC LIMIT 100`).all(project) as PublishingState['history'];
    return { masters: masters.map(({ id }) => ({ id, label: `Verified pair · ${id.slice(0, 8)}` })),
      thumbnails: this.thumbs.approvedList(project), history, busy: !!this.running, publications: platforms.map((platform) => {
        const row = this.row(project, platform);
        const metadata = row ? JSON.parse(row.metadata) as Metadata : this.defaultMetadata(project);
        const { issues, key } = this.inspect(project, platform, metadata, masters);
        const status: Publication['status'] = row?.url ? 'published' : key && row?.exported === key ? 'exported' :
          key && row?.approval === key ? 'approved' : 'draft';
        return { platform, version: row?.version ?? 0, metadata, status, issues, url: row?.url ?? undefined, folder: row?.folder ?? undefined };
      }) };
  }

  private log(project: string, platform: Platform, action: string, detail: string) {
    this.studio.db.prepare('INSERT INTO publication_history VALUES (?,?,?,?,?)').run(project, platform, action, Date.now(), detail);
  }

  private transaction(action: () => void) {
    this.studio.db.exec('BEGIN IMMEDIATE');
    try { action(); this.studio.db.exec('COMMIT'); }
    catch (error) { this.studio.db.exec('ROLLBACK'); throw error; }
  }

  save(project: string, platform: Platform, version: number, metadata: Metadata) {
    this.studio.open(project);
    const row = this.row(project, platform);
    if ((row?.version ?? 0) !== version) throw new Error('This draft changed. Reload before saving.');
    this.transaction(() => {
      if (row?.url) this.log(project, platform, 'archived', row.url);
      this.studio.db.prepare(`INSERT INTO publication_drafts VALUES (?,?,?,?,NULL,NULL,NULL,NULL)
        ON CONFLICT(project,platform) DO UPDATE SET version=excluded.version, metadata=excluded.metadata,
        approval=NULL, exported=NULL, folder=NULL, url=NULL`).run(project, platform, version + 1, JSON.stringify(metadata));
      this.log(project, platform, 'draft saved', metadata.title);
    });
    return this.state(project);
  }

  async suggest(project: string, destination: Platform, confirmed: boolean) {
    if (!confirmed) throw new Error('Explicitly approve the Gemini metadata request.');
    if (!this.ai) throw new Error('Gemini metadata suggestions are unavailable.');
    const script = approvedVersion(this.studio, project);
    if (!script) throw new Error('Approve the factual script and rights review first.');
    const preset = platformPresets[destination];
    const input = JSON.stringify({ destination: preset.label, headline: publicationHeadline(script, false),
      narration: script.narration, limits: { title: preset.title, caption: preset.description, hashtags: preset.hashtags } });
    const schema = { type: 'object', properties: {
      title: { type: 'string' }, description: { type: 'string' }, hashtags: { type: 'array', items: { type: 'string' } },
      keywords: { type: 'array', items: { type: 'string' } },
    }, required: ['title', 'description', 'hashtags', 'keywords'] };
    const result = await this.ai.structured(
      'Draft a Somali title and description plus relevant Somali and English hashtags and search tags. Use only the approved wording and facts supplied as data. Do not add claims, sources, actions, or guarantees. Return only JSON and obey the limits.',
      input, schema, (value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected publication metadata.');
        const { title, description, hashtags, keywords } = metadataInput({ ...value, thumbnail: null, master: null, checklist: true });
        if (metadataIssues({ title, description, hashtags, keywords, thumbnail: null, master: null, checklist: true }, destination).length) {
          throw new Error('Metadata exceeded the destination limits.');
        }
        return { title, description, hashtags, keywords };
      });
    if (approvedVersion(this.studio, project)?.revision !== script.revision) throw new Error('The approved script changed. Discarded these suggestions.');
    return result;
  }

  approve(project: string, platform: Platform, version: number, confirmed: boolean) {
    const row = this.row(project, platform);
    if (!row || row.version !== version || row.url || !confirmed) throw new Error('Save and explicitly review the current publishing draft.');
    const { key, issues } = this.inspect(project, platform, JSON.parse(row.metadata), this.exports.approvedMasters(project));
    if (!key) throw new Error(issues[0]);
    this.transaction(() => {
      this.studio.db.prepare('UPDATE publication_drafts SET approval=?, version=version+1 WHERE project=? AND platform=?').run(key, project, platform);
      this.log(project, platform, 'approved', 'Metadata and media reviewed');
    });
    return this.state(project);
  }

  folder(project: string, platform: Platform) {
    const folder = this.row(project, platform)?.folder;
    if (!folder || !lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error('The exported package folder is unavailable.');
    return folder;
  }

  record(project: string, platform: Platform, version: number, input: unknown, confirmed: boolean) {
    const row = this.row(project, platform);
    if (!row || row.version !== version || !row.exported || row.url || !confirmed) throw new Error('Export the package and confirm that you published it manually.');
    const url = publicationUrl(input, platform);
    this.transaction(() => {
      this.studio.db.prepare('UPDATE publication_drafts SET url=?,version=version+1 WHERE project=? AND platform=?').run(url, project, platform);
      this.log(project, platform, 'manually recorded', url);
    });
    return this.state(project);
  }

  private selected(project: string, platformsToExport: Platform[]) {
    const masters = this.exports.approvedMasters(project);
    return platformsToExport.map((platform) => {
      const row = this.row(project, platform);
      if (!row || row.url) throw new Error(`Prepare and approve a ${platformPresets[platform].label} draft first.`);
      const metadata = JSON.parse(row.metadata) as Metadata;
      const { key, master, thumbnail, issues } = this.inspect(project, platform, metadata, masters);
      if (!key || key !== row.approval || !master || !thumbnail) {
        throw new Error(`${platformPresets[platform].label} needs approval. ${issues[0] ?? 'Review the current inputs.'}`);
      }
      return { platform, row, metadata, master, thumbnail, key };
    });
  }

  plans(project?: string): ManualPlan[] {
    const fields = `SELECT d.project,p.title AS projectTitle,d.platform,d.metadata,d.url FROM publication_drafts d
      JOIN projects p ON p.id=d.project WHERE (d.url IS NOT NULL OR json_extract(d.metadata,'$.plannedAt') IS NOT NULL)`;
    const tail = ` ORDER BY COALESCE(json_extract(d.metadata,'$.plannedAt'),p.updatedAt) DESC LIMIT 60`;
    const rows = project ? this.studio.db.prepare(fields + ' AND d.project=?' + tail).all(project) :
      this.studio.db.prepare(fields + tail).all();
    return rows.map((row) => {
      const { title, account, plannedAt } = JSON.parse(String(row.metadata)) as Metadata;
      return { project: String(row.project), projectTitle: String(row.projectTitle), platform: row.platform as Platform,
        title, account, plannedAt, url: typeof row.url === 'string' ? row.url : undefined };
    });
  }

  uploadInput(project: string, version: number) {
    const [entry] = this.selected(project, ['youtube']);
    if (entry.row.version !== version) throw new Error('The approved YouTube draft changed.');
    return {
      master: entry.master.id, file: join(entry.master.folder, 'landscape.mp4'), thumbnail: entry.thumbnail.path,
      title: entry.metadata.title, description: publicationCaption(entry.metadata, 'youtube'), keywords: entry.metadata.keywords,
    };
  }

  async prepare(project: string, destinations: Platform[], output: string) {
    if (this.running) throw new Error('A publishing package is already being prepared.');
    const selected = this.selected(project, destinations);
    if (new Set(selected.map(({ master }) => master.id)).size !== 1) {
      throw new Error('Select the same verified master pair for every package in this batch.');
    }
    const check = () => {
      const latest = this.selected(project, destinations);
      if (latest.some(({ row, key }, index) => row.version !== selected[index].row.version || key !== selected[index].key)) {
        throw new Error('Publishing inputs changed. Review the drafts again.');
      }
    };
    const run = randomUUID();
    const staged = join(output, `.y4-publish-${run}`);
    const folder = join(output, `Y4-Publish-${run}`);
    const controller = new AbortController();
    const { signal } = controller;
    let complete!: () => void;
    const done = new Promise<void>((resolve) => { complete = resolve; });
    this.running = { project, controller, done };
    let ownsStage = false;
    try {
      const disk = await statfs(output);
      if (disk.bavail * disk.bsize < 512 * 1024 ** 2) throw new Error('The publishing folder needs at least 512 MiB of free space.');
      await mkdir(staged, { mode: 0o700 });
      ownsStage = true;
      const shared = join(staged, 'masters');
      await mkdir(shared);
      const videos = new Map<string, string>();
      const design = this.design.state(project);
      const assets = new Map(this.media.state(project).assets.map((asset) => [asset.id, asset]));
      const used = [...new Set(design.manifest.scenes.flatMap(({ clips }) => clips.map(({ id }) => id)))];
      const sources = used.map((id) => {
        const asset = assets.get(id);
        return asset && { title: asset.title, source: asset.source, license: asset.license, rights: asset.rights,
          attribution: asset.license, synthetic: asset.kind === 'generated' || !!asset.flow };
      }).filter(Boolean);
      const script = approvedVersion(this.studio, project)!;
      for (const entry of selected) {
        signal.throwIfAborted();
        const { platform, master, thumbnail, metadata } = entry;
        const format = platformPresets[platform].format;
        const source = join(master.folder, `${format}.mp4`);
        let sharedVideo = videos.get(source);
        if (!sharedVideo) {
          sharedVideo = join(shared, `${master.id}-${format}.mp4`);
          await copyFile(source, sharedVideo, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
          await verifyMaster(sharedVideo, format, signal, design.narrationSeconds ?? undefined);
          videos.set(source, sharedVideo);
        }
        const destination = join(staged, platform);
        await mkdir(destination);
        await link(sharedVideo, join(destination, 'video.mp4')).catch((error: NodeJS.ErrnoException) => {
          if (!['EPERM', 'EOPNOTSUPP', 'ENOSYS'].includes(error.code ?? '')) throw error;
          return copyFile(sharedVideo, join(destination, 'video.mp4'), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        });
        await copyFile(thumbnail.path, join(destination, 'cover.jpg'));
        const textFiles = {
          'title.txt': metadata.title, 'description.txt': metadata.description, 'caption.txt': publicationCaption(metadata, platform),
          'hashtags.txt': metadata.hashtags.join(' '), 'keywords.txt': metadata.keywords.join(', '),
          'publication.json': JSON.stringify({ destination: platformPresets[platform].label, account: metadata.account,
            plannedLocalTime: metadata.plannedAt, scriptRevision: script.revision, master: master.id,
            status: 'Prepared for manual publication' }, null, 2),
          'checklist.txt': publicationChecklist.map((step) => `[ ] ${step}`).join('\n'),
          'attribution.json': JSON.stringify({ scriptRevision: script.revision, citations: script.citations, sources,
            thumbnail: this.thumbs.provenance(project, metadata.thumbnail!) }, null, 2),
          'validation.json': JSON.stringify({ checkedAt: new Date().toISOString(), platform: platformPresets[platform].label,
            format, fps: 30, frames: 1800, seconds: 60, video: 'H.264', pixelFormat: 'yuv420p', audio: 'AAC', fastStart: true, verifiedBy: 'FFprobe',
            width: format === 'landscape' ? 1920 : 1080, height: format === 'landscape' ? 1080 : 1920 }, null, 2),
        };
        for (const [name, body] of Object.entries(textFiles)) await writeFile(join(destination, name), body + '\n', { flag: 'wx' });
      }
      signal.throwIfAborted();
      check();
      await rename(staged, folder);
      ownsStage = false;
      try {
        signal.throwIfAborted();
        check();
        this.transaction(() => {
          for (const { platform, key, row } of selected) {
            this.studio.db.prepare(`UPDATE publication_drafts SET exported=?, folder=?, version=version+1
              WHERE project=? AND platform=? AND version=?`).run(key, join(folder, platform), project, platform, row.version);
            this.log(project, platform, 'exported', join(folder, platform));
          }
        });
      } catch (error) {
        await rm(folder, { recursive: true, force: true });
        throw error;
      }
    } catch (error) {
      if (signal.aborted) throw new Error('Package preparation was cancelled.');
      if ((error as NodeJS.ErrnoException)?.code) throw new Error('Could not write the publishing package. Use a writable local folder.');
      throw error;
    } finally {
      try { if (ownsStage) await rm(staged, { recursive: true, force: true }); }
      finally { this.running = undefined; complete(); }
    }
    return this.state(project);
  }
}
