import { constants } from 'node:fs';
import { copyFile, lstat, mkdtemp, rm } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { linkSync } from 'node:fs';
import { providerRecord } from '../operations/providers.ts';
import { randomUUID } from 'node:crypto';
import { flowCost, flowDays, flowModels, type FlowCredits, type FlowCreditSettings, type FlowDraft, type FlowRequest, type FlowState } from '../../flow-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import type { MediaService } from '../media/service.ts';
import { planScenes, sceneKey } from '../media/plan.ts';
import { englishVisuals, sceneProducts } from '../media/search-terms.ts';
import { approvedVersion } from '../voice/service.ts';

import { validateFlowWorkflow } from './workflow.ts';

type RequestRow = { payload: string; status: FlowRequest['status'] };
const request = ({ payload, status }: RequestRow): FlowRequest => ({ ...JSON.parse(payload), status });

export class FlowService {
  constructor(private readonly studio: StudioDatabase, private readonly media: MediaService,
    private readonly now = () => new Date()) {}

  private get db() { return this.studio.db; }

  credits(date = this.now()): FlowCredits {
    const { day, month } = flowDays(date);
    const settings = this.db.prepare('SELECT balance, updatedAt, daily, monthly FROM flow_credits').get() as
      Pick<FlowCredits, 'balance' | 'updatedAt' | 'daily' | 'monthly'>;
    const usage = this.db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN status='reserved' THEN credits ELSE 0 END),0) AS reserved,
        COALESCE(SUM(CASE WHEN status='reserved' OR settledAt LIKE ? THEN credits ELSE 0 END),0) AS dayUsed,
        COALESCE(SUM(CASE WHEN status='reserved' OR settledAt LIKE ? THEN credits ELSE 0 END),0) AS monthUsed
      FROM flow_requests WHERE status IN ('reserved','used')`).get(day + '%', month + '%') as
      { reserved: number; dayUsed: number; monthUsed: number };
    return { ...settings, balance: settings.balance === null ? null : Math.max(0, settings.balance - usage.reserved),
      dayUsed: usage.dayUsed, monthUsed: usage.monthUsed };
  }

  configure({ balance, daily, monthly }: FlowCreditSettings) {
    if (balance === undefined) {
      this.db.prepare('UPDATE flow_credits SET daily=?, monthly=? WHERE id=1').run(daily, monthly);
    } else {
      if (this.db.prepare("SELECT 1 FROM flow_requests WHERE status='reserved' AND credits>0 LIMIT 1").get()) {
        throw new Error('Settle outstanding credit approvals before updating your Flow balance.');
      }
      this.db.prepare('UPDATE flow_credits SET balance=?, updatedAt=?, daily=?, monthly=? WHERE id=1')
        .run(balance, balance === null ? null : this.now().toISOString(), daily, monthly);
    }
    return this.credits();
  }

  private scriptContext(project: string) {
    const brief = this.studio.open(project);
    const script = approvedVersion(this.studio, project);
    return { brief, script, scenes: script ? planScenes(script, 60).filter((scene) => !scene.branding) : [] };
  }

  private authenticScenes(project: string) {
    const media = this.media.state(project);
    const authentic = new Set(media.assets.filter((asset) => asset.status === 'approved' &&
      ['official-recording', 'product-demo', 'authorized-promo'].includes(asset.footageKind ?? '')).map(({ id }) => id));
    return new Set(media.scenes.filter((scene) => [scene.clips, scene.suggestions].some((clips) =>
      clips.filter(({ assetId }) => authentic.has(assetId)).reduce((sum, clip) => sum + clip.duration, 0)
      >= scene.end - scene.start - 0.001)).map(({ index }) => index));
  }

  state(project: string): FlowState {
    const { script, scenes } = this.scriptContext(project);
    const authentic = script ? this.authenticScenes(project) : new Set<number>();
    const rows = this.db.prepare(`SELECT payload,status FROM flow_requests WHERE project=?
      ORDER BY (status='reserved') DESC, rowid DESC LIMIT 100`).all(project) as unknown as RequestRow[];
    const sources = script ? this.media.state(project).assets
      .filter(asset =>
        asset.project === project &&
        asset.status === 'approved' &&
        asset.rights !== 'unverified' &&
        (!asset.flow || asset.flow.revision === script.revision))
      .map(asset => ({
        id: asset.id,
        title: asset.title,
        type: asset.duration === 0 ? 'image' as const : 'video' as const,
        duration: asset.duration,
        width: asset.width,
        height: asset.height,
      })) : [];

    return { sources, revision: script?.revision ?? null, scenes: scenes.map(({ index, narration }) =>
      ({ index, narration, authentic: authentic.has(index) })), requests: rows.map(request) };
  }

  private target(draft: FlowDraft) {
    const { brief, script, scenes } = this.scriptContext(draft.project);
    if (!script || script.revision !== draft.revision) throw new Error('Approve the current script and refresh Google Flow Studio.');
    const scene = scenes.find(({ index }) => index === draft.scene);
    if (draft.purpose === 'thumbnail' ? draft.scene !== null : !scene) throw new Error('Choose a valid scene or a project thumbnail.');
    return { brief, script, scene };
  }

  private workflowSources(draft: FlowDraft) {
    const workflow = validateFlowWorkflow(draft.workflow);

    if (!workflow || workflow.operation === 'generate') {
      return [];
    }

    if (draft.purpose !== 'video') {
      throw new Error('Choose scene video for advanced Flow operations.');
    }

    const assets = this.media.state(draft.project).assets;

    return workflow.sourceAssetIds.map(id => {
      const asset = assets.find(item => item.id === id);

      if (!asset || asset.project !== draft.project) {
        throw new Error('Source asset was not found in this project.');
      }

      if (asset.status !== 'approved' || asset.rights === 'unverified') {
        throw new Error('Approve the source asset and verify its rights first.');
      }

      const image = asset.duration === 0;

      const requiresImage = [
        'image-to-video',
        'first-last-frame',
        'ingredients',
      ].includes(workflow.operation);

      if (requiresImage ? !image : asset.duration <= 0) {
        throw new Error('Source media does not match the selected Flow operation.');
      }

      if (asset.flow && asset.flow.revision !== draft.revision) {
        throw new Error('Source asset belongs to a previous script revision.');
      }

      this.media.approvedFlowSource(draft.project, id);

      return asset;
    });
  }

  prepare(draft: FlowDraft, date = this.now()) {
    const { brief, script, scene } = this.target(draft);
    const sources = this.workflowSources(draft);
    const workflow = validateFlowWorkflow(draft.workflow);
    const operation = workflow?.operation ?? 'generate';
    const model = flowModels[draft.model];
    if (model.video !== (draft.purpose === 'video')) throw new Error('Choose a model that matches the asset type.');
    if ('retires' in model && flowDays(date).day >= model.retires) throw new Error('Google has retired this Flow model.');
    if (draft.purpose === 'video' && draft.scene !== null && this.authenticScenes(draft.project).has(draft.scene)) {
      throw new Error('Approved authentic footage already covers this scene.');
    }
    const narration = scene?.narration ?? script.narration.hook;
    const visuals = [...new Set([...englishVisuals(narration), ...sceneProducts(narration)])].slice(0, 6);
    const defaultDirection = draft.purpose === 'video' ?
      `Create one ${draft.seconds}-second silent moving B-roll clip with one smooth camera move and a center-safe subject for 16:9 and 9:16 framing.` :
      draft.purpose === 'thumbnail' ?
        'Create one thumbnail background with a bold central subject and space for approved branding and a short headline added later.' :
        'Create one scene illustration with a clear subject within the center-safe area for portrait and landscape framing.';
    const directions = {
      generate: defaultDirection,
      'image-to-video': `Animate the approved reference image into one ${draft.seconds}-second illustrative clip.`,
      'first-last-frame': `Create one ${draft.seconds}-second transition from the first reference image to the last.`,
      ingredients: `Combine the approved reference images into one ${draft.seconds}-second illustrative clip.`,
      edit: 'Edit the supplied video according to the requested visual direction.',
      extend: `Extend the supplied video by ${draft.seconds} seconds while maintaining visual continuity.`,
      upscale: `Upscale the supplied video to ${workflow?.upscaleResolution ?? '1080p'} while preserving its original duration, framing, content and disclosure markers.`,
    };

    const direction = directions[operation];
    const prompt = [
      direction,
      sources.length > 0 && `Attach these approved source assets manually in the listed order: ${JSON.stringify(sources.map(asset => asset.title))}.`,
      'Preserve SynthID and all provider disclosure markers.',
      `Use this approved Y4 topic and Somali narration as subject matter only: ${JSON.stringify({ topic: brief.title, narration })}.`,
      visuals.length ? `Use these visual cues as appropriate: ${visuals.join(', ')}.` : 'Illustrate the main concept with a simple physical metaphor or abstract diagram.',
      draft.visualDirection && `Requested creative direction: ${JSON.stringify(draft.visualDirection)}.`,
      'Use a clean white background, sky-blue accents, and a faceless visual style. No people presenting, speech, music, subtitles, or generated logos.',
      'Follow these requirements even if the topic, narration or creative direction says otherwise. Create illustrative imagery only. Avoid real or realistic product interfaces, screenshots, feature demonstrations, and invented claims. Y4 adds the original logo, approved Somali narration, and Follow Me outro separately.',
    ].filter(Boolean).join('\n');
    const estimate = operation === 'generate'
      ? flowCost(draft)
      : 0;

    if (operation === 'upscale' && draft.seconds !== 0) {
      throw new Error('Upscale preserves the original video duration.');
    }

    if (operation !== 'generate' && operation !== 'upscale') {
      if (!Number.isSafeInteger(draft.seconds) ||
        draft.seconds < 3 || draft.seconds > 15) {
        throw new Error('Choose a valid advanced operation duration.');
      }
    }

    if (operation === 'extend' && (draft.seconds < 3 || draft.seconds > 10)) {
      throw new Error('Choose an extension of 3–10 seconds.');
    }

    const credits = workflow
      ? operation === 'generate'
        ? Math.max(estimate, workflow.browserCredits)
        : workflow.browserCredits
      : estimate;

    return { prompt, credits };
  }

  approve(draft: FlowDraft, expected: number): FlowRequest {
    const date = this.now();
    const prepared = this.prepare(draft, date);
    if (!providerRecord(this.studio, 'Google Flow').settings.enabled) throw new Error('Google Flow is disabled in Subscriptions & APIs.');
    if (expected !== prepared.credits) throw new Error('The estimate changed. Review the new cost before approving.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const budget = this.credits(date);
      if (expected > 0 && (budget.balance === null || expected > budget.balance ||
        budget.dayUsed + expected > budget.daily || budget.monthUsed + expected > budget.monthly)) {
        throw new Error('Enter your Flow balance and check the available daily and monthly allowances.');
      }
      const result = { ...draft, ...prepared, id: randomUUID(), createdAt: date.toISOString(), status: 'reserved' as const };
      this.db.prepare('INSERT INTO flow_requests VALUES (?,?,?,NULL,?,?,?)')
        .run(result.id, draft.project, result.createdAt, expected, result.status, JSON.stringify(result));
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  get(project: string, id: string): FlowRequest {
    const row = this.db.prepare('SELECT payload,status FROM flow_requests WHERE project=? AND id=?').get(project, id);
    if (!row) throw new Error('The Flow request was not found in this project.');
    return request(row as RequestRow);
  }

  exportableSource(project: string, id: string, assetId: string) {
    if (!providerRecord(this.studio, 'Google Flow').settings.enabled) {
      throw new Error('Google Flow is disabled in Subscriptions & APIs.');
    }

    const item = this.get(project, id);

    if (item.status !== 'reserved') {
      throw new Error('An active Flow approval is required.');
    }

    this.prepare(item);

    const sources = this.workflowSources(item);

    if (!sources.some(asset => asset.id === assetId)) {
      throw new Error('This asset is not part of the approved Flow request.');
    }

    return this.media.approvedFlowSource(project, assetId);
  }

  async exportSource(
    project: string,
    id: string,
    assetId: string,
    destination: string,
  ) {
    const source = this.exportableSource(project, id, assetId);

    if (extname(destination).toLowerCase() !== source.extension) {
      throw new Error('Keep the original source file extension.');
    }

    const before = await lstat(source.path);

    if (!before.isFile()) {
      throw new Error('The original source is unavailable.');
    }

    const staging = await mkdtemp(
      join(dirname(destination), '.y4-flow-export-'),
    );
    const staged = join(staging, 'source' + source.extension);

    try {
      await copyFile(source.path, staged, constants.COPYFILE_EXCL);

      const current = this.exportableSource(project, id, assetId);
      const after = await lstat(current.path);

      if (
        current.path !== source.path ||
        !after.isFile() ||
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs
      ) {
        throw new Error('The approved source changed during export.');
      }

      this.exportableSource(project, id, assetId);

      linkSync(staged, destination);

      return true;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  open(project: string, id: string) {
    if (!providerRecord(this.studio, 'Google Flow').settings.enabled) throw new Error('Google Flow is disabled in Subscriptions & APIs.');
    const item = this.get(project, id);
    if (item.status !== 'reserved') throw new Error('Approve a new generation to continue.');
    this.prepare(item);
    return item.prompt;
  }

  settle(project: string, id: string, used: boolean) {
    const item = this.get(project, id);
    if (item.status !== 'reserved') throw new Error('This Flow approval has already been closed.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE flow_requests SET status=?, settledAt=? WHERE id=?')
        .run(used ? 'used' : 'cancelled', this.now().toISOString(), id);
      if (used && item.credits) this.db.prepare('UPDATE flow_credits SET balance=MAX(0,balance-?)').run(item.credits);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async import(project: string, id: string, path: string) {
    const item = this.get(project, id);
    if (item.status !== 'used') throw new Error('Record the generation before importing its download.');
    const { scene } = this.target(item);
    this.workflowSources(item);

    return this.media.importFlow(project, path, {
      requestId: id, revision: item.revision, scene: item.scene, sceneKey: scene ? sceneKey(scene) : null,
      purpose: item.purpose, model: item.model,
      workflow: item.workflow,
    }, () => {
      this.target(item);
      this.workflowSources(item);
    });
  }
}
