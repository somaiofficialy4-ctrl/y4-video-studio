import { Assistant } from './ai.tsx';
import { DirectorEvidence } from './director-evidence.tsx';
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import type { Project } from '../contracts.ts';
import { directorSources, type DirectorApi, type DirectorChange, type DirectorPlan, type DirectorSource, type DirectorStage } from '../director-contracts.ts';
import { catalog } from '../design/catalog.ts';
import type { Format } from '../design/contracts.ts';

declare global { interface Window { studioDirector: DirectorApi } }

export const stagePages = {
  topic: 'Trending Topics', script: 'Research Center', narration: 'Voice Studio', storyboard: 'Storyboard',
  footage: 'Storyboard', timeline: 'Timeline Editor', look: 'Design Studio', design: 'Design Studio', preview: 'Video Preview',
} as const;
type Module = typeof stagePages[DirectorStage] | 'Content Import' | 'Script Editor' | 'Media Library' | 'Settings' | 'Thumbnail Studio' | 'Export Center' | 'Publishing Studio' | 'Google Flow Studio';
const DirectorThumbnails = lazy(() => import('./thumbnail.tsx').then(({ ThumbnailWorkspace }) => ({ default: ThumbnailWorkspace })));
const DirectorPublishing = lazy(() => import('./publishing.tsx').then(({ PublishingWorkspace }) => ({ default: PublishingWorkspace })));
function DirectorDelivery({ project, finalCurrent, openModule }: { project: string; finalCurrent: boolean; openModule: (page: Module, id: string) => void }) {
  const [section, setSection] = useState<'thumbnails' | 'publishing'>();
  const [masterCount, setMasterCount] = useState<number>();
  useEffect(() => {
    let active = true;
    void window.studioPhase9.publishing(project).then((state) => { if (active) setMasterCount(state.masters.length); }).catch(() => {});
    return () => { active = false; };
  }, [project, finalCurrent, section]);
  return <section className="card panel">
    <h2>Export and publishing</h2>
    <p>{!finalCurrent ? 'Resolve production blockers and approve both orientation previews.' :
      masterCount ? 'Current verified landscape and portrait masters are ready.' : 'Export a verified master pair for this approval.'}</p>
    <div className="actions">
      <button className="secondary" onClick={() => openModule('Export Center', project)}>Open Export Center</button>
      <button className="secondary" onClick={() => setSection(section === 'thumbnails' ? undefined : 'thumbnails')}>Prepare thumbnails</button>
      <button className="secondary" onClick={() => setSection(section === 'publishing' ? undefined : 'publishing')}>Prepare publishing packages</button>
    </div>
    <Suspense fallback={<p>Loading production tools…</p>}>
      {section === 'thumbnails' && <DirectorThumbnails project={project} openFlow={(id) => openModule('Google Flow Studio', id)} />}
      {section === 'publishing' && <DirectorPublishing project={project} />}
    </Suspense>
  </section>;
}
const names: Record<DirectorStage, string> = {
  topic: 'Topic', script: 'Script and factual review', narration: 'Narration', storyboard: 'Storyboard',
  footage: 'Moving footage and rights', timeline: 'Timeline', look: 'Scene looks', design: 'Design approval', preview: 'Production preview',
};
const sources: Record<DirectorSource, string> = {
  custom: 'Custom topic', trending: 'Trending topic', 'imported-content': 'Imported content', 'provided-script': 'Complete provided script',
};
const actionNames = { storyboard: 'Build Storyboard locally', timeline: 'Import Storyboard into Timeline', reconcile: 'Fill untouched timeline slots', look: 'Apply proposed scene looks' };

