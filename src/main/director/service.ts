import { reportEvidence, sourceRelevance } from '../../research-relevance.ts';
import { readImportReview } from '../content/review.ts';
import { readClaims } from '../content/claims.ts';
import { matchingGeminiSettings } from '../../voice-contracts.ts';
import type { VoiceService } from '../voice/service.ts';
import { catalog, type TemplateId } from '../../design/catalog.ts';
import type { DirectorAction, DirectorChange, DirectorPlan, DirectorSource, DirectorStage, DirectorStatus } from '../../director-contracts.ts';
import { fps, type Format, type QualityFinding } from '../../design/contracts.ts';
import { narrationTimingIssue } from '../../design/timing.ts';
import { AiData } from '../ai-data.ts';
import { ResearchData } from '../research/data.ts';
import { approvedVersion } from '../content/preview.ts';
import type { StudioDatabase } from '../database.ts';
import type { DesignService } from '../design/service.ts';
import type { MediaService } from '../media/service.ts';
import type { TimelineService } from '../timeline/service.ts';
import { digest, proposeLooks } from './looks.ts';

interface Saved {
  source: DirectorSource;
  language: DirectorPlan['language'];
  focus?: DirectorStage;
  focusScene?: number;
  history?: { at: number; kind: Format | 'final'; fingerprint: string; findings?: QualityFinding[] }[];
  format: Format;
  status: DirectorStatus;
  reviewed: Partial<Record<Format, string>>;
  final?: string;
  factual?: string;
  editorialEvidence?: { revision: number; urls: string[] };
  editorialHistory?: { revision: number; at: number }[];
  localError?: string;
  activity?: DirectorPlan['activity'];
  voiceAttempt?: number;
  pending?: DirectorAction | 'voice';
}
type Row = { revision: number; payload: string };
const topics: [DirectorStage, RegExp][] = [
  ['preview', /preview|muuqaal.{0,12}eeg|horudhac/i], ['look', /design|font|typography|naqshad|faraha/i],
  ['footage', /footage|clips?|muuqaall?o/i], ['narration', /voice|narration|cod|akhris/i],
  ['script', /script|research|facts?|qoraal|xaqiiq|baaritaan/i], ['timeline', /timeline|waqti/i],
  ['storyboard', /storyboard|muuqaal-qorshe/i], ['topic', /topic|mawduuc/i],
];

export class DirectorService {
  private readonly memory: AiData;
  constructor(private readonly studio: StudioDatabase, private readonly design: DesignService,
    private readonly media: MediaService, private readonly timeline: TimelineService, private readonly voice?: VoiceService) {
    this.memory = new AiData(studio.db, false);
    studio.db.prepare(`UPDATE director_plans SET revision=revision+1,
      payload=CASE
        WHEN json_extract(payload,'$.pending') = 'voice'
        THEN json_remove(
          json_set(payload,'$.status','interrupted',
            '$.localError','Narration was interrupted. Resume and explicitly approve a new request.'),
          '$.pending','$.voiceAttempt')
        ELSE json_remove(json_set(payload,'$.status','interrupted'),'$.pending')
      END
      WHERE json_type(payload,'$.pending') IS NOT NULL`).run();
  }

  private row(project: string) {
    this.studio.open(project);
    const row = this.studio.db.prepare('SELECT revision,payload FROM director_plans WHERE project=?').get(project) as Row | undefined;
    return row ? { revision: row.revision, saved: JSON.parse(row.payload) as Saved } : null;
  }

  private write(project: string, revision: number, saved: Saved) {
    const payload = JSON.stringify(saved);
    const changed = revision === 0
      ? this.studio.db.prepare('INSERT OR IGNORE INTO director_plans VALUES (?,1,?)').run(project, payload).changes
      : this.studio.db.prepare('UPDATE director_plans SET revision=revision+1,payload=? WHERE project=? AND revision=?')
        .run(payload, project, revision).changes;
    if (!changed) throw new Error('The production plan changed. Reload it before continuing.');
  }

