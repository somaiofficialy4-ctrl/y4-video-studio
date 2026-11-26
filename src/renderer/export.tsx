import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import { DraftWarning } from './draft-preview.tsx';
import type { ExportApi, ExportState } from '../export-contracts.ts';

declare global {
  interface Window { studioExport: ExportApi }
}

export function ExportCenter({ projects, initialProject }: { projects: Project[]; initialProject: string }) {
  const [selected, select] = useState(initialProject);
  const project = selected || projects[0]?.id || '';
  return <section className="card panel">
    <h2>Export masters</h2>
    {project ? <>
      <label>Project <select value={project} onChange={(event) => select(event.target.value)}>
        {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      <DraftWarning project={project} />
      <ExportControls key={project} project={project} />
    </> : <p>Create a project to export its approved production.</p>}
  </section>;
}

function ExportControls({ project }: { project: string }) {
  const [state, setState] = useState<ExportState>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const current = await window.studioExport.state(project);
        if (!mounted) return;
        setState(current);
        if (current.busy) timer = setTimeout(() => void read(), 1000);
      } catch {
        if (mounted) setError('Could not load the export queue.');
      }
    }
    void read();
    return () => { mounted = false; clearTimeout(timer); };
  }, [project, refresh]);

  async function action(run: () => Promise<void>) {
    setPending(true);
    setError('');
    try { await run(); }
    catch (error) {
      setError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The export request failed.');
    } finally {
      setRefresh((value) => value + 1);
      setPending(false);
    }
  }

  const job = state?.job;
  const rendering = job?.status === 'running' || job?.status === 'queued';
  return <>
    <p>Two 60-second MP4s at 30 FPS · 1920 × 1080 landscape and 1080 × 1920 portrait</p>
    {state?.blocker && <p>{state.blocker}</p>}
    {state?.busy && !rendering && <p>Another project is exporting.</p>}
    {rendering && <progress aria-label="Export progress" max={1} value={job.progress} />}
    {job && <p role={job.status === 'failed' ? 'alert' : 'status'}>{job.detail}</p>}
    {job?.output && <p>Saved landscape.mp4 and portrait.mp4 in <code>{job.output}</code></p>}
    <div className="actions">
      <button disabled={!state || pending || state.busy || !!state.blocker}
        onClick={() => void action(() => window.studioExport.start(project))}>Choose folder and export</button>
      {rendering && <button className="secondary" disabled={pending || job.detail === 'Cancelling export'}
        onClick={() => void action(() => window.studioExport.cancel({ project, id: job.id }))}>Cancel export</button>}
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}
