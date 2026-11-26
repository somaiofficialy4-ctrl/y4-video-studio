import { useRef } from 'react';
import type { DirectorPlan } from '../director-contracts.ts';
import { draftPreviewWarning } from '../content-contracts.ts';
import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import type { DesignState, Format, QualityFinding } from '../design/contracts.ts';
import { DesignPlayer } from './design.tsx';

export function PreviewPage({ projects, initialProject, openDesign, openTimeline, openDirector }: {
  projects: Project[]; initialProject: string; openDesign: (id: string) => void; openTimeline: (id: string) => void; openDirector: (id: string, scene?: number) => void;
}) {
  const [selected, select] = useState<string>();
  const project = selected ?? (initialProject || projects[0]?.id || '');
  return <div className="ai-stack">
    <DraftWarning project={project} />
    <section className="card panel">
      <label>Project <select value={project} onChange={(event) => select(event.target.value)}>
        <option value="">Select a project</option>
        {projects.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
      </select></label>
      {project && <div className="actions">
        <button className="secondary" onClick={() => openDesign(project)}>Open Design Studio</button>
        <button className="secondary" onClick={() => openTimeline(project)}>Open Timeline Editor</button>
        <button className="secondary" onClick={() => openDirector(project)}>Request a correction in AI Director</button>
      </div>}
    </section>
    {project && <Playback project={project} key={project} openCorrection={(scene) => openDirector(project, scene)} />}
  </div>;
}

function Playback({ project, openCorrection }: { project: string; openCorrection: (scene?: number) => void }) {
  const [state, setState] = useState<DesignState>();
  const [error, setError] = useState('');
  const [format, setFormat] = useState<Format>('landscape');
  const [seekFrame, setSeekFrame] = useState<number>();
  const [plan, setPlan] = useState<DirectorPlan | null>(null);
  const [reviewError, setReviewError] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [rendered, setRendered] = useState<{ format: Format; url: string; findings?: QualityFinding[] }>();
  const [renderBusy, setRenderBusy] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (player.current && seekFrame !== undefined) player.current.currentTime = seekFrame / 30;
  }, [seekFrame, rendered, format]);

  async function renderReview() {
    if (!state) return;
    setRenderBusy(true);
    setReviewError('');
    setRendered(undefined);
    try {
      const { url, findings } = await window.studioDesign.renderProductionReview({ project, revision: state.revision, format });
      setRendered({ format, url, findings });
    } catch (error) {
      setReviewError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Could not render the review.');
    } finally { setRenderBusy(false); }
  }
  useEffect(() => {
    let active = true;
    void window.studioDirector.state(project).then((result) => { if (active) setPlan(result); })
      .catch(() => { if (active) setReviewError('Could not load production review status.'); });
    return () => { active = false; };
  }, [project]);

  async function review(change: 'review' | 'finalize') {
    if (!plan) return;
    setReviewBusy(true);
    setReviewError('');
    try { setPlan(await window.studioDirector.change({ project, revision: plan.revision, change, token: plan.reviewToken, format })); }
    catch (error) {
      setReviewError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Could not save the review.');
      setPlan(await window.studioDirector.state(project).catch(() => null));
    } finally { setReviewBusy(false); }
  }
  useEffect(() => {
    let current = true;
    void window.studioDesign.state(project).then((value) => {
      if (current) setState(value);
    }).catch(() => { if (current) setError('Could not load saved design inputs. Open Design Studio to check the project.'); });
    return () => { current = false; };
  }, [project]);
  const issues = state?.issues.filter((issue) => issue !== draftPreviewWarning) ?? [];
  return <section className="card panel">
    <h2>{state && state.approval !== 'approved' ? 'Draft composition' : 'Approved composition'}</h2>
    {error && <p role="alert">{error}</p>}
    {!state && !error && <p role="status">Loading saved design…</p>}
    {state && ((state.approval === 'approved' || state.draftPreview || !!state.manifest.narration) ? <>
      <label>Orientation <select value={format} onChange={(event) => setFormat(event.target.value as Format)}>
        <option value="landscape">Landscape</option><option value="portrait">Portrait</option>
      </select></label>
      {issues.length > 0 && <ul>{issues.map((item, index) =>
        <li key={index}>{item}</li>)}</ul>}
      {state.manifest.scenes.length > 0 && <label>Go to scene <select value={seekFrame ?? ''} onChange={(event) =>
        setSeekFrame(event.target.value ? Number(event.target.value) : undefined)}>
        <option value="">Select a scene</option>{state.manifest.scenes.map(({ index, from, branding }) =>
          <option value={from} key={index}>{branding ? 'Follow Me' : `Scene ${index + 1}`}</option>)}</select></label>}
      {seekFrame !== undefined && <button type="button" className="secondary" onClick={() =>
        openCorrection(state.manifest.scenes.find(({ from }) => from === seekFrame)?.index)}>Request scene correction</button>}
      {rendered?.format === format
        ? <video ref={player} controls preload="metadata" src={rendered.url} className="media-preview" />
        : <DesignPlayer project={project} state={state} settings={state.settings} format={format} seekFrame={seekFrame} />}
      {!!plan?.history?.length && <details>
        <summary>Production review history</summary>
        <ul>{[...plan.history].reverse().map(({ at, kind, current, findings }, index) => <li key={index}>
          {new Date(at).toLocaleString()} · {kind === 'final' ? 'Final production approval' : `${kind} reviewed`} · {current ? 'Current inputs' : 'Earlier inputs'}
          {!!findings?.length && <ul>{findings.map((finding, item) => <li key={item}>{finding.from.toFixed(2)} s · {finding.detail}</li>)}</ul>}
        </li>)}</ul>
      </details>}
      {plan && <div className="actions">
        <span>{plan.finalCurrent ? 'Production approved' : `${plan.reviewed.length}/2 orientations reviewed`}</span>
        {plan.status === 'active' && plan.reviewToken && <>
          <button disabled={renderBusy} onClick={() => void renderReview()}>Render 60-second {format} review</button>
          {renderBusy && <button className="secondary" onClick={() => void window.studioDesign.cancelRender().catch(() =>
            setReviewError('Could not cancel the current render.'))}>Cancel review render</button>}
          <button className="secondary" disabled={renderBusy || reviewBusy || rendered?.format !== format || plan.reviewed.includes(format)} onClick={() => void review('review')}>
            Mark {format} reviewed</button>
          <button disabled={renderBusy || reviewBusy || plan.reviewed.length !== 2} onClick={() => void review('finalize')}>Approve production</button>
        </>}
      </div>}
      {rendered?.format === format && rendered.findings && <section aria-label="Automated quality checks">
      <h3>Technical review findings</h3>
      {rendered.findings.length ? <ul>{rendered.findings.map((finding, index) => <li key={index}>
        {finding.from.toFixed(2)}–{finding.to.toFixed(2)} s · {finding.detail}{' '}
        <button type="button" className="secondary" onClick={() => { if (player.current) player.current.currentTime = finding.from; }}>Inspect interval</button>
      </li>)}</ul> : <p>No black, frozen or silent intervals crossed the detection thresholds.</p>}
      <p>Review narration sync, footage relevance, text readability, framing, original branding, the Follow Me ending and factual support before signing off.</p>
    </section>}
    {reviewError && <p role="alert">{reviewError}</p>}
    </> : <>
      <p>Approve the current composition in Design Studio to play it here.</p>
      {!!state.issues.length && <ul>{state.issues.map((item) => <li key={item}>{item}</li>)}</ul>}
    </>)}
  </section>;
}