  private inspect(project: string, saved: Saved, revision: number) {
    const script = approvedVersion(this.studio, project);
    const scriptCitations = Object.values(script?.citations ?? {}).flat();
    const editorialCitations = saved.editorialEvidence?.revision === script?.revision ? saved.editorialEvidence?.urls ?? [] : [];
    const citations = [...new Set([...scriptCitations, ...editorialCitations])].sort();
    const research = new ResearchData(this.studio.db).reports(project);
    const claims = script && !script.imported && citations.length ? research
      .flatMap((report) => report.claims.filter(({ sourceUrl }) => !!sourceUrl && citations.includes(sourceUrl))
        .map(({ text, sourceUrl, status }) => [report.id, text, sourceUrl, status] as const)) : [];
    const sourcesReviewed = citations.every((url) => {
      const relevant = claims.filter((claim) => claim[2] === url);
      return relevant.length > 0 && relevant.every((claim) => claim[3] === 'user-verified');
    });
    const claimChecks = script ? readClaims(this.studio, project, script) : [];
    const claimsReviewed = claimChecks.every((claim) =>
      claim.excluded
        ? Boolean(claim.note.trim())
        : claim.status === 'verified' &&
          claim.supporting.length > 0 &&
          claim.supporting.every((url) => claim.sources.some((source) =>
            source.url === url && Boolean(source.excerpt.trim()))));
    const sourceEvidence = research.flatMap((report) => report.sources
      .filter(({ url }) => citations.includes(url))
      .map((source) => ({ report: report.id, source })));
    const factKey = script && digest([script.revision, citations, claims,
      claimChecks, sourceEvidence,
      script.imported ? readImportReview(this.studio, project, script) : null]);
    const factsReady = !!script && (!!script.imported || (sourcesReviewed && claimsReviewed && saved.factual === factKey));
    const design = this.design.state(project);
    const media = this.media.state(project);
    const timeline = this.timeline.state(project);
    const voiceState = this.voice?.state(project);
    const selectedVoiceReady = voiceState?.provider === 'edge' ||
      matchingGeminiSettings(voiceState?.preferredGemini, voiceState?.geminiSettings);
    const voiceCandidate = selectedVoiceReady && !!script && saved.voiceAttempt !== script.revision && factsReady && voiceState?.approved?.revision === script.revision &&
      !voiceState.busy && !voiceState.versions.some((item) => item.scriptRevision === script.revision && item.status !== 'rejected')
      ? { provider: voiceState.provider,
        token: digest([project, revision, script.revision, voiceState.provider, voiceState.preferredGemini, voiceState.rate, factKey]) } : undefined;
    const durationIssue = narrationTimingIssue(media.voiceDuration);
    const footage = media.scenes.length > 0 && media.scenes.every((scene) => scene.branding ||
      scene.clips.length > 0 && scene.covered + 1 / fps >= scene.end - scene.start);
    const timelineReady = !!timeline.content && !timeline.storyboardChanged && !timeline.issues.length;
    const choices = this.design.gallery();
    const notes = this.memory.memories().filter((note) => note.enabled && note.approved && note.projectId === project && note.topic === 'Visuals');
    const rejected = notes.flatMap(({ text }) => text.startsWith('Rejected template ') ? [text.slice(18)] : []);
    const accepted = notes.flatMap(({ text }) => text.startsWith('Preferred template ') ? [text.slice(19)] : []);
    const draftTimeline = !!timeline.content && !timeline.issues.some(({ code }) => code === 'source' || code === 'narration');
    const proposedLooks = draftTimeline ? proposeLooks(timeline, design, saved.format, [...choices.favorites, ...accepted.filter((id): id is TemplateId => catalog.some((entry) => entry.id === id))], choices.recent, rejected) : [];
    const looks = saved.focusScene === undefined ? proposedLooks : proposedLooks.filter(({ scene }) => scene === saved.focusScene);
    const workflow = this.studio.db.prepare("SELECT json_extract(state,'$.mode') AS mode,json_extract(state,'$.automaticStarted') AS started FROM project_workflows WHERE project=?").get(project);
    const automatic = workflow?.mode === 'Automatic' && workflow.started === 1;
    const action: DirectorAction | undefined = !media.scenes.length && script && media.voice && (automatic || (factsReady && !durationIssue))
      ? 'storyboard'
      : automatic && !timeline.canRedo && timeline.canImport && !timeline.content ? 'timeline'
      : automatic && !timeline.canRedo && timeline.canReconcile ? 'reconcile'
      : automatic && !timeline.canRedo && draftTimeline && looks.length ? 'look'
      : (automatic && timeline.canRedo) || !factsReady || durationIssue || !footage ? undefined
      : !timeline.content ? 'timeline' : timelineReady && looks.length ? 'look' : undefined;
    // The approval is bound to the already-approved production revision and validated source set.
    let fingerprint: string | undefined;
    if (factsReady && timelineReady && design.approval === 'approved' && !design.draftPreview) {
      try { fingerprint = this.design.productionReviewInputs(project, design.revision).fingerprint; } catch { /* Report design blockers below. */ }
    }
    const renderFingerprint = fingerprint;
    if (fingerprint) fingerprint = digest([fingerprint, factKey]);
    const reviewed = (['landscape', 'portrait'] as const).filter((format) => fingerprint && saved.reviewed[format] === fingerprint);
    const ready = !!fingerprint;
    const finalCurrent = ready && saved.final === fingerprint;
    const productionStages = [true, research.some((report) => report.sources.length > 0), !!script,
      !!media.voice && !durationIssue, !!media.scenes.length, footage, design.approval === 'approved' && !design.draftPreview,
      timelineReady, finalCurrent];
    const plan: DirectorPlan = {
      editorial: script ? { revision: script.revision, approved: factsReady, history: saved.editorialHistory ?? [],
        attachedSources: editorialCitations, acceptsEvidence: !script.imported,
        sources: citations.map((url) => ({ url, checked: claims.some((claim) => claim[2] === url) &&
          claims.filter((claim) => claim[2] === url).every((claim) => claim[3] === 'user-verified') })) } : undefined,
      localError: saved.localError,
      activity: saved.activity,
      progress: {
        completed: productionStages.filter(Boolean).length,
        total: productionStages.length,
        active: saved.pending ?? (voiceState?.busy ? 'voice' : undefined),
        blockers: [],
      },
      project, revision, source: saved.source, language: saved.language, focus: saved.focus, focusScene: saved.focusScene, format: saved.format,
      status: saved.status === 'approved' && !finalCurrent ? 'paused' : saved.status,
      reviewed, finalCurrent, history: (saved.history ?? []).map(({ at, kind, fingerprint: savedFingerprint, findings }) =>
        ({ at, kind, findings, current: savedFingerprint === fingerprint })), running: !!saved.pending, ...(voiceCandidate ? { voice: voiceCandidate } : {}), issues: [...new Set([...design.issues, ...timeline.issues.map(({ message }) => message),
        ...(timeline.storyboardChanged ? ['Review the Storyboard changes in Timeline Editor before reimporting.'] : [])])],
      steps: [
        { stage: 'topic', ready: true, detail: this.studio.open(project).title },
        { stage: 'script', ready: factsReady, detail: factsReady ? `Approved script revision ${script!.revision} · ${design.manifest.title}` :
          'Review the Somali script, factual claims and source rights in Research Center or Content Import.' },
        { stage: 'narration', ready: !durationIssue && !!media.voice, detail: durationIssue ? (voiceState?.versions.some((item) => !item.outdated && item.status === 'preview')
          ? 'Review the prepared narration take in Voice Studio.' : durationIssue) : 'Accepted narration is within the production duration range.' },
        { stage: 'storyboard', ready: !!media.scenes.length, detail: media.scenes.length ? `${media.scenes.length} storyboard scenes` : 'Propose scenes from the accepted narration.' },
        { stage: 'footage', ready: footage, detail: footage ? 'Storyboard has approved moving footage coverage.' : 'Find, verify rights and assign relevant moving footage in Storyboard.' },
        { stage: 'timeline', ready: timelineReady, detail: timelineReady ? `Timeline revision ${timeline.version}` : timeline.content ? 'Draft timeline saved. Review footage and timing in Timeline Editor.' : 'Create a draft timeline from the accepted narration and storyboard.' },
        { stage: 'look', ready: timelineReady && !looks.length, detail: looks.length ? `${looks.length} scene look proposals` : 'Project and scene overrides are retained.' },
        { stage: 'design', ready, detail: ready ? 'Current design and production inputs are approved.' : 'Review the current design, original logo and production blockers.' },
        { stage: 'preview', ready: reviewed.length === 2, detail: `${reviewed.length}/2 orientations reviewed for the current revision.` },
      ],
      ...(script && !script.imported && sourcesReviewed && claimsReviewed && !factsReady ? { factToken: digest([project, revision, factKey]), factMode: citations.length || claimChecks.some((claim) => !claim.excluded) ? 'cited' as const : 'no-claims' as const } : {}),
      ...(ready && fingerprint ? { reviewToken: digest([revision, fingerprint]) } : {}),
      ...(action ? { next: { action, token: digest([revision, action, script?.revision, media.voice, media.scenes, timeline.epoch, design.revision, looks]),
        ...(action === 'look' ? { looks } : {}) } } : {}),
    };
    plan.issues = plan.issues.filter((issue) => Boolean(issue?.trim()));
    plan.progress.blockers = plan.steps.filter((step) => !step.ready).map(({ detail }) => detail).filter((detail) => Boolean(detail?.trim()));
    return { plan, fingerprint, renderFingerprint, factKey, timeline };
  }

