import { draftPreviewWarning } from '../content-contracts.ts';
import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import type { Project } from '../contracts.ts';
import { DesignComposition, type DesignCompositionProps } from '../design/composition.tsx';
import { defaultDesign, dimensions, fps, templates, type DesignApi, type DesignSettings,
  type DesignState, type Format, type Template } from '../design/contracts.ts';
import { layouts } from '../design/visuals.ts';

declare global { interface Window { studioDesign: DesignApi } }

const api = window.studioDesign;
const gallery = Object.keys(templates) as Template[];
const describe = (problem: unknown) => problem instanceof Error ?
  problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The design operation failed.';

function GalleryTile({ template }: { template: Template }) {
  const { stage, headline } = layouts[template].landscape;
  return <div className={`design-tile design-tile-${template}`} aria-hidden="true">
    <span className="design-tile-heading" style={{ left: `${headline.x}%`, top: `${headline.y}%`, width: `${headline.w}%` }} />
    <span className="design-tile-frame" style={{ left: `${stage.x}%`, top: `${stage.y}%`, width: `${stage.w}%`, height: `${stage.h}%` }}>
      <i /><i /><i />
    </span>
    <span className="design-tile-arrow">↗</span>
  </div>;
}

export function DesignPlayer({ state, settings, format }: { state: DesignState; settings: DesignSettings; format: Format }) {
  const player = useRef<PlayerRef>(null);
  const inputProps: DesignCompositionProps = useMemo(() => ({
    manifest: state.manifest, preview: state.preview, settings, format,
    template: settings.template === 'automatic' ? state.recommendation : settings.template,
  }), [state, settings, format]);
  const size = dimensions[format];
  return <>
    <div className={`design-screen ${format}`}>
      <Player ref={player} component={DesignComposition} inputProps={inputProps} durationInFrames={state.preview.frames}
        compositionWidth={size.width} compositionHeight={size.height} fps={fps} controls numberOfSharedAudioTags={0} acknowledgeRemotionLicense
        style={{ width: '100%' }} renderLoading={() => <p>Loading composition…</p>} />
    </div>
    <p className="muted">{size.width} × {size.height} · {fps} FPS · {(state.preview.frames / fps).toFixed(2)} s preview · Outro at {(state.preview.outroFrom / fps).toFixed(2)} s</p>
    <div className="actions">
      <button className="secondary" onClick={() => player.current?.seekTo(0)}>Opening</button>
      <button className="secondary" onClick={() => player.current?.seekTo(state.preview.outroFrom)}>Outro</button>
    </div>
  </>;
}