export function ExportReadiness({ projects, initialProject }: { projects: Project[]; initialProject: string }) {
  const [selected, setSelected] = useState(initialProject);
  const project = selected || projects[0]?.id || '';
  const [result, setResult] = useState<{ project: string; state?: DesignState }>();
  useEffect(() => {
    let active = true;
    if (project) void window.studioDesign.state(project).then((state) => {
      if (active) setResult({ project, state });
    }).catch(() => { if (active) setResult({ project }); });
    return () => { active = false; };
  }, [project]);
  const state = result?.project === project ? result.state : undefined;
  const issues = state?.issues.filter((issue) => issue !== draftPreviewWarning) ?? [];
  return <section className="card panel">
    <h2>Production checks</h2>
    {project && <label>Project <select value={project} onChange={(event) => setSelected(event.target.value)}>
      {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
    </select></label>}
    <DraftWarning project={project} />
    <p>Production requires 60 seconds at 30 FPS (1,800 frames).</p>
    {state && state.approval !== 'approved' && <p>Approve the verified script and current design before exporting.</p>}
    {!!issues.length && <ul aria-label="Export blockers">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
    {state?.approval === 'approved' && <p>Production checks passed.</p>}
    {result?.project === project && !state && <p role="alert">Could not check export readiness. Reload the project in Design Studio.</p>}
  </section>;
}