  advanceAutomatic(): void {
    for (const [project, workflow] of Object.entries(this.studio.workflows())) {
      if (workflow.mode !== 'Automatic' || !workflow.automaticStarted || workflow.paused || workflow.archived) continue;
      const row = this.row(project);
      if (!row || row.saved.status !== 'active' || row.saved.pending) continue;
      try {
        const plan = this.inspect(project, row.saved, row.revision).plan;
        if (!plan.next) continue;
        this.change(project, row.revision, 'apply', plan.next.token);
      } catch {
        const latest = this.row(project);
        if (latest?.saved.status === 'active') {
          latest.saved.status = 'interrupted';
          latest.saved.localError = 'Local production stopped. Review the project inputs before retrying.';
          this.write(project, latest.revision, latest.saved);
        }
      }
      return;
    }
  }

  attachEditorialEvidence(project: string, scriptRevision: number, urls: string[]) {
    const row = this.row(project);
    const script = approvedVersion(this.studio, project);
    if (!row || !script || script.imported || script.revision !== scriptRevision) {
      throw new Error('Reopen editorial review for the current approved standalone script.');
    }
    if (row.saved.pending) throw new Error('Wait for the active Director operation.');
    const reports = new ResearchData(this.studio.db).reports(project);
    const title = this.studio.open(project).title;
    const candidates = new Set(reports.flatMap((report) => reportEvidence(report)
      .filter((source) => sourceRelevance(title, source) !== null && report.claims.some((claim) =>
        claim.sourceUrl === source.url && claim.status === 'user-verified')).map(({ url }) => url)));
    if (urls.some((url) => !candidates.has(url))) throw new Error('Choose relevant project sources with claims you checked.');
    const previous = row.saved.editorialEvidence?.revision === scriptRevision ? row.saved.editorialEvidence.urls : [];
    const next = [...new Set(urls)].sort();
    if (JSON.stringify(previous) === JSON.stringify(next)) return this.state(project)!;
    row.saved.editorialEvidence = { revision: scriptRevision, urls: next };
    delete row.saved.factual;
    this.write(project, row.revision, row.saved);
    return this.state(project)!;
  }

