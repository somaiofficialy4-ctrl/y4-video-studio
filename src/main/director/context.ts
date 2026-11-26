import { evidenceText } from '../../research-relevance.ts';
import { catalog } from '../../design/catalog.ts';
import { projectTemplate } from '../../design/segments.ts';
import { narrationTimingIssue } from '../../design/timing.ts';
import { approvedVersion } from '../content/preview.ts';
import type { StudioDatabase } from '../database.ts';
import type { DesignService } from '../design/service.ts';
import type { MediaService } from '../media/service.ts';
import type { TimelineService } from '../timeline/service.ts';
import type { VoiceService } from '../voice/service.ts';
import { ResearchData } from '../research/data.ts';
import type { DirectorService } from './service.ts';

export function productionContext(db: StudioDatabase, services: {
  voice: Pick<VoiceService, 'state'>; media: Pick<MediaService, 'state'>;
  timeline: Pick<TimelineService, 'state'>; design: Pick<DesignService, 'state'>;
  director: Pick<DirectorService, 'state'>;
}, project: string) {
  db.open(project);
  const latest = new ResearchData(db.db).latest(project);
  const approved = approvedVersion(db, project);
  const voice = services.voice.state(project);
  const media = services.media.state(project);
  const timeline = services.timeline.state(project);
  const design = services.design.state(project);
  const director = services.director.state(project);
  const accepted = voice.versions.find((take) => take.status === 'approved' && take.scriptRevision === latest?.revision && !take.outdated);
  const name = (id: string) => catalog.find((entry) => entry.id === id)?.name ?? id;
  return {
    script: latest ? { revision: latest.revision, savedStatus: latest.state, approvedForProduction: !!approved,
      imported: !!latest.imported, language: latest.imported?.language, approvedHeadline: approved ? design.manifest.title : undefined,
      approvedNarrationExcerpts: approved ? Object.fromEntries(Object.entries(approved.narration)
        .map(([section, text]) => [section, evidenceText(text).slice(0, 200)])) : undefined } : null,
    narration: { accepted: accepted ? { seconds: accepted.duration, provider: accepted.provider, voice: accepted.voice } : null,
      acceptedForCurrentStoryboardSeconds: media.voiceDuration, savedTakes: voice.versions.length },
    storyboard: { sceneCount: media.scenes.length, scenes: media.scenes.slice(0, 12).map(({ index, clips, covered, mode, branding }) =>
      ({ scene: index + 1, assignedClips: clips.length, coveredSeconds: covered, mode, branding: !!branding })) },
    footage: { saved: media.assets.length, approved: media.assets.filter(({ status }) => status === 'approved').length,
      availableForStoryboard: media.assignable.length },
    timeline: { revision: timeline.version, epoch: timeline.epoch, sceneCount: timeline.content?.scenes.length ?? 0,
      canUndo: timeline.canUndo, canRedo: timeline.canRedo, storyboardChanged: timeline.storyboardChanged,
      overrides: timeline.content?.scenes.filter(({ template, typography }) => !!template || !!typography).slice(0, 12)
        .map(({ index, template, typography }) => ({ scene: index + 1, template: template && name(template), typography: typography?.design })) ?? [] },
    design: { revision: design.revision, approval: design.approval, template: name(projectTemplate(design)),
      typography: design.settings.typography?.design, originalLogoAvailable: !!design.manifest.logo, draftPreview: !!design.draftPreview },
    approvals: { directorPlan: director?.status ?? null, reviewedOrientations: director?.reviewed ?? [],
      finalCurrent: director?.finalCurrent ?? false },
    productionBlockers: [...new Set([narrationTimingIssue(accepted?.duration ?? media.voiceDuration), ...design.issues,
      ...timeline.issues.map(({ message }) => message), ...(director?.issues ?? [])].filter(Boolean))].slice(0, 18).map((issue) => issue!.slice(0, 300)),
  };
}
