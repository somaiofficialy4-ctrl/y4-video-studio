import { useEffect, useRef, useState } from 'react';
import type { Project } from '../contracts.ts';
import { platformPresets, platforms, type Platform, type ThumbnailRevision, type ThumbnailSpec, type ThumbnailState } from '../publishing-contracts.ts';
import { thumbnailById, thumbnailCatalog, thumbnailSize } from '../thumbnail/catalog.ts';
import { ThumbnailArt } from '../thumbnail/art.tsx';
import { designsById, effectsById, fonts } from '../typography/catalog.ts';

function displayError(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The local thumbnail operation failed.';
}
function defaults(state: ThumbnailState, platform: Platform = 'youtube'): ThumbnailSpec {
  return { template: state.recommendation, platform, format: platformPresets[platform].format,
    headline: state.headline, typography: { design: 'automatic' }, background: '#FFFFFF',
    image: null, x: 50, y: 50, zoom: 100, framing: 'cover', logo: 'left' };
}
const groups = [...new Set(thumbnailCatalog.map(({ category }) => category))].sort();
const perPage = 12;

export default function ThumbnailPage({ projects, initialProject, openFlow }: {
  projects: Project[]; initialProject: string; openFlow: (project: string) => void;
}) {
  const [chosen, setChosen] = useState('');
  const project = chosen || initialProject || projects[0]?.id;
  return <div className="ai-stack">
    <section className="card panel"><label>Project <select value={project ?? ''} onChange={(event) => setChosen(event.target.value)}>
      {projects.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
    </select></label></section>
    {project && <ThumbnailWorkspace key={project} project={project} openFlow={openFlow} />}
  </div>;
}

export function ThumbnailWorkspace({ project, openFlow }: { project: string; openFlow: (project: string) => void }) {
  const api = window.studioPhase9;
  const [state, setState] = useState<ThumbnailState>();
  const [head, setHead] = useState<ThumbnailRevision>();
  const [spec, setSpec] = useState<ThumbnailSpec>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const [guides, setGuides] = useState(true);
  const [capture, setCapture] = useState('');
  const [seconds, setSeconds] = useState('1');
  const [rights, setRights] = useState('');
  const [flow, setFlow] = useState('');
  const preview = useRef<HTMLDivElement>(null);
  const [previewWidth, setPreviewWidth] = useState(400);

  function loadRevision(value: ThumbnailRevision | undefined, next: ThumbnailState) {
    setHead(value);
    setSpec(value?.spec ?? defaults(next));
    setReview(false);
  }

  useEffect(() => {
    let live = true;
    void api.thumbnail(project).then((next) => {
      if (live) { setState(next); loadRevision(next.alternatives[0], next); }
    }).catch((reason: unknown) => { if (live) setError(displayError(reason)); });
    return () => { live = false; };
  }, [api, project]);

  useEffect(() => {
    const node = preview.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setPreviewWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [!!spec]);

  async function run(label: string, action: () => Promise<ThumbnailState>, update?: (next: ThumbnailState) => void) {
    setBusy(label);
    setError('');
    try { const next = await action(); setState(next); update?.(next); }
    catch (reason) { setError(displayError(reason)); }
    finally { setBusy(''); }
  }

  if (!state || !spec) return <section className="card panel"><p role={error ? 'alert' : 'status'}>{error || 'Loading thumbnails…'}</p></section>;
  const current = head && state.alternatives.find(({ id }) => id === head.id);
  const dirty = !current || JSON.stringify(current.spec) !== JSON.stringify(spec);
  const size = thumbnailSize[spec.format];
  const scale = Math.min(previewWidth / size.width, 560 / size.height);
  const image = state.assets.find(({ id }) => id === spec.image)?.url;
  const disabled = !!busy || !state.ready;
  const update = (patch: Partial<ThumbnailSpec>) => { setSpec({ ...spec, ...patch }); setReview(false); };
  const text = (patch: Partial<ThumbnailSpec['typography']>) => update({ typography: { ...spec.typography, ...patch } });
  const color = (label: string, value: string, apply: (color: string) => void) =>
    <label>{label} <input type="color" value={value} onChange={(event) => apply(event.target.value)} /></label>;
  const shift = (label: string, key: 'x' | 'y' | 'zoom', min: number, max: number) =>
    <label>{label} <input type="range" min={min} max={max} value={spec[key]} onChange={(event) => update({ [key]: Number(event.target.value) })} /></label>;
  function saved(next: ThumbnailState) {
    loadRevision(next.alternatives.find(({ alternative }) => alternative === head?.alternative) ?? next.alternatives[0], next);
  }
  function captureAsset(kind: 'file' | 'footage' | 'master' | 'flow') {
    const previous = new Set(state?.assets.map(({ id }) => id));
    void run('Preparing image…', () => api.thumbnailAsset({ project, kind, rights, seconds: Number(seconds),
      format: spec?.format, id: kind === 'footage' ? capture : kind === 'flow' ? flow : undefined }), (next) => {
      const added = next.assets.find(({ id }) => !previous.has(id));
      if (added) update({ image: added.id });
    });
  }

  return <section className="card panel">
    <h2>Thumbnail Studio</h2>
    {!state.ready && <p>Approve the current publication script to save and render thumbnails.</p>}
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">{busy} <button className="secondary" onClick={() => void api.cancel(project)}>Cancel local processing</button></p>}
    <div className="phase9-editor">
      <div>
        <div ref={preview} className="phase9-preview" style={{ height: size.height * scale }}>
          <div style={{ width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
            <ThumbnailArt spec={spec} image={image} logo={state.logo} guides={guides} />
          </div>
        </div>
        <label><input type="checkbox" checked={guides} onChange={(event) => setGuides(event.target.checked)} /> Show publisher crop guides</label>
        {current?.preview && !dirty && <details><summary>Rendered thumbnail</summary>
          <img className="phase9-rendered" alt="Rendered thumbnail for approval" src={current.preview} />
        </details>}
      </div>
      <div className="form">
        <label>Alternative <select value={head?.id ?? ''} onChange={(event) => loadRevision(state.alternatives.find(({ id }) => id === event.target.value), state)}>
          <option value="">New alternative</option>
          {state.alternatives.map((item) => <option key={item.id} value={item.id}>{platformPresets[item.spec.platform].label} · {item.spec.headline} · {item.approved ? 'approved' : 'draft'}</option>)}
        </select></label>
        <fieldset disabled={disabled}>
          <label>Platform and orientation <select value={spec.platform} onChange={(event) => {
            const platform = event.target.value as Platform; update({ platform, format: platformPresets[platform].format });
          }}>{platforms.map((platform) => <option key={platform} value={platform}>{platformPresets[platform].label} · {platformPresets[platform].format}</option>)}</select></label>
          <label>Headline <input value={spec.headline} maxLength={100} onChange={(event) => update({ headline: event.target.value })} /></label>
          <label>Typography preset <select value={spec.typography.design} onChange={(event) => text({ design: event.target.value })}>
            <option value="automatic">Automatic</option>{[...designsById].map(([id, entry]) => <option key={id} value={id}>{entry.name}</option>)}
          </select></label>
          <label>Font family <select value={spec.typography.font ?? ''} onChange={(event) => text({ font: event.target.value || undefined })}>
            <option value="">Preset font</option>{fonts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <label>Text effect <select value={spec.typography.effect ?? ''} onChange={(event) => text({ effect: event.target.value || undefined })}>
            <option value="">Preset effect</option>{[...effectsById].map(([id, effect]) => <option key={id} value={id}>{effect.name}</option>)}
          </select></label>
          <label>Text size <input type="range" min={60} max={135} value={spec.typography.size ?? 100} onChange={(event) => text({ size: Number(event.target.value) })} /></label>
          <label>Text alignment <select value={spec.typography.align ?? ''} onChange={(event) => text({ align: (event.target.value || undefined) as ThumbnailSpec['typography']['align'] })}>
            <option value="">Layout</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
          </select></label>
          <label>Text position <select value={spec.typography.position ?? ''} onChange={(event) => text({ position: (event.target.value || undefined) as ThumbnailSpec['typography']['position'] })}>
            <option value="">Layout</option><option value="top">Top</option><option value="center">Center</option><option value="bottom">Bottom</option>
          </select></label>
          {color('Text color', spec.typography.color ?? '#0f283e', (value) => text({ color: value }))}
          {color('Gradient end', spec.typography.gradient ?? '#175c7d', (value) => text({ gradient: value }))}
          <button className="secondary" onClick={() => text({ gradient: undefined })}>Clear gradient</button>
          {(['outline', 'shadow'] as const).map((name) => <label key={name}><input type="checkbox" checked={!!spec.typography[name]}
            onChange={(event) => text({ [name]: event.target.checked })} /> {name === 'outline' ? 'Outline' : 'Shadow'}</label>)}
          {color('Background', spec.background, (value) => update({ background: value }))}
          <label>Image <select value={spec.image ?? ''} onChange={(event) => update({ image: event.target.value || null })}>
            <option value="">Local graphic</option>{state.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.label}</option>)}
          </select></label>
          {shift('Image horizontal position', 'x', 0, 100)}{shift('Image vertical position', 'y', 0, 100)}{shift('Image zoom', 'zoom', 100, 250)}
          <label>Image framing <select value={spec.framing} onChange={(event) => update({ framing: event.target.value as ThumbnailSpec['framing'] })}>
            <option value="cover">Crop to fit</option><option value="contain">Keep entire image</option>
          </select></label>
          <label>Y4 logo <select value={spec.logo} onChange={(event) => update({ logo: event.target.value as ThumbnailSpec['logo'] })}>
            <option value="left">Top left</option><option value="right">Top right</option>
          </select></label>
          <div className="actions">
            <button disabled={!dirty} onClick={() => void run('Saving thumbnail…', () => api.thumbnailSave({ project, head: head?.id ?? null, spec }), saved)}>Save revision</button>
            <button className="secondary" onClick={() => void run('Saving alternative…', () => api.thumbnailSave({ project, head: null, spec }),
              (next) => loadRevision(next.alternatives[0], next))}>Save as alternative</button>
            <button className="secondary" onClick={() => update(defaults(state, spec.platform))}>Reset controls</button>
          </div>
        </fieldset>
        {current && <div className="actions">
          <button className="secondary" disabled={!current.parent || disabled} onClick={() => void run('Restoring revision…', () =>
            api.thumbnailHead({ project, id: current.parent!, head: current.id }), saved)}>Undo</button>
          {state.history.filter(({ parent }) => parent === current.id).slice(0, 3).map((child) =>
            <button key={child.id} className="secondary" disabled={disabled} onClick={() => void run('Restoring revision…', () =>
              api.thumbnailHead({ project, id: child.id, head: current.id }), saved)}>Redo · {new Date(child.created).toLocaleTimeString()}</button>)}
          <button disabled={disabled || dirty} onClick={() => void run('Rendering thumbnail locally…', () =>
            api.thumbnailRender({ project, id: current.id }), saved)}>Render thumbnail</button>
        </div>}
        {current?.preview && !dirty && <div className="actions">
          <label><input type="checkbox" checked={review} onChange={(event) => setReview(event.target.checked)} /> I reviewed the rendered headline, rights, readability and crop.</label>
          <button disabled={disabled || !review || current.approved} onClick={() => void run('Approving thumbnail…', () =>
            api.thumbnailApprove({ project, id: current.id, confirmed: review }), saved)}>{current.approved ? 'Thumbnail approved' : 'Approve thumbnail'}</button>
        </div>}
      </div>
    </div>
    <details><summary>Capture or import an image</summary>
      <div className="actions">
        <label>Image source and permission <input value={rights} maxLength={600} onChange={(event) => setRights(event.target.value)} /></label>
        <button disabled={disabled || !rights.trim()} className="secondary" onClick={() => captureAsset('file')}>Import image</button>
        <label>Frame time (seconds) <input type="number" min={0} step=".1" value={seconds} onChange={(event) => setSeconds(event.target.value)} /></label>
        <label>Approved footage <select value={capture} onChange={(event) => setCapture(event.target.value)}><option value="">Choose footage</option>
          {state.footage.map(({ id, title, duration }) => <option key={id} value={id}>{title} · {duration.toFixed(1)} s</option>)}</select></label>
        <button disabled={disabled || !capture} className="secondary" onClick={() => captureAsset('footage')}>Capture footage frame</button>
        <button disabled={disabled || !state.masters} className="secondary" onClick={() => captureAsset('master')}>Capture verified master frame</button>
        <label>Approved Flow image <select value={flow} onChange={(event) => setFlow(event.target.value)}><option value="">Choose Flow image</option>
          {state.flowImages.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></label>
        <button disabled={disabled || !flow} className="secondary" onClick={() => captureAsset('flow')}>Use approved Flow image</button>
        <button className="secondary" onClick={() => openFlow(project)}>Open Google Flow Studio</button>
      </div>
    </details>
    <TemplateGallery state={state} format={spec.format} selected={spec.template} disabled={disabled} select={(template) => update({ template })}
      favorite={(template, favorite) => void run('Saving template preference…', () => api.thumbnailFavorite({ project, template, favorite }))} />
  </section>;
}

function TemplateGallery({ state, format, selected, disabled, select, favorite }: {
  state: ThumbnailState; format: ThumbnailSpec["format"]; selected: string; disabled: boolean; select: (id: string) => void; favorite: (id: string, value: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const favorites = new Set(state.favorites);
  const matches = thumbnailCatalog.filter((item) => (!category || item.category === category) &&
    (!filter || (filter === 'favorites' ? favorites.has(item.id) : filter === 'recent' ? state.recent.includes(item.id) : item.engine === filter)) &&
    `${item.name} ${item.category}`.toLowerCase().includes(search.trim().toLowerCase()));
  const max = Math.max(0, Math.ceil(matches.length / perPage) - 1);
  const current = Math.min(page, max);
  return <details open><summary>Thumbnail templates</summary>
    <div className="actions">
      <label>Search templates <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} /></label>
      <label>Category <select value={category} onChange={(event) => { setCategory(event.target.value); setPage(0); }}>
        <option value="">All categories</option>{groups.map((group) => <option key={group}>{group}</option>)}</select></label>
      <label>Filter <select value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }}>
        <option value="">All</option><option>Remotion</option><option>HyperFrames</option><option value="favorites">Favorites</option><option value="recent">Recent</option>
      </select></label>
      <button className="secondary" disabled={disabled} onClick={() => select(state.recommendation)}>Use recommendation</button>
      <button className="secondary" disabled={disabled || !matches.length} onClick={() => select(matches[Math.floor(Math.random() * matches.length)].id)}>Random template</button>
    </div>
    <div className="phase9-gallery">{matches.slice(current * perPage, (current + 1) * perPage).map((item) =>
      <article key={item.id}>
        <img src={`template-thumbnails/${item.id}-${format}.webp`} alt="" loading="lazy" />
        <button disabled={disabled} aria-pressed={selected === item.id} onClick={() => select(item.id)}>{item.name}</button>
        <span>{item.engine}</span>
        <button className="secondary" disabled={disabled} aria-label={`${favorites.has(item.id) ? 'Remove favorite' : 'Favorite'} ${item.name}`}
          onClick={() => favorite(item.id, !favorites.has(item.id))}>{favorites.has(item.id) ? '★' : '☆'}</button>
      </article>)}</div>
    <div className="actions">
      <button className="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span>{matches.length} layouts · Page {current + 1} of {max + 1} · {thumbnailById.get(selected)?.name}</span>
      <button className="secondary" disabled={current === max} onClick={() => setPage(current + 1)}>Next</button>
    </div>
  </details>;
}
