import { useEffect, useRef, useState } from 'react';
import type { DirectorPlan } from '../director-contracts.ts';
import type { Project, Workflow } from '../contracts.ts';
import type { DesignState, Format } from '../design/contracts.ts';
import { DesignPlayer } from './design.tsx';

export const stages = [
  { title: 'Topic & Research', tools: ['Research Center', 'Content Import', 'Trending Topics'] },
  { title: 'Script & Storyboard', tools: ['Script Editor', 'Storyboard'] },
  { title: 'Voice Generation', tools: ['Voice Studio'] },
  { title: 'Footage & Media', tools: ['Media Library', 'Google Flow Studio'] },
  { title: 'Design & Templates', tools: ['Design Studio'] },
  { title: 'Editing & Timeline', tools: ['Timeline Editor', 'AI Director'] },
  { title: 'Preview & Approval', tools: ['Video Preview'] },
  { title: 'Export & Thumbnail', tools: ['Export Center', 'Thumbnail Studio'] },
  { title: 'Publish & Schedule', tools: ['Publishing Studio'] },
] as const;

export type WorkflowTool = typeof stages[number]['tools'][number];
export function ProjectControls({ project, state, tool, update, open, save }: {
  project: Project; state: Workflow; tool: string;
  update: (state: Workflow) => void; open: (tool: WorkflowTool, stage?: number) => void; save: () => void;
}) {
  const [plan, setPlan] = useState<DirectorPlan | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const stage = stages[state.stage];
  const updating = useRef(false);
  const running = state.mode === 'Automatic' && state.automaticStarted === true && !state.paused;
  useEffect(() => {
    let current = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const next = await window.studioDirector.state(project.id);
        if (current && !updating.current) setPlan(next);
      } catch (failure) {
        if (current) setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') :
          'Production status could not be refreshed.');
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 5_000);
    return () => { current = false; clearInterval(timer); };
  }, [project.id, tool]);
  const ready = plan?.steps.filter((step) => step.ready).length ?? 0;
  const waiting = plan?.progress.active ? 'Running' : plan?.status === 'interrupted' ? 'Failed · retry available' :
    plan?.finalCurrent ? 'Final approval recorded' : plan?.voice ? 'Waiting for voice request authorization' :
      plan?.factToken ? 'Waiting for editorial approval in Research Center' :
        plan?.next && running ? 'Local operation queued' : 'Waiting for a dependency or approval';

  async function prepare() {
    if (updating.current) return;
    updating.current = true;
    setBusy(true);
    setError('');
    try {
      let next = await window.studioDirector.state(project.id);
      if (!next || next.status === 'cancelled') next = await window.studioDirector.propose({
        project: project.id, revision: next?.revision ?? 0, source: 'custom', request: '', format: state.format,
      });
      if (next.status === 'proposed') next = await window.studioDirector.change({ project: project.id, revision: next.revision, change: 'approve' });
      if (next.status === 'paused' || next.status === 'interrupted') next = await window.studioDirector.change({ project: project.id, revision: next.revision, change: 'resume' });
      setPlan(next);
      update({ ...state, automaticStarted: true, paused: false });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Production preparation failed.');
    } finally {
      updating.current = false;
      setBusy(false);
    }
  }

  function move(index: number) { open(stages[index].tools[0], index); }
  return <section className="card panel project-workflow" aria-label="Production workspace">
    <div className="panel-heading"><div><h2>{project.title}</h2><p className="muted">{stage.title} · {state.paused ? 'Paused' : state.mode === 'Manual' ? 'Manual production' : waiting}</p></div>
      <div>{plan ? <><p>{Math.round(plan.progress.completed / plan.progress.total * 100)}% of production milestones complete</p>
        <p className="muted">{ready}/{plan.steps.length} approval readiness checks ready</p></> : <p>Production checks pending</p>}</div></div>
    {plan && <><progress aria-label="Production milestones complete" max={plan.progress.total} value={plan.progress.completed} />
      {plan.progress.active && <p role="status">Current operation · {plan.progress.active}</p>}
      {plan.progress.blockers.length > 0 && <details><summary>Approval blockers</summary><ul>
        {plan.progress.blockers.map((detail) => <li key={detail}>{detail}</li>)}</ul></details>}</>}
    <nav className="production-steps" aria-label="Production stages">
      {stages.map(({ title }, index) => <button key={title} aria-current={state.stage === index ? 'step' : undefined}
        onClick={() => move(index)}>{title}</button>)}
    </nav>
    <div className="actions workflow-actions">
      {stage.tools.map((name) => <button className="secondary" key={name} aria-pressed={tool === name} onClick={() => open(name, state.stage)}>{name}</button>)}
      <button className="secondary" onClick={() => open('AI Director', state.stage)}>AI assistance</button>
      <button className="secondary" onClick={save}>Save Draft</button>
      <button className="secondary" disabled={busy} onClick={() => update({ ...state, paused: !state.paused })}>{state.paused ? 'Resume workspace' : 'Pause workspace'}</button>
      <label className="workflow-mode">Production mode<select value={state.mode} onChange={(event) =>
        update({ ...state, mode: event.target.value === 'Automatic' ? 'Automatic' : 'Manual' })}>
        <option>Manual</option><option>Automatic</option>
      </select></label>
      {state.mode === 'Automatic' && <>
        <button className="primary" disabled={busy || (running && plan?.status === 'active')} onClick={() => void prepare()}>
          {plan?.status === 'interrupted' ? 'Retry local production' : state.automaticStarted ? 'Resume automatic production' : 'Start automatic production'}
        </button>
        {state.automaticStarted && <button className="secondary" disabled={busy}
          onClick={() => update({ ...state, automaticStarted: false })}>Stop automatic production</button>}
      </>}
    </div>
    {state.mode === 'Automatic' && <p className="muted">Automatic production prepares eligible storyboards, timelines and scene looks in the background. Stopping automatic production prevents new background steps; cancel active narration separately in AI Director.</p>}
    {(error || plan?.localError) && <p role="alert" className="error">{error || plan?.localError}</p>}
    <div className="actions"><button className="secondary" disabled={state.stage === 0} onClick={() => move(state.stage - 1)}>Back</button>
      <button className="primary" disabled={state.stage === stages.length - 1} onClick={() => move(state.stage + 1)}>Next</button></div>
  </section>;
}

export function WorkspacePreview({ id, format, setFormat }: { id: string; format: Format; setFormat: (format: Format) => void }) {
  const [state, setState] = useState<DesignState>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    void window.studioDesign.state(id).then((value) => { if (current) setState(value); }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [id]);
  return <div className="workspace-preview-body">
    <label>Aspect ratio<select value={format} onChange={(event) => setFormat(event.target.value === 'portrait' ? 'portrait' : 'landscape')}>
      <option value="landscape">Landscape · 1920 × 1080</option><option value="portrait">Portrait · 1080 × 1920</option>
    </select></label>
    {state?.manifest.scenes.length ? <DesignPlayer project={id} state={state} settings={state.settings} format={format} />
      : <p className="muted">{error ? 'The project preview is currently unavailable.' : 'A preview becomes available after scenes are prepared.'}</p>}
  </div>;
}
