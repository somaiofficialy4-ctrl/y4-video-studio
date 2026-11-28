import { TypographyStudio } from './typography.tsx';
import type { TypographySettings } from '../typography/settings.ts';
import { catalog, type TemplateId } from '../design/catalog.ts';
import { isBrandingScene } from '../timeline/planning.ts';
import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Project } from '../contracts.ts';
import { fps, totalFrames, type Format } from '../design/contracts.ts';
import type { TimelineApi, TimelineEdit, TimelineState } from '../timeline/contracts.ts';

declare global {
  interface Window { studioTimeline: TimelineApi }
}

const seconds = (frames: number) => (frames / fps).toFixed(2);
const errorText = (error: unknown) => String(error instanceof Error ? error.message : error)
  .replace(/^Error invoking remote method '[^']+': Error: /, '');

export function TimelinePage({ projects, initialProject, selectProject, openDesign, openStoryboard }: {
  projects: Project[]; initialProject: string; selectProject: (id: string) => void; openDesign: (id: string) => void; openStoryboard: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const project = selected ?? (initialProject || projects[0]?.id || '');
  return <div className="ai-panel">
    <DraftWarning project={project} />
    <section className="card panel">
      <label>Project <select value={project} onChange={(event) => { setSelected(event.target.value); selectProject(event.target.value); }}>
        <option value="">Choose a project</option>
        {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      {project && <div className="actions">
        <button className="secondary" onClick={() => openStoryboard(project)}>Open Storyboard</button>
        <button className="secondary" onClick={() => openDesign(project)}>Open Design Studio</button>
      </div>}
      {!project && <p className="muted">Choose a project to load its Storyboard and timeline revisions.</p>}
    </section>
    {project && <Editor key={project} project={project} />}
  </div>;
}

function Editor({ project }: { project: string }) {
  const [state, setState] = useState<TimelineState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [playhead, setPlayhead] = useState(0);
  const [sceneIndex, setSceneIndex] = useState(0);
  const [clipId, setClipId] = useState('');
  const [format, setFormat] = useState<Format>('landscape');
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let current = true;
    void window.studioTimeline.state(project).then((result) => { if (current) setState(result); })
      .catch((failure: unknown) => { if (current) setError(errorText(failure)); });
    return () => { current = false; };
  }, [project]);

  async function change(edit: TimelineEdit | 'import' | 'undo' | 'redo') {
    if (!state || busy) return;
    setBusy(true);
    setError('');
    audio.current?.pause();
    try { setState(await window.studioTimeline.change({ project, epoch: state.epoch, edit })); }
    catch (failure) {
      setError(errorText(failure));
      try { setState(await window.studioTimeline.state(project)); } catch { /* Keep the original error. */ }
    } finally { setBusy(false); }
  }

  const previewFrames = state?.preview.frames ?? totalFrames;
  const outroFrom = state?.preview.outroFrom ?? 0;
  const position = Math.min(playhead, previewFrames - 1);
  const segment = (from: number, frames: number) => ({
    left: `${from / previewFrames * 100}%`, width: `${frames / previewFrames * 100}%`,
  });

  function seek(frame: number) {
    const next = Math.max(0, Math.min(previewFrames - 1, frame));
    setPlayhead(next);
    if (audio.current && Number.isFinite(audio.current.duration)) {
      audio.current.currentTime = Math.min(next / fps, audio.current.duration);
    }
  }

  const content = state?.content;
  const scene = content?.scenes.find(({ index }) => index === sceneIndex) ?? content?.scenes[0];
  const clip = scene?.clips.find(({ id }) => id === clipId);
  const current = position < outroFrom ? state?.previewScenes.find(({ from, frames }) =>
    from <= position && position < from + frames) : undefined;
  const visible = current?.clips.find(({ from, frames }) => from <= position && position < from + frames);
  const videoTime = visible ? (visible.trim + position - visible.from) / fps : 0;
  useEffect(() => {
    if (video.current?.readyState && Math.abs(video.current.currentTime - videoTime) > 0.025) video.current.currentTime = videoTime;
  }, [videoTime, visible?.id]);

  const importReason = busy ? 'Wait for the current timeline operation.' :
    error && !state ? 'Timeline data could not be loaded.' :
      state ? state.importBlocker : 'Loading the project’s Storyboard and timeline.';
  const undoReason = busy ? importReason : state?.canUndo ? null :
    state ? 'There is no earlier revision to undo.' : importReason;
  const redoReason = busy ? importReason : state?.canRedo ? null :
    state ? 'There is no undone revision to redo.' : importReason;

  function timing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    return { from: Number(data.get('from')), frames: Number(data.get('frames')), trim: Number(data.get('trim')), asset: String(data.get('asset')) };
  }

  return <>
    <section className="card panel">
      <div className="panel-heading"><h2>Timeline revisions</h2><span>{state?.version ? `Revision ${state.version}` : 'No timeline saved'}</span></div>
      <div className="actions">
        <button disabled={!!importReason} aria-describedby={importReason ? "timeline-import-reason" : undefined} onClick={() => {
          if (!content || window.confirm('Import the current Storyboard as a new revision? Your current timing remains in history.')) void change('import');
        }}>{content ? 'Reimport Storyboard' : 'Import Storyboard'}</button>
        <button className="secondary" disabled={!!undoReason} title={undoReason ?? undefined} onClick={() => void change('undo')}>Undo</button>
        <button className="secondary" disabled={!!redoReason} title={redoReason ?? undefined} onClick={() => void change('redo')}>Redo</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {state && <p className="muted">{seconds(previewFrames)} s preview · Outro at {seconds(outroFrom)} s</p>}
      {importReason && <p className="muted" id="timeline-import-reason">{importReason}</p>}
      {state?.storyboardChanged && <p className="muted">Storyboard assignments or scene timing changed. Reimport to use the current Storyboard.</p>}
      {!!state?.history.length && <details><summary>Revision history</summary><ol>
        {state.history.map(({ version, parent, operation }) => <li key={version}>Revision {version} · {operation}{parent !== null && ` · from ${parent}`}</li>)}
      </ol></details>}
    </section>
    {content && state && scene && <>
      <section className="card panel">
        <div className="panel-heading"><h2>Track timing</h2><span>{seconds(position)} s · frame {position} of {previewFrames - 1}</span></div>
        <label>Timeline playhead <input aria-label="Timeline playhead" type="range" min="0" max={previewFrames - 1}
          value={position} onChange={(event) => seek(event.target.valueAsNumber)} /></label>
        <div className="timeline-tracks">
          <div className="timeline-marker-column" aria-hidden="true"><span style={{ left: segment(position, 0).left }} /></div>
          <b>Narration</b><div className="timeline-lane"><span className="timeline-segment" style={segment(0, content.narrationFrames)}>Approved take</span></div>
          <b>Video footage</b><div className="timeline-lane">{content.scenes.filter((item) => item.fillFromStoryboard && !item.clips.length)
            .map((item) => <span key={'pending-' + item.index} className="timeline-segment" style={segment(item.from, item.frames)}
              title="Approval required before footage can appear in the final export.">Scene {item.index + 1} · footage pending</span>)}
            {content.scenes.flatMap((item) => item.clips.map((part, index) =>
            <button key={part.id} type="button" className="timeline-segment" style={segment(part.from, part.frames)}
              title={state.assets.find(({ id }) => id === part.asset)?.title ?? 'Missing footage'}
              aria-label={`Scene ${item.index + 1} clip ${index + 1}`} aria-pressed={part.id === clip?.id} onClick={() => {
                setSceneIndex(item.index); setClipId(part.id); seek(part.from);
              }}>{item.index + 1}.{index + 1}</button>))}</div>
          <b>Motion graphics</b><div className="timeline-lane">{content.scenes.map((item) => <button key={item.index} type="button"
            className="timeline-segment" style={segment(item.from, item.frames)} aria-pressed={item.index === scene.index}
            onClick={() => { setSceneIndex(item.index); setClipId(''); seek(item.from); }}>{item.motion ? 'Scene ' : 'Off · '}{item.index + 1}</button>)}</div>
          <b>Branding and outro</b><div className="timeline-lane">
            <span className="timeline-segment" style={segment(0, outroFrom)}>Y4 branding</span>
            <button className="timeline-segment" title="Follow Me" style={segment(outroFrom, previewFrames - outroFrom)}
              onClick={() => seek(outroFrom)} aria-label="Seek to Follow Me outro">↗</button>
          </div>
        </div>
        {state.issues.length ? <ul aria-label="Timeline issues">{state.issues.map(({ code, message }, index) =>
          <li key={`${code}-${index}`}>{message}</li>)}</ul> : <p role="status">Timing checks passed.</p>}
        {!state.hasLogo && <p className="muted">Set the original Y4 logo in Design Studio.</p>}
      </section>
      <div className="design-workbench">
        <section className="card panel">
          <h2>Seek preview</h2>
          <label>Orientation <select value={format} onChange={(event) => setFormat(event.target.value as Format)}>
            <option value="landscape">Landscape</option><option value="portrait">Portrait</option>
          </select></label>
          <div className={`timeline-preview ${format}`}>
            {visible ? <video ref={video} muted preload="metadata" onLoadedMetadata={(event) => { event.currentTarget.currentTime = videoTime; }}
              style={{ objectFit: visible.framing[format] }}
              src={`y4-media://design/clip/${project}/${visible.id}`} />
              : <p>{position >= outroFrom ? 'Follow Me'  : 'No moving footage at the playhead'}</p>}
          </div>
          {visible && <p>{state.assets.find(({ id }) => id === visible.id)?.generated ? 'AI-generated illustration' : 'Approved moving footage'}</p>}
          {state.narrationUrl && <div><audio ref={audio} aria-label="Approved timeline narration" controls preload="metadata" src={state.narrationUrl}
            onLoadedMetadata={() => {
              if (audio.current) audio.current.currentTime = Math.min(position / fps, audio.current.duration);
            }}
            onTimeUpdate={(event) => {
              const element = event.currentTarget;
              if (!element.paused || (element.seeking && element.currentTime < element.duration)) {
                setPlayhead(Math.min(previewFrames - 1, Math.floor(element.currentTime * fps)));
              }
            }} /></div>}
          <p className="muted">Local source preview. Use Design Studio to see the animated template and original Y4 logo.</p>
        </section>
        <section className="card panel">
          <h2>Timing controls</h2>
          <div className="actions">
            <button className="secondary" disabled={busy} onClick={() => void change({ kind: 'design-all', mode: 'automatic', format })}>
              Recommend designs for all scenes
            </button>
            <button className="secondary" disabled={busy || !content.scenes.some(({ template }) => template)}
              onClick={() => void change({ kind: 'design-all', mode: 'reset', format })}>Use project design for all scenes</button>
          </div>
          <label>Scene <select value={scene.index} onChange={(event) => {
            const index = Number(event.target.value);
            setSceneIndex(index); setClipId(''); seek(content.scenes.find((item) => item.index === index)?.from ?? 0);
          }}>
            {content.scenes.map(({ index }) => <option key={index} value={index}>Scene {index + 1}</option>)}
          </select></label>
          <p>{scene.narration}</p>
          <form key={`scene-${scene.index}-${state.epoch}`} onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void change({ kind: 'scene', scene: scene.index, frames: Number(data.get('frames')), motion: data.has('motion') });
          }}>
            <label>Scene duration in frames <input required name="frames" type="number" min="1" max={totalFrames} defaultValue={scene.frames} /></label>
            <label><input name="motion" type="checkbox" defaultChecked={scene.motion} /> Enable scene motion graphics</label>
            <button disabled={busy}>Save scene</button>
          </form>
          {!isBrandingScene(content, scene.index) && <label>Scene design
            <select disabled={busy} value={scene.template ?? ''} onChange={(event) => {
              const selection = event.target.value;
              void change({ kind: 'design', scene: scene.index, format, template: selection === 'automatic' ? selection : (selection || null) as TemplateId | null });
            }}>
              <option value="">Project default</option>
              <option value="automatic">Recommend a design for this scene</option>
              {catalog.map(({ id, name, engine }) => <option key={id} value={id}>{name} · {engine}</option>)}
            </select>
          </label>}
          {!isBrandingScene(content, scene.index) && <SceneTypography key={`${scene.index}/${state.epoch}`}
            value={scene.typography} title={state.publicationHeadline} format={format} busy={busy} category={catalog.find(({ id }) => id === scene.template)?.category ?? ''}
            save={(typography) => void change({ kind: 'typography', scene: scene.index, typography: typography ?? null })} />}
          {isBrandingScene(content, scene.index) ? <p>The branded Follow Me outro needs no external footage.</p> : <>
          <label>Clip <select value={clip?.id ?? ''} onChange={(event) => setClipId(event.target.value)}>
            <option value="">Add approved clip</option>
            {scene.clips.map(({ id, asset }, index) => <option key={id} value={id}>{index + 1} · {state.assets.find((item) => item.id === asset)?.title ?? 'Missing footage'}</option>)}
          </select></label>
          <form key={`${scene.index}-${clip?.id}-${state.epoch}`} onSubmit={(event) => {
            const values = timing(event);
            void change(clip ? { kind: 'clip', scene: scene.index, clip: clip.id, ...values }
              : { kind: 'add', scene: scene.index, ...values });
          }}>
            {!clip && <label>Approved footage <select name="asset" required defaultValue=""><option value="">Choose footage</option>
              {state.assets.filter(({ scenes }) => scenes === null || scenes.includes(scene.index)).map(({ id, title, frames, generated }) =>
                <option key={id} value={id}>{title} · {frames} frames{generated ? ' · AI illustration' : ''}</option>)}
            </select></label>}
            <label>Clip start frame <input required name="from" type="number" min="0" max={totalFrames - 1} defaultValue={clip?.from ?? scene.from} /></label>
            <label>Clip duration in frames <input required name="frames" type="number" min="1" max={totalFrames} defaultValue={clip?.frames ?? scene.frames} /></label>
            <label>Source in-point in frames <input required name="trim" type="number" min="0" max={3600} defaultValue={clip?.trim ?? 0} /></label>
            <div className="actions"><button disabled={busy}>{clip ? 'Save clip' : 'Add clip'}</button>
              {clip && <button type="button" className="secondary" disabled={busy}
                onClick={() => void change({ kind: 'remove', scene: scene.index, clip: clip.id })}>Remove clip</button>}
            </div>
          </form>
          </>}
        </section>
      </div>
    </>}
  </>;
}

function SceneTypography({ value, title, format, category, busy, save }: {
  value?: TypographySettings; title: string; format: Format; category: string; busy: boolean;
  save: (value?: TypographySettings) => void;
}) {
  const [draft, setDraft] = useState(value);
  return <>
    <TypographyStudio value={draft} change={setDraft} title={title} format={format} category={category} disabled={busy} />
    {JSON.stringify(value) !== JSON.stringify(draft) &&
      <button type="button" className="secondary" disabled={busy} onClick={() => save(draft)}>Save scene typography</button>}
  </>;
}