  exportApproval(project: string) {
    const row = this.row(project);
    if (row) {
      const { plan, fingerprint } = this.inspect(project, row.saved, row.revision);
      if (fingerprint && plan.finalCurrent && plan.reviewed.length === 2) return fingerprint;
      const blocker = plan.steps.find(({ stage, ready }) =>
        !ready && (stage === 'script' || stage === 'narration' || stage === 'timeline'));
      if (blocker) throw new Error(blocker.detail);
      if (plan.issues.length) throw new Error(plan.issues[0]);
      if (!fingerprint) throw new Error('Approve the current design in Design Studio.');
    }
    throw new Error('Complete both orientation reviews and approve production in Video Preview.');
  }

  state(project: string) {
    const row = this.row(project);
    return row ? this.inspect(project, row.saved, row.revision).plan : null;
  }

  propose(project: string, revision: number, source: DirectorSource, request: string, format: Format) {
    const previous = this.row(project);
    if (previous?.saved.pending) throw new Error('Wait for or cancel the current Director operation.');
    const language = /\b(waxaan|mawduuc|qoraal|naqshad|beddel|muuqaal|fadlan|cod|samee|xaqiiq)\b/i.test(request) ? 'Somali' : 'English';
    const focus = topics.find(([, rule]) => rule.test(request))?.[0];
    const sceneMatch = /\b(?:scene|muuqaalka)\s+(\d{1,2})\b/i.exec(request);
    const focusScene = sceneMatch && +sceneMatch[1] > 0 ? +sceneMatch[1] - 1 : undefined;
    this.write(project, revision, { source, language, format, focus, focusScene, history: previous?.saved.history, status: 'proposed', reviewed: previous?.saved.reviewed ?? {},
      factual: previous?.saved.factual, editorialEvidence: previous?.saved.editorialEvidence, editorialHistory: previous?.saved.editorialHistory, activity: previous?.saved.activity, voiceAttempt: previous?.saved.voiceAttempt });
    return this.state(project)!;
  }

