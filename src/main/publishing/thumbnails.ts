import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { publicationHeadline } from '../../design/headline.ts';
import type { Format } from '../../design/contracts.ts';
import type { ThumbnailRevision, ThumbnailSpec, ThumbnailState } from '../../publishing-contracts.ts';
import { thumbnailCatalog, thumbnailById } from '../../thumbnail/catalog.ts';
import { thumbnailLayout } from '../../thumbnail/art.tsx';
import { approvedVersion } from '../content/preview.ts';
import type { StudioDatabase } from '../database.ts';
import type { DesignService } from '../design/service.ts';
import type { MediaService } from '../media/service.ts';
import type { ExportService } from '../export/service.ts';
import { renderThumbnail } from './thumbnail-render.ts';
import { motionRenderBusy } from '../design/render.ts';
import { projectId } from '../validation.ts';

const exec = promisify(execFile);
type Revision = Omit<ThumbnailRevision, 'spec' | 'approved'> & { spec: string; approval: string | null; rendered: string | null };
type Provenance = { kind: 'file' | 'footage' | 'master' | 'flow'; rights?: string; id?: string; format?: Format; seconds?: number };
const url = (kind: string, project: string, id: string) => `y4-media://publication/${kind}/${project}/${id}`;
const signature = (file: string) => {
  const info = lstatSync(file, { bigint: true });
  if (!info.isFile() || !info.size) throw new Error('A local thumbnail file is missing.');
  return [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
};

export class ThumbnailService {
  private running?: { project: string; controller: AbortController; done: Promise<void> };
  constructor(private readonly studio: StudioDatabase, private readonly design: DesignService, private readonly media: MediaService,
    private readonly exports: ExportService, private readonly root: string, private readonly bundle: string) {}

  cancel(project: string) { if (this.running?.project === project) this.running.controller.abort(); }
  async close() {
    const operation = this.running;
    operation?.controller.abort();
    await operation?.done;
  }

  private async work<T>(project: string, action: (signal: AbortSignal) => Promise<T>) {
    if (this.running || motionRenderBusy()) throw new Error('Wait for the current local render to finish.');
    const controller = new AbortController();
    let complete!: () => void;
    const done = new Promise<void>((resolve) => { complete = resolve; });
    this.running = { project, controller, done };
    const timer = setTimeout(() => controller.abort(), 120_000);
    try { return await action(controller.signal); }
    catch (error) {
      if (controller.signal.aborted) throw new Error('Thumbnail operation cancelled or timed out.');
      if ((error as NodeJS.ErrnoException)?.code) throw new Error('Could not process the local thumbnail. Check the source and available disk space.');
      throw error;
    } finally { clearTimeout(timer); this.running = undefined; complete(); }
  }

  private row(project: string, id: string) {
    const row = this.studio.db.prepare('SELECT * FROM thumbnail_revisions WHERE project=? AND id=?').get(project, id) as Revision | undefined;
    if (!row) throw new Error('Thumbnail revision is unavailable.');
    return row;
  }

  private logo(project: string) {
    const address = this.design.state(project).manifest.logo;
    if (!address) throw new Error('Import the original Y4 logo in Design Studio.');
    return { address, path: this.design.file(new URL(address).pathname.slice(1).split('/')).path };
  }

  private asset(project: string, id: string) {
    const row = this.studio.db.prepare('SELECT provenance,label FROM thumbnail_assets WHERE project=? AND id=?').get(project, id);
    if (!row) throw new Error('Choose an image from this project.');
    return { path: join(this.root, `${projectId(id)}.jpg`), provenance: JSON.parse(String(row.provenance)) as Provenance };
  }

  provenance(project: string, id: string) {
    const spec = JSON.parse(this.row(project, id).spec) as ThumbnailSpec;
    if (!spec.image) return { kind: 'local graphic' };
    const provenance = this.asset(project, spec.image).provenance;
    const asset = provenance.kind === 'footage' || provenance.kind === 'flow'
      ? this.media.state(project).assets.find(({ id }) => id === provenance.id) : undefined;
    return { ...provenance, ...(asset ? { title: asset.title, source: asset.source, rights: asset.rights,
      licenseAndAttribution: asset.license, synthetic: !!asset.flow } : {}) };
  }

  private artifact(id: string) { return join(this.root, `${projectId(id)}.render.jpg`); }

  private input(project: string, spec: ThumbnailSpec) {
    const script = approvedVersion(this.studio, project);
    if (!script) throw new Error('Approve the current factual script and rights review before rendering thumbnails.');
    const logo = this.logo(project).path;
    const asset = spec.image ? this.asset(project, spec.image) : undefined;
    if (asset?.provenance.kind === 'footage') this.media.approvedSource(project, asset.provenance.id!);
    if (asset?.provenance.kind === 'flow') this.flowImage(project, asset.provenance.id!);
    if (asset?.provenance.kind === 'master' && !this.exports.approvedMasters(project).some(({ id }) => id === asset.provenance.id)) {
      throw new Error('Capture a frame from a master for the current production approval.');
    }
    const key = createHash('sha256').update(JSON.stringify(['thumbnail-v1', script.revision, spec, signature(logo),
      asset ? signature(asset.path) : null])).digest('hex');
    return { key, logo, image: asset?.path };
  }

  private approval(project: string, row: Revision) {
    const input = this.input(project, JSON.parse(row.spec));
    return `${input.key}:${signature(this.artifact(row.id))}`;
  }

  private view(project: string, row: Revision, logo?: string): ThumbnailRevision {
    const spec = JSON.parse(row.spec) as ThumbnailSpec;
    let approved = false;
    if (row.approval) try { approved = row.approval === this.approval(project, row); } catch { /* stale approval */ }
    return { id: row.id, alternative: row.alternative, parent: row.parent, created: row.created, revision: row.revision,
      approved, spec, logo, ...(spec.image ? { image: url('asset', project, spec.image) } : {}),
      ...(row.rendered && lstatSync(this.artifact(row.id), { throwIfNoEntry: false })?.isFile() ? { preview: url('render', project, row.id) } : {}) };
  }

  approved(project: string, id: string, format: Format, destination?: ThumbnailSpec['platform']) {
    const row = this.row(project, id);
    const spec = JSON.parse(row.spec) as ThumbnailSpec;
    if (spec.format !== format || (destination && destination !== spec.platform) || !row.approval || row.approval !== this.approval(project, row)) {
      throw new Error('Approve a current thumbnail for this platform and orientation.');
    }
    return { row, path: this.artifact(id), approval: row.approval };
  }

  approvedList(project: string) {
    return (this.studio.db.prepare(`SELECT * FROM thumbnail_revisions WHERE project=? AND approval IS NOT NULL ORDER BY created DESC LIMIT 80`)
      .all(project) as Revision[]).map((row) => this.view(project, row)).filter(({ approved }) => approved);
  }

  state(project: string): ThumbnailState {
    const brief = this.studio.open(project);
    const script = approvedVersion(this.studio, project);
    let logo: string | undefined;
    try { logo = this.logo(project).address; } catch { /* logo is optional while editing */ }
    const heads = this.studio.db.prepare(`SELECT r.* FROM thumbnail_heads h JOIN thumbnail_revisions r ON h.head=r.id
      WHERE h.project=? ORDER BY r.created DESC`).all(project) as Revision[];
    const history = this.studio.db.prepare('SELECT * FROM thumbnail_revisions WHERE project=? ORDER BY created DESC,rowid DESC LIMIT 100')
      .all(project) as Revision[];
    const favorites = this.studio.db.prepare('SELECT template FROM thumbnail_favorites WHERE project=?').all(project).map(({ template }) => String(template));
    const recent = [...new Set(history.map(({ spec }) => (JSON.parse(spec) as ThumbnailSpec).template))].slice(0, 16);
    const recommended = thumbnailCatalog.find(({ category, id }) => category.toLowerCase().includes(brief.category.toLowerCase()) &&
      !recent.includes(id)) ?? thumbnailCatalog.find(({ id }) => !recent.includes(id))!;
    const storyboard = this.media.state(project);
    return { headline: script ? publicationHeadline(script, false) : '', ready: !!script, logo,
      alternatives: heads.map((row) => this.view(project, row, logo)), history: history.map((row) => this.view(project, row, logo)),
      flowImages: storyboard.assets.filter((asset) => asset.flow && asset.status === 'approved' &&
        asset.rights !== 'unverified' && asset.duration === 0).map(({ id, title }) => ({ id, title })),
      favorites, recent, recommendation: recommended.id, masters: !!this.exports.approvedMasters(project).length,
      assets: this.studio.db.prepare('SELECT id,label FROM thumbnail_assets WHERE project=? ORDER BY rowid DESC LIMIT 100')
        .all(project).map(({ id, label }) => ({ id: String(id), label: String(label), url: url('asset', project, String(id)) })),
      footage: storyboard.assets.filter(({ id }) => storyboard.assignable.includes(id)).map(({ id, title, duration }) => ({ id, title, duration })),
    };
  }

  save(project: string, head: string | null, spec: ThumbnailSpec) {
    const script = approvedVersion(this.studio, project);
    if (!script) throw new Error('Approve the publication script first.');
    if (spec.image) this.asset(project, spec.image);
    const row = head ? this.row(project, head) : null;
    if (row && this.studio.db.prepare('SELECT head FROM thumbnail_heads WHERE project=? AND alternative=?').get(project, row.alternative)?.head !== head) {
      throw new Error('This alternative changed. Reload before saving.');
    }
    const id = randomUUID();
    const alternative = row?.alternative ?? id;
    this.studio.db.exec('BEGIN IMMEDIATE');
    try {
      this.studio.db.prepare('INSERT INTO thumbnail_revisions VALUES (?,?,?,?,?,?,?,NULL,NULL)')
        .run(id, project, alternative, head, script.revision, Date.now(), JSON.stringify(spec));
      this.setHead(project, alternative, id);
      this.studio.db.exec('COMMIT');
    } catch (error) { this.studio.db.exec('ROLLBACK'); throw error; }
    return this.state(project);
  }

  private setHead(project: string, alternative: string, id: string) {
    this.studio.db.prepare(`INSERT INTO thumbnail_heads VALUES (?,?,?) ON CONFLICT(project,alternative)
      DO UPDATE SET head=excluded.head`).run(project, alternative, id);
  }

  head(project: string, id: string, previous: string) {
    const row = this.row(project, id);
    const current = this.row(project, previous);
    if (row.alternative !== current.alternative || this.studio.db.prepare('SELECT head FROM thumbnail_heads WHERE project=? AND alternative=?')
      .get(project, row.alternative)?.head !== previous) throw new Error('Reload the current thumbnail alternative.');
    this.setHead(project, row.alternative, row.id);
    return this.state(project);
  }

  favorite(project: string, id: string, enabled: boolean) {
    if (!thumbnailById.has(id)) throw new Error('Choose a registered thumbnail.');
    this.studio.open(project);
    this.studio.db.prepare(enabled ? 'INSERT OR IGNORE INTO thumbnail_favorites VALUES (?,?)' :
      'DELETE FROM thumbnail_favorites WHERE project=? AND template=?').run(project, id);
    return this.state(project);
  }

  async render(project: string, id: string) {
    const row = this.row(project, id);
    const spec = JSON.parse(row.spec) as ThumbnailSpec;
    if (row.revision !== approvedVersion(this.studio, project)?.revision) throw new Error('Save a new revision for the current script.');
    const before = this.input(project, spec);
    if (row.rendered === before.key && lstatSync(this.artifact(id), { throwIfNoEntry: false })?.isFile()) return this.state(project);
    const fit = thumbnailLayout(spec).layout.fit;
    if (fit.width > fit.availableWidth * 1.07 || fit.height > fit.availableHeight * 1.07) throw new Error('The headline may overflow. Shorten it or reduce the font size.');
    return this.work(project, async (signal) => {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const temporary = join(this.root, `${randomUUID()}.part.jpg`);
      try {
        await renderThumbnail(this.bundle, spec, before.image, before.logo, temporary, signal);
        if ((await stat(temporary)).size > 2 * 1024 * 1024) throw new Error('Rendered thumbnail is larger than 2 MiB.');
        if (this.input(project, spec).key !== before.key) throw new Error('Thumbnail inputs changed during rendering.');
        signal.throwIfAborted();
        await rename(temporary, this.artifact(id));
        this.studio.db.prepare('UPDATE thumbnail_revisions SET rendered=?,approval=NULL WHERE id=?').run(before.key, id);
      } finally { await rm(temporary, { force: true }); }
      return this.state(project);
    });
  }

  approve(project: string, id: string, confirmed: boolean) {
    if (!confirmed) throw new Error('Confirm factual accuracy, rights, readability and the selected platform crop.');
    const row = this.row(project, id);
    const input = this.input(project, JSON.parse(row.spec));
    if (row.rendered !== input.key) throw new Error('Render and review this exact revision first.');
    this.studio.db.prepare('UPDATE thumbnail_revisions SET approval=? WHERE id=?').run(this.approval(project, row), id);
    return this.state(project);
  }

  private flowImage(project: string, id: string) {
    const image = this.media.state(project).assets.find((asset) => asset.id === id && asset.flow && asset.status === 'approved' &&
      asset.rights !== 'unverified' && asset.duration === 0);
    if (!image) throw new Error('Choose an approved Flow image for this project.');
    return this.media.preview(id).path;
  }

  async addAsset(project: string, provenance: Provenance, localFile?: string) {
    this.studio.open(project);
    let source: string;
    let label: string;
    if (provenance.kind === 'file') {
      if (!localFile || !provenance.rights?.trim()) throw new Error('Record the source and permission for the image.');
      const info = await stat(localFile);
      if (!info.isFile() || info.size > 20 * 1024 ** 2 || !/\.(?:png|jpe?g|webp)$/i.test(localFile)) throw new Error('Choose a local JPG, PNG or WebP up to 20 MiB.');
      source = localFile;
      label = 'Imported image';
    } else if (provenance.kind === 'footage') {
      source = this.media.approvedSource(project, provenance.id!);
      label = `Footage frame · ${provenance.seconds}s`;
    } else if (provenance.kind === 'master') {
      const master = this.exports.approvedMasters(project).find(({ id }) => id === provenance.id)
        ?? (provenance.id ? undefined : this.exports.approvedMasters(project)[0]);
      if (!master) throw new Error('Export a currently approved master first.');
      provenance.id = master.id;
      source = join(master.folder, `${provenance.format}.mp4`);
      label = `Master frame · ${provenance.seconds}s`;
    } else {
      source = this.flowImage(project, provenance.id!);
      label = 'Approved Flow illustration';
    }
    return this.work(project, async (signal) => {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const id = randomUUID();
      const destination = join(this.root, `${id}.jpg`);
      try {
        await exec('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-threads', '1', '-protocol_whitelist', 'file,pipe',
          ...((provenance.kind === 'file' || provenance.kind === 'flow') ? [] : ['-ss', String(provenance.seconds)]), '-i', source,
          '-map', '0:v:0', '-vf', 'scale=1600:1600:force_original_aspect_ratio=decrease', '-frames:v', '1', '-q:v', '3', '-threads', '1', destination],
        { signal, timeout: 25_000 });
        if (!(await stat(destination)).size) throw new Error('No frame was captured at that position.');
        signal.throwIfAborted();
        this.studio.db.prepare('INSERT INTO thumbnail_assets VALUES (?,?,?,?)').run(id, project, label, JSON.stringify(provenance));
      } catch (error) { await rm(destination, { force: true }); throw error; }
      return this.state(project);
    });
  }

  file(parts: string[]) {
    if (parts.length !== 3) throw new Error('Invalid thumbnail media.');
    const [kind, rawProject, rawId] = parts;
    const project = projectId(rawProject);
    const id = projectId(rawId);
    if (kind === 'asset') return { path: this.asset(project, id).path, contentType: 'image/jpeg' };
    if (kind === 'render' && this.row(project, id).rendered) return { path: this.artifact(id), contentType: 'image/jpeg' };
    throw new Error('Thumbnail media unavailable.');
  }
}
