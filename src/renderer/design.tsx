import { TypographyStudio } from './typography.tsx';
import { catalog } from '../design/catalog.ts';
import { rankTemplates } from '../design/recommendations.ts';
import { draftPreviewWarning } from '../content-contracts.ts';
import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import type { Project } from '../contracts.ts';
import { DesignComposition, type DesignCompositionProps } from '../design/composition.tsx';
import { defaultDesign, dimensions, fps, templates, type DesignApi, type DesignSettings,
  type DesignState, type Format, type RemotionTemplateId } from '../design/contracts.ts';
import { editorialDefaults } from '../design/editorial-visual.ts';
import { remotionRecipe, hyperframesRecipe } from '../design/editorial-recipes.ts';
import { needsEncodedPreview } from '../design/segments.ts';
import { isHyperFramesTemplate } from '../design/hyperframes.ts';
import type { GalleryPreferences } from '../design/catalog.ts';
import { styleRanges, type DesignStyle } from '../design/style.ts';
import { TemplateGallery } from './template-gallery.tsx';

declare global { interface Window { studioDesign: DesignApi } }

const api = window.studioDesign;
const describe = (problem: unknown) => problem instanceof Error ?
  problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The design operation failed.';

function TemplatePoster({ id, format }: { id: string; format: Format }) {
  const [unavailable, setUnavailable] = useState(false);
  return unavailable ? (remotionRecipe(id) || hyperframesRecipe(id))
    ? <span className="muted">Render preview to see this design</span> : null
    : <img className="design-poster" alt="" loading="lazy" onError={() => setUnavailable(true)}
      width={format === 'landscape' ? 256 : 144} height={format === 'landscape' ? 144 : 256}
      src={`./template-thumbnails/${id}-${format}.webp`} />;
}

export function DesignPlayer({ project, state, settings, format, seekFrame }: {
  seekFrame?: number;
  project: string; state: DesignState; settings: DesignSettings; format: Format;
}) {
  if (needsEncodedPreview({ ...state, settings })) {
    return <EncodedPreview key={`${project}/${state.revision}/${state.timelineEpoch}/${format}`} project={project} state={state} format={format} seekFrame={seekFrame}
      saved={JSON.stringify(state.settings) === JSON.stringify(settings)} />;
  }
  const template = settings.template === 'automatic' ? state.recommendation : settings.template;
  if (isHyperFramesTemplate(template)) return null;
  return <RemotionPlayer state={state} settings={settings} format={format} template={template} seekFrame={seekFrame} />;
}

function EncodedPreview({ project, state, format, saved, seekFrame }: {
  seekFrame?: number;
  project: string; state: DesignState; format: Format; saved: boolean;
}) {
  const [video, setVideo] = useState('');
  const playback = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (playback.current && seekFrame !== undefined) playback.current.currentTime = seekFrame / fps;
  }, [seekFrame, video]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mixed = state.manifest.scenes.some(({ template }) => template !== undefined);
  const label = mixed ? 'Timeline design' : 'HyperFrames';
  const reason = !saved ? 'Save the design before rendering its preview.' :
    !state.manifest.narration || !state.manifest.logo ? 'Add the current narration and original Y4 logo to render a preview.' : '';
  async function render() {
    setBusy(true);
    setError('');
    setVideo('');
    try {
      const result = await api.renderHyperFramesPreview({ project, revision: state.revision, format });
      setVideo(result.url);
    } catch (problem) { setError(describe(problem)); }
    finally { setBusy(false); }
  }
  return <>
    {video && saved && <video ref={playback} className="media-preview" controls preload="metadata" src={video} />}
    <p className="muted">{label} · {(state.preview.frames / fps).toFixed(2)} s preview · Outro at {(state.preview.outroFrom / fps).toFixed(2)} s</p>
    {reason && <p className="muted">{reason}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="actions">
      <button disabled={busy || !!reason} onClick={() => void render()}>Render {label} preview</button>
      {busy && <button className="secondary" onClick={() => void api.cancelRender().catch((problem) => setError(describe(problem)))}>Cancel render</button>}
    </div>
  </>;
}

