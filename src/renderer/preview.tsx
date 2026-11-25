import { draftPreviewWarning } from '../content-contracts.ts';
import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import type { DesignState, Format } from '../design/contracts.ts';
import { DesignPlayer } from './design.tsx';

export function PreviewPage({ projects, initialProject, openDesign, openTimeline }: {
  projects: Project[]; initialProject: string; openDesign: (id: string) => void; openTimeline: (id: string) => void;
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
      </div>}
    </section>
    {project && <Playback project={project} key={project} />}
  </div>;
}

function Playback({ project }: { project: string }) {
  const [state, setState] = useState<DesignState>();
  const [error, setError] = useState('');
  const [format, setFormat] = useState<Format>('landscape');
  useEffect(() => {
    let current = true;
    void window.studioDesign.state(project).then((value) => {
      if (current) setState(value);
    }).catch(() => { if (current) setError('Could not load saved design inputs. Open Design Studio to check the project.'); });
    return () => { current = false; };
  }, [project]);
  const issues = state?.issues.filter((issue) => issue !== draftPreviewWarning) ?? [];
  return <section className="card panel">
    <h2>{state?.draftPreview ? 'Draft composition' : 'Approved composition'}</h2>
    {error && <p role="alert">{error}</p>}
    {!state && !error && <p role="status">Loading saved design…</p>}
    {state && ((state.approval === 'approved' || state.draftPreview) ? <>
      <label>Orientation <select value={format} onChange={(event) => setFormat(event.target.value as Format)}>
        <option value="landscape">Landscape</option><option value="portrait">Portrait</option>
      </select></label>
      {state.draftPreview && issues.length > 0 && <ul>{issues.map((item, index) =>
        <li key={index}>{item}</li>)}</ul>}
      <DesignPlayer state={state} settings={state.settings} format={format} />
    </> : <>
      <p>Approve the current composition in Design Studio to play it here.</p>
      {!!state.issues.length && <ul>{state.issues.map((item) => <li key={item}>{item}</li>)}</ul>}
    </>)}
  </section>;
}