export function DesignPage({ projects, initialProject, openStoryboard }: {
  projects: Project[]; initialProject: string; openStoryboard: (id: string) => void;
}) {
  const [selected, select] = useState<string>();
  const project = selected ?? (initialProject || projects[0]?.id || '');
  return <div className="ai-panel">
    <DraftWarning project={project} />
    <section className="card panel">
      <label>Project<select value={project} onChange={(event) => select(event.target.value)}>
        <option value="">Select a project</option>
        {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
    </section>
    {project && <DesignWorkspace key={project} project={project} openStoryboard={openStoryboard} />}
  </div>;
}

function DesignWorkspace({ project, openStoryboard }: { project: string; openStoryboard: (id: string) => void }) {
  const [state, setState] = useState<DesignState>();
  const [settings, setSettings] = useState(defaultDesign);
  const [format, setFormat] = useState<Format>('landscape');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [proof, setProof] = useState<{ url: string; format: Format }>();

  useEffect(() => {
    let current = true;
    void api.state(project).then((value) => {
      if (current) { setState(value); setSettings(value.settings); }
    }).catch((problem: unknown) => { if (current) setError(describe(problem)); });
    return () => { current = false; };
  }, [project]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); } catch (problem) { setError(describe(problem)); } finally { setBusy(false); }
  }

  if (!state) return <p role={error ? 'alert' : 'status'}>{error || 'Loading design…'}</p>;
  const dirty = JSON.stringify(state.settings) !== JSON.stringify(settings);
  const selected = settings.template === 'automatic' ? state.recommendation : settings.template;
  const revision = { project, revision: state.revision };
  const update = (value: DesignState) => { setState(value); setSettings(value.settings); setProof(undefined); };
  const set = <K extends keyof DesignSettings>(key: K, value: DesignSettings[K]) => {
    setSettings((current) => ({ ...current, [key]: value }));
    setProof(undefined);
  };

  return <>
    <section className="card panel">
      <div className="panel-heading"><h2>Design templates</h2>
        <button className="secondary" disabled={busy || settings.template === 'automatic'} onClick={() => set('template', 'automatic')}>
          Use automatic recommendation
        </button>
      </div>
      <p><strong>{templates[state.recommendation].name}</strong> · {state.reason}</p>
      <div className="design-gallery" aria-label="Template gallery">
        {gallery.map((template) => <button type="button" key={template} disabled={busy}
          className="design-choice" aria-pressed={template === selected} onClick={() => set('template', template)}>
          <GalleryTile template={template} />
          <strong>{templates[template].name}</strong>
          <small>{templates[template].description}</small>
        </button>)}
      </div>
    </section>
    <div className="design-workbench">
      <section className="card panel">
        <div className="panel-heading"><h2>Design preview</h2>
          <label>Format<select value={format} onChange={(event) => setFormat(event.target.value === 'portrait' ? 'portrait' : 'landscape')}>
            <option value="landscape">Landscape · 16:9</option><option value="portrait">Portrait · 9:16</option>
          </select></label>
        </div>
        <DesignPlayer key={format} state={state} settings={settings} format={format} />
        <div className="actions"><button className="secondary" disabled={busy || dirty || state.approval !== 'approved'}
          onClick={() => void run(async () => {
            const result = await api.renderProof({ ...revision, format });
            setProof({ ...result, format }); setNotice('Three-second motion proof rendered locally.');
          })}>Render three-second proof</button></div>
        {state.draftPreview && <p>Approve a verified script and design to enable proof rendering.</p>}
        {proof?.format === format && <video className="media-preview" controls preload="metadata" src={proof.url} />}
      </section>
      <section className="card panel">
        <h2>Animation and brand</h2>
        <fieldset className="design-fields" disabled={busy}>
          <label>Motion intensity · {settings.motion}<input type="range" min="0" max="100" value={settings.motion}
            onChange={(event) => set('motion', Number(event.target.value))} /></label>
          <label>Clip transition<select value={settings.transition}
            onChange={(event) => set('transition', event.target.value as DesignSettings['transition'])}>
            <option value="slide">Slide</option><option value="wipe">Wipe</option><option value="fade">Fade</option>
          </select></label>
          <div className="design-colors">
            <label>Accent<input type="color" value={settings.accent} onChange={(event) => set('accent', event.target.value.toUpperCase())} /></label>
            <label>Gradient<input type="color" value={settings.gradient} onChange={(event) => set('gradient', event.target.value.toUpperCase())} /></label>
          </div>
          <label>Logo placement<select value={settings.logoPosition}
            onChange={(event) => set('logoPosition', event.target.value === 'right' ? 'right' : 'left')}>
            <option value="left">Upper left</option><option value="right">Upper right</option>
          </select></label>
        </fieldset>
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => void run(async () => {
          const value = await api.importLogo(revision);
          if (value) { setState(value); setProof(undefined); setNotice('Original Y4 logo saved for this project.'); }
        })}>{state.manifest.logo ? 'Replace original logo' : 'Import original Y4 logo'}</button></div>
        <h3>Design approval</h3>
        <p className={state.approval === 'approved' && !dirty ? 'success' : 'muted'}>
          {dirty ? 'Unsaved changes' : state.approval === 'approved' ? 'Approved' : state.approval === 'outdated' ? 'Approval outdated' : 'Draft'}
        </p>
        {!!state.issues.length && <ul className="design-issues">{state.issues.filter((issue) => issue !== draftPreviewWarning).map((issue) => <li key={issue}>{issue}</li>)}</ul>}
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => openStoryboard(project)}>Open Storyboard</button>
          <button className="secondary" disabled={busy} onClick={() => void run(async () => update(await api.state(project)))}>Reload</button>
          <button className="secondary" disabled={busy || (!dirty && state.revision > 0)} onClick={() => void run(async () => {
            update(await api.save({ ...revision, settings })); setNotice('Design saved.');
          })}>Save design</button>
          <button className="primary" disabled={busy || dirty || !state.revision || !!state.issues.length || state.approval === 'approved'}
            onClick={() => void run(async () => {
              update(await api.approve(revision)); setNotice('Design approved.');
            })}>Approve design</button>
        </div>
        {busy && <p className="muted" role="status">Working locally…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="muted" role="status">{notice}</p>}
      </section>
    </div>
  </>;
}