export function DirectorPage({ projects, initialProject, openModule, correction }: {
  projects: Project[]; initialProject: string; correction?: string; openModule: (page: Module, id: string) => void;
}) {
  const [selected, setSelected] = useState('');
  const project = selected || initialProject || projects[0]?.id;
  return <div className="ai-stack">
    <section className="card panel">
      <label>Project <select value={project ?? ''} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Choose a project</option>
        {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
    </section>
    {project && <DirectorWorkspace key={project} project={project} projects={projects} openModule={openModule} correction={correction} />}
  </div>;
}

function DirectorWorkspace({ project, projects, openModule, correction }: { project: string; projects: Project[]; correction?: string; openModule: (page: Module, id: string) => void }) {
  const [plan, setPlan] = useState<DirectorPlan | null>();
  const [source, setSource] = useState<DirectorSource>('custom');
  const [format, setFormat] = useState<Format>('landscape');
  const [request, setRequest] = useState(correction ?? '');
  const [conversation, setConversation] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  useEffect(() => {
    let active = true;
    void window.studioDirector.state(project).then((saved) => {
      if (!active) return;
      setPlan(saved);
      if (saved) { setSource(saved.source); setFormat(saved.format); }
    }).catch(() => { if (active) setError('Could not load the production plan.'); });
    return () => { active = false; };
  }, [project]);

  useEffect(() => {
    if (busy || generating) return;
    let active = true;
    let refreshing = false;

    const timer = window.setInterval(async () => {
      if (!active || refreshing || document.hidden) return;
      refreshing = true;
      try {
        const current = await window.studioDirector.state(project);
        if (active) {
          setPlan((previous) => {
            if (previous && (!current || current.revision < previous.revision)) {
              return previous;
            }
            return current;
          });
        }
      } catch {
        // Retain the last known plan during a temporary refresh failure.
      } finally {
        refreshing = false;
      }
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [project, busy, generating]);

  async function run(work: () => Promise<DirectorPlan | null>) {
    setBusy(true); setError('');
    try { setPlan(await work()); }
    catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The plan action failed.');
      try { setPlan(await window.studioDirector.state(project)); } catch { /* Keep the original error. */ }
    } finally { setBusy(false); }
  }

  async function generateVoice() {
    if (!plan?.voice) return;
    setGenerating(true);
    try { await run(() => window.studioDirector.generateVoice({ project, revision: plan.revision, token: plan.voice!.token })); }
    finally { setGenerating(false); }
  }

  async function cancelVoice() {
    try {
      const current = await window.studioDirector.state(project);
      if (current?.running) setPlan(await window.studioDirector.change({ project, revision: current.revision, change: 'cancel' }));
    } catch { setError('Could not cancel the current narration request.'); }
  }

  function propose(event: FormEvent) {
    event.preventDefault();
    void run(() => window.studioDirector.propose({ project, revision: plan?.revision ?? 0, source, request, format }));
    setRequest('');
  }

  function change(action: DirectorChange, token?: string) {
    if (plan) void run(() => window.studioDirector.change({ project, revision: plan.revision, change: action, token }));
  }

  return <>
    <details className="card panel" onToggle={(event) => setConversation(event.currentTarget.open)}>
      <summary>Director conversation</summary>
      {conversation && <Assistant projects={projects} scopedProject={project} onPlan={setRequest}
        openSettings={() => openModule('Settings', project)} onProject={() => {}} openResearch={(id) => openModule('Research Center', id)}
        openScript={(id) => openModule('Script Editor', id)} openVoice={(id) => openModule('Voice Studio', id)}
        openMedia={(id) => openModule('Media Library', id)} />}
    </details>
    <form className="card panel" onSubmit={propose}>
      <h2>Plan production</h2>
      <div className="actions">
        <label>Starting point <select value={source} onChange={(event) => setSource(event.target.value as DirectorSource)}>
          {directorSources.map((item) => <option key={item} value={item}>{sources[item]}</option>)}</select></label>
        <label>Design target <select value={format} onChange={(event) => setFormat(event.target.value as Format)}>
          <option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></label>
      </div>
      <label>Request a production change <textarea rows={2} maxLength={500} value={request} onChange={(event) => setRequest(event.target.value)}
        placeholder="Review the footage · Fadlan dib u eeg qoraalka" /></label>
      <p>Local planning uses your saved project. Open the relevant studio to approve provider requests.</p>
      <button disabled={busy || plan === undefined}>Propose production plan</button>
      {(source === 'imported-content' || source === 'provided-script') && <button type="button" className="secondary"
        onClick={() => openModule('Content Import', project)}>Open Content Import</button>}
    </form>
    {plan?.status === 'active' && <DirectorEvidence project={project} topic={projects.find(({ id }) => id === project)?.title ?? ''}
      category={projects.find(({ id }) => id === project)?.category ?? null} />}
    {error && <p role="alert">{error}</p>}
    {plan && <section className="card panel">
      <div className="panel-heading"><h2>Production plan</h2><span role="status">{plan.status} · Revision {plan.revision}</span></div>
      <div aria-label="Director production progress">
        <p><strong>{Math.round(plan.progress.completed / Math.max(1, plan.progress.total) * 100)}%</strong>
          {' '}of production milestones complete</p>
        <progress aria-label="Production milestones complete"
          max={Math.max(1, plan.progress.total)} value={plan.progress.completed} />
        <p className="muted">{plan.progress.completed}/{plan.progress.total} milestones complete</p>
        {(generating || plan.progress.active) && <p role="status">
          Current operation · {generating ? 'Narration' : plan.progress.active}
        </p>}
        {plan.localError && <p role="alert" className="error">{plan.localError}</p>}
        {!!plan.progress.blockers.length && <details>
          <summary>Approval blockers ({plan.progress.blockers.length})</summary>
          <ul>{plan.progress.blockers.map((detail, index) =>
            <li key={index}>{detail}</li>)}</ul>
        </details>}
      </div>
      {plan.focus && <p>{plan.language === 'Somali' ? 'Qorshaha dib u eeg' : 'Review this part of the plan'} · {names[plan.focus]}{plan.focusScene === undefined ? '' : ` · Scene ${plan.focusScene + 1}`}</p>}
      {plan.status === 'interrupted' && <p>The previous operation was interrupted. Review the current project state before resuming.</p>}
      <ol>{plan.steps.map(({ stage, detail, ready }) => <li key={stage}>
        <strong>{names[stage]}</strong> — {ready ? 'Ready' : 'Needs review'} · {detail}{' '}
        <button type="button" className="secondary" onClick={() => openModule(
          stage === 'script' && (plan.source === 'imported-content' || plan.source === 'provided-script') ? 'Content Import' : stagePages[stage], project)}>
          {stage === 'script' && (plan.source === 'imported-content' || plan.source === 'provided-script') ? 'Content Import' : stagePages[stage]}
        </button>
        {stage === 'script' && <button type="button" className="secondary" onClick={() => openModule('Script Editor', project)}>Script Editor</button>}
      </li>)}</ol>
      {!!plan.activity?.length && <details><summary>Recent production activity</summary><ul>
        {plan.activity.map(({ action, at, status }, index) => <li key={at + ':' + index}>
          {actionNames[action]} · {status} · {new Date(at).toLocaleString()}</li>)}
      </ul></details>}
      {!!plan.issues.length && <details><summary>Production blockers</summary><ul>{plan.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul></details>}
      {plan.next?.looks && <details open><summary>Proposed scene looks</summary>
        <ul>{plan.next.looks.map(({ scene, template, typography }) => <li key={scene}>
          Scene {scene + 1} · {catalog.find(({ id }) => id === template)?.name ?? 'Keep template'} · {typography?.design ?? 'Keep typography'}
        </li>)}</ul>
        {[true, false].map((accepted) => <button type="button" className="secondary" key={String(accepted)} disabled={busy}
          onClick={() => void run(() => window.studioDirector.feedback({ project, revision: plan.revision, token: plan.next!.token, accepted }))}>
          {accepted ? 'Remember these template preferences' : 'Reject these template suggestions'}
        </button>)}
      </details>}
      <div className="actions">
        {plan.status === 'proposed' && <button disabled={busy} onClick={() => change('approve')}>Approve plan</button>}
        {plan.status === 'active' && <button className="secondary" disabled={busy} onClick={() => change('pause')}>Pause</button>}
        {['paused', 'interrupted'].includes(plan.status) && <button disabled={busy} onClick={() => change('resume')}>Resume</button>}
        {['proposed', 'active', 'paused', 'interrupted'].includes(plan.status) &&
          <button className="secondary" disabled={busy} onClick={() => change('cancel')}>Cancel plan</button>}
        {plan.status === 'active' && plan.voice && <button disabled={busy} onClick={() => void generateVoice()}>
          Approve {plan.voice.provider === 'gemini' ? 'Gemini' : 'Edge'} narration request</button>}
        {(generating || (plan.running && plan.progress.active === 'voice')) && <button className="secondary" onClick={() => void cancelVoice()}>Cancel narration request</button>}
        {plan.status === 'active' && plan.factToken && <button className="secondary" disabled={busy}
          onClick={() => change('confirm-facts', plan.factToken)}>{plan.factMode === 'no-claims'
            ? 'Confirm no factual claims and cleared reuse rights' : 'Confirm reviewed facts and reuse rights'}</button>}
        {plan.status === 'active' && plan.next &&
          <button disabled={busy} onClick={() => change('apply', plan.next!.token)}>{actionNames[plan.next.action]}</button>}
      </div>
    </section>}
    <DirectorDelivery project={project} finalCurrent={!!plan?.finalCurrent} openModule={openModule} />
  </>;
}