  change(project: string, revision: number, change: DirectorChange, token?: string, format?: Format) {
    const row = this.row(project);
    if (!row || row.revision !== revision) throw new Error('The production plan changed. Reload it before continuing.');
    const saved = row.saved;
    const { plan, fingerprint, renderFingerprint, factKey, timeline } = this.inspect(project, saved, revision);
    if (saved.pending) {
      if (change !== 'cancel' || saved.pending !== 'voice') throw new Error('Wait for the current Director operation.');
      delete saved.pending;
      delete saved.voiceAttempt;
      saved.status = 'cancelled';
      this.write(project, revision, saved);
      this.voice?.cancel(project);
      return this.state(project)!;
    }
    if (change === 'approve' && saved.status === 'proposed') saved.status = 'active';
    else if (change === 'pause' && saved.status === 'active') saved.status = 'paused';
    else if (change === 'resume' && ['paused', 'interrupted'].includes(plan.status)) {
      saved.status = 'active';
      delete saved.localError;
    }
    else if (change === 'cancel' && ['proposed', 'active', 'paused', 'interrupted'].includes(saved.status)) saved.status = 'cancelled';
    else if (change === 'confirm-facts' && ['active', 'paused'].includes(saved.status) && factKey && token && token === plan.factToken && plan.editorial) {
      saved.factual = factKey;
      saved.editorialHistory = [...(saved.editorialHistory ?? []), { revision: plan.editorial.revision, at: Date.now() }].slice(-100);
    }
    else if (change === 'review' && renderFingerprint && saved.status === 'active' && fingerprint && format && token === plan.reviewToken &&
      this.design.hasReviewRender(project, format, renderFingerprint)) {
      saved.reviewed[format] = fingerprint;
      saved.history = [...(saved.history ?? []), { at: Date.now(), kind: format, fingerprint,
        findings: this.design.reviewFindings?.(project, format, renderFingerprint) ?? [] }].slice(-100);
    }
    else if (change === 'finalize' && saved.status === 'active' && fingerprint && plan.reviewed.length === 2 && token === plan.reviewToken) {
      saved.history = [...(saved.history ?? []), { at: Date.now(), kind: 'final' as const, fingerprint }].slice(-100);
      saved.final = fingerprint;
      saved.status = 'approved';
    } else if (change === 'apply' && saved.status === 'active' && plan.next && token === plan.next.token) {
      saved.pending = plan.next.action;
      this.write(project, revision++, saved);
      try {
        if (plan.next.action === 'storyboard') this.media.plan(project);
        else if (plan.next.action === 'timeline') this.timeline.change(project, timeline.epoch, 'import');
        else if (plan.next.action === 'reconcile') this.timeline.change(project, timeline.epoch, 'reconcile');
        else this.timeline.change(project, timeline.epoch, { kind: 'director-look', looks: plan.next.looks! });
      } catch (error) {
        delete saved.pending;
        saved.status = 'interrupted';
        saved.activity = [...(saved.activity ?? []), { action: plan.next.action, at: Date.now(), status: 'failed' as const }].slice(-24);
        saved.localError = 'The local ' + plan.next.action + ' step failed. Review its inputs and retry.';
        this.write(project, revision, saved);
        throw error;
      }
      delete saved.pending;
      saved.activity = [...(saved.activity ?? []), { action: plan.next.action, at: Date.now(), status: 'completed' as const }].slice(-24);
    } else throw new Error('Review and approve the current step before continuing.');
    this.write(project, revision, saved);
    return this.state(project)!;
  }