function RemotionPlayer({ state, settings, format, template, seekFrame }: {
  seekFrame?: number;
  state: DesignState; settings: DesignSettings; format: Format; template: RemotionTemplateId;
}) {
  const player = useRef<PlayerRef>(null);
  useEffect(() => { if (seekFrame !== undefined) player.current?.seekTo(seekFrame); }, [seekFrame, format]);
  const inputProps: DesignCompositionProps = useMemo(() => ({
    manifest: state.manifest, preview: state.preview, settings, format,
    template,
  }), [state, settings, format, template]);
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
  const [preferences, setPreferences] = useState<GalleryPreferences>({ favorites: [], recent: [] });
  const [proof, setProof] = useState<{ url: string; format: Format }>();

  useEffect(() => {
    let current = true;
    void Promise.all([api.state(project), api.gallery()]).then(([value, gallery]) => {
      if (current) { setState(value); setSettings(value.settings); setPreferences(gallery); }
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

  const style = settings.style ?? editorialDefaults(remotionRecipe(selected) ?? hyperframesRecipe(selected));
  const decorate = <K extends keyof DesignStyle>(key: K, value: DesignStyle[K]) =>
    set('style', { ...style, [key]: value });

  return <>
    <section className="card panel">
      <div className="panel-heading"><h2>Design templates</h2>
        {settings.template === 'automatic' ? <span role="status">Automatic recommendation applied</span> :
          <button className="secondary" disabled={busy} title={busy ? 'Wait for the current design operation.' : undefined}
            onClick={() => set('template', 'automatic')}>Use automatic recommendation</button>}
      </div>
      <p><strong>{templates[state.recommendation].name}</strong> · {state.reason}</p>
      <TemplateGallery selected={selected} favorite={preferences.favorites} recent={preferences.recent}
        recommended={rankTemplates({ ...preferences, primary: state.recommendation, reason: state.reason, topic: state.manifest.title,
          format, clips: state.manifest.scenes.flatMap(({ clips }) => clips) })} disabled={busy} choose={(id) => set('template', id)}
        toggleFavorite={(id, favorite) => void run(async () => setPreferences(await api.setFavorite({ id, favorite })))}
        thumbnail={(id) => <TemplatePoster key={`${id}/${format}`} id={id} format={format} />} />
    </section>
    <div className="design-workbench">
      <section className="card panel typography-panel">
        <TypographyStudio value={settings.typography} change={(typography) => set('typography', typography)}
          format={format} title={state.manifest.title} category={catalog.find(({ id }) => id === selected)?.category ?? ''} disabled={busy} />
      </section>
      <section className="card panel">
        <div className="panel-heading"><h2>Design preview</h2>
          <label>Format<select value={format} onChange={(event) => setFormat(event.target.value === 'portrait' ? 'portrait' : 'landscape')}>
            <option value="landscape">Landscape · 16:9</option><option value="portrait">Portrait · 9:16</option>
          </select></label>
        </div>
        <DesignPlayer key={format} project={project} state={state} settings={settings} format={format} />
        <div className="actions"><button className="secondary" disabled={busy || dirty} title={dirty ? 'Save design settings to render this draft.' : busy ? 'Wait for the current render.' : undefined}
          onClick={() => void run(async () => {
            const result = await api.renderProof({ ...revision, format });
            setProof({ ...result, format }); setNotice('Three-second design proof rendered locally. Missing footage uses draft visuals.');
          })}>Render three-second proof</button>
          <button className="secondary" disabled={busy || dirty} onClick={() => void run(async () => {
            setProof({ ...await api.renderProof({ ...revision, format, segment: 'outro' }), format });
            setNotice('Draft outro proof rendered locally.');
          })}>Render outro proof</button></div>
        <p className="muted">{dirty ? 'Save design settings before rendering a proof.' : 'Draft proofs can show placeholder visuals where footage or the official logo is missing.'}</p>
        {proof?.format === format && <video className="media-preview" controls preload="metadata" src={proof.url} />}
      </section>
      <section className="card panel">
        <div className="panel-heading"><h2>Animation and brand</h2>
          <button className="secondary" disabled={busy} onClick={() => {
            setSettings({ ...defaultDesign, template: settings.template }); setProof(undefined);
          }}>Reset to Default</button>
        </div>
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
          <details>
            <summary>Typography, framing and background</summary>
            <label>Headline font <select value={style.font} onChange={(event) => decorate('font', event.target.value as DesignStyle['font'])}>
              <option value="system">System sans</option><option value="editorial">Editorial serif</option><option value="mono">Monospace</option>
            </select></label>
            {(Object.keys(styleRanges) as (keyof typeof styleRanges)[]).map((key) => {
              const { label, min, max } = styleRanges[key];
              return <label key={key}>{label} · {style[key]}%<input type="range" min={min} max={max}
                value={style[key]} onChange={(event) => decorate(key, event.target.valueAsNumber)} /></label>;
            })}
            <label>Frame corner radius <input type="number" min="0" max="80" placeholder="Template default"
              value={style.radius ?? ''} onChange={(event) => decorate('radius',
                event.target.value === '' ? null : Math.max(0, Math.min(80, Math.round(event.target.valueAsNumber))))} /></label>
            <label>Background <select value={style.background}
              onChange={(event) => decorate('background', event.target.value === 'white' ? 'white' : 'gradient')}>
              <option value="gradient">White with gradient</option><option value="white">Solid white</option>
            </select></label>
            <label><input type="checkbox" checked={style.graphics}
              onChange={(event) => decorate('graphics', event.target.checked)} /> Show motion graphics</label>
          </details>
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
            update(await api.save({ ...revision, settings }));
            setPreferences(await api.gallery());
            setNotice('Design saved.');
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