  async generateVoice(project: string, revision: number, token: string) {
    const row = this.row(project);
    if (!row || row.revision !== revision || row.saved.status !== 'active' || row.saved.pending || !this.voice) {
      throw new Error('Approve the current production plan before generating narration.');
    }
    const proposed = this.inspect(project, row.saved, revision).plan.voice;
    const script = approvedVersion(this.studio, project);
    if (!script || !proposed || proposed.token !== token) throw new Error('Review the current narration request.');
    row.saved.pending = 'voice';
    row.saved.voiceAttempt = script.revision;
    this.write(project, revision, row.saved);
    try {
      await this.voice.generateSelected({ project, scriptRevision: script.revision, provider: proposed.provider, confirmed: true, forceReview: true });
    } catch (error) {
      if (this.row(project)?.revision === revision + 1) {
        delete row.saved.pending;
        delete row.saved.voiceAttempt;
        row.saved.status = 'interrupted';
        row.saved.localError =
          'Narration generation failed. Resume and explicitly approve a new request.';
        this.write(project, revision + 1, row.saved);
      }
      throw error;
    }
    if (this.row(project)?.revision === revision + 1) {
      delete row.saved.pending;
      this.write(project, revision + 1, row.saved);
    }
    return this.state(project)!;
  }

  feedback(project: string, revision: number, token: string, accepted: boolean) {
    const row = this.row(project);
    if (!row || row.revision !== revision) throw new Error('Reload the current plan.');
    const next = this.inspect(project, row.saved, revision).plan.next;
    if (next?.token !== token || !next.looks) throw new Error('Review the current scene recommendations.');
    const prior = this.memory.memories();
    for (const id of new Set(next.looks.flatMap(({ template }) => template ? [template] : []))) {
      const text = `${accepted ? 'Preferred' : 'Rejected'} template ${id}`;
      const existing = prior.find((note) => note.projectId === project && note.topic === 'Visuals' &&
        (note.text === 'Preferred template ' + id || note.text === 'Rejected template ' + id));
      if (existing?.text !== text) this.memory.saveMemory({
        id: existing?.id, projectId: project, topic: 'Visuals', text, approved: true, enabled: true,
      });
    }
    return this.state(project)!;
  }
}
