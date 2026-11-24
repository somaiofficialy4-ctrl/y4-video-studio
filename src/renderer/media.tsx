import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import type { MediaApi, MediaAsset, MediaCandidate, MediaProgress, MediaSearchAttempt, FootageKind, MediaState, Orientation } from '../media-contracts.ts';
import { narrationLimit } from '../voice-contracts.ts';

declare global { interface Window { studioMedia: MediaApi } }
const media = window.studioMedia;
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The media operation failed.';

const footageLabel: Record<FootageKind, string> = {
  'product-demo': 'Possible product demonstration · verify the clip',
  'product-related': 'Product mentioned · demonstration unverified',
  stock: 'Generic stock footage',
};

export function MediaPage({ projects, initialProject, storyboard = false }: {
  projects: Project[]; initialProject: string; storyboard?: boolean;
}) {
  const [project, setProject] = useState(initialProject || projects[0]?.id || '');
  const [state, setState] = useState<MediaState | null>(null);
  const [keywords, setKeywords] = useState('');
  const [diagnostics, setDiagnostics] = useState<MediaSearchAttempt[]>([]);
  const [items, setItems] = useState<MediaCandidate[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<MediaProgress | null>(null);
  const [searchScene, setSearchScene] = useState('');
  const [selected, setSelected] = useState('');
  const [tab, setTab] = useState<'local' | 'download' | 'record'>('local');
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [permission, setPermission] = useState('');
  const [reuse, setReuse] = useState('');
  const [allowed, setAllowed] = useState(false);
  const [orientation, setOrientation] = useState<Orientation>('landscape');
  const [demo, setDemo] = useState('');
  useEffect(() => {
    if (!project) return;
    let live = true;
    void media.state(project).then((next) => { if (live) setState(next); })
      .catch((failure: unknown) => { if (live) setError(errorText(failure)); });
    return () => { live = false; };
  }, [project]);

  useEffect(() => {
    if (!busy || !project) return;
    let live = true;
    const timer = window.setInterval(() => {
      void media.progress(project).then((next) => { if (live) setProgress(next); }).catch(() => {});
    }, 350);
    return () => { live = false; window.clearInterval(timer); };
  }, [busy, project]);

  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true); setNotice(''); setError('');
    try { await work(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); setProgress(null); }
  }
  async function saved(asset: MediaAsset | null, requested?: MediaCandidate) {
    if (!asset) return;
    setState(await media.state(project));
    setSelected(asset.id);
    setNotice(requested && requested.page !== asset.source
      ? `${requested.provider ?? 'Wikimedia Commons'} could not supply the selected clip. Review the alternative footage and its license in the Media Library.`
      : 'Clip is in the Media Library.');
  }
  const scene = searchScene === '' ? undefined : Number(searchScene);
  const providers = [...new Set(items.flatMap(({ provider }) => provider ? [provider] : []))];
  const clip = state?.assets.find(({ id }) => id === selected);
  const savedProvider = clip?.provider;

  return <div className="ai-stack">
    <section className="card panel">
      <label>Project<select value={project} disabled={busy} onChange={(event) => {
        setProject(event.target.value); setSearchScene(''); setKeywords(''); setDiagnostics([]); setState(null); setItems([]); setSelected(''); setNotice(''); setError('');
      }}>
        <option value="">Select a project</option>
        {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      {busy && <p className="muted" role="status"> {progress?.message ?? 'Working on media…'}
        {!!progress?.received && ` ${(progress.received / 1048576).toFixed(1)} MiB`}
        {!!progress?.total && ` of ${(progress.total / 1048576).toFixed(1)} MiB`}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
    </section>
    {state && <section className="card panel">
      <div className="panel-heading"><h2>Scene footage</h2>
        <button className="primary" disabled={!state.ready || busy}
          onClick={() => void run(async () => { setState(await media.plan(project)); setSearchScene(''); setItems([]); setDiagnostics([]); })}>Plan scenes</button></div>
      {state.voiceDuration != null && <p className="muted">Estimated segment boundaries use {state.voiceDuration.toFixed(2)} seconds of approved narration.</p>}
      {state.voiceDuration !== null && state.voiceDuration > narrationLimit &&
        <p className="error">Narration exceeds the {narrationLimit}-second footage budget. Shorten the script and approve a new take.</p>}
      {!state.ready && <p className="muted">Approve the current script and voiceover to plan scenes.</p>}
      {state.ready && !state.scenes.length && <p className="muted">Generate a scene plan to see which clips are needed.</p>}
      {state.scenes.map((scene) => <article className="research-row" key={scene.index}>
        <h3>{scene.start.toFixed(1)}–{scene.end.toFixed(1)} s</h3><p>{scene.narration}</p>
        <p>Landscape · {state.assets.find(({ id }) => id === scene.landscape)?.title ?? 'Missing approved moving footage'}</p>
        <p>Portrait · {state.assets.find(({ id }) => id === scene.portrait)?.title ?? 'Missing approved moving footage'}</p>
      </article>)}
    </section>}
    {!!project && !storyboard && <section className="card panel form">
      <div className="panel-heading"><h2>Acquire moving footage</h2>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          const next = await media.discover(project, scene, keywords.trim());
          setItems(next.items); setDiagnostics(next.diagnostics); setNotice(next.note);
        })}>Discover footage</button></div>
      {!!state?.scenes.length && <label>Search footage for<select value={searchScene} disabled={busy} onChange={(event) => {
        setSearchScene(event.target.value); setItems([]); setDiagnostics([]); setNotice('');
      }}>
        <option value="">Whole project</option>
        {state.scenes.map(({ index, start, end }) => <option key={index} value={index}>
          Scene {index + 1} · {start.toFixed(1)}–{end.toFixed(1)} s
        </option>)}
      </select></label>}
      <label>Manual English keywords (optional)<input value={keywords} maxLength={100} disabled={busy}
        placeholder="e.g. smartphone app tutorial" onChange={(event) => {
          setKeywords(event.target.value); setItems([]); setDiagnostics([]); setNotice('');
        }} /></label>
      {!!diagnostics.length && <details>
        <summary>Search diagnostics ({diagnostics.length})</summary>
        {diagnostics.map((attempt, index) => <div className="research-row" key={index}>
          <p>{attempt.provider} · “{attempt.query}” · {attempt.tier} · {attempt.status}</p>
          <p>{attempt.message ?? `${attempt.received} received, ${attempt.accepted} suitable`}</p>
          {Object.entries(attempt.rejected).map(([reason, count]) => <p className="muted" key={reason}>{count} · {reason}</p>)}
          {attempt.rejectedClips?.map(({ title, reason }, index) => <p className="muted" key={index}>{title} · {reason}</p>)}
        </div>)}
      </details>}
      {providers.map((provider) => <button key={provider} className="secondary" disabled={busy}
        onClick={() => void run(() => media.providerLink(provider))}>Footage provided by {provider}</button>)}
      {items.map((item) => <article className="research-row" key={item.id}>
        <h3>{item.title}</h3>{item.footageKind && <p>{footageLabel[item.footageKind]}</p>}<p>{item.license} · {item.attribution}</p><p className="source-url">{item.page}</p>
        <button className="secondary" disabled={busy} onClick={() => void run(async () =>
          saved(await media.download({ project, candidateId: item.id, scene, keywords: keywords.trim() }), item))}>Download for review</button>
      </article>)}
      <fieldset disabled={busy}>
        <label>Acquisition type<select value={tab} onChange={(event) => {
          setTab(event.target.value as typeof tab); setAllowed(false); setSource(''); setPermission('');
        }}>
          <option value="local">Local video</option><option value="record">Record a public website</option>
          <option value="download">Authorized direct download</option>
        </select></label>
        {tab !== 'record' && <label>Clip title<input maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>}
        <label>{tab === 'download' ? 'Direct video URL' : 'Source URL'}<input value={source} maxLength={2048}
          placeholder="https://" onChange={(event) => setSource(event.target.value)} /></label>
        <label>Reuse permission and attribution<textarea rows={2} maxLength={800} value={permission}
          placeholder="Record the license or authorization. A blank note leaves rights unverified."
          onChange={(event) => setPermission(event.target.value)} /></label>
        {tab === 'record' && <>
          <label>Orientation<select value={orientation} onChange={(event) => setOrientation(event.target.value as Orientation)}>
            <option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></label>
          <label>Public tab to demonstrate (optional)<input value={demo} maxLength={100} onChange={(event) => setDemo(event.target.value)} /></label>
          <label className="check"><input type="checkbox" checked={allowed} onChange={(event) => setAllowed(event.target.checked)} />
            I’m allowed to capture this public page.</label>
        </>}
        {tab === 'local' && <button className="primary" onClick={() => void run(async () =>
          saved(await media.importVideo({ project, title, source: source.trim() || null, permission })))}>Import video</button>}
        {tab === 'download' && <button className="primary" disabled={!source.trim() || !title.trim() || !permission.trim()}
          onClick={() => void run(async () => saved(await media.download({ project, url: source, title, permission })))}>Download video</button>}
        {tab === 'record' && <button className="primary" disabled={!allowed || !source.trim()} onClick={() => void run(async () =>
          saved(await media.record({ project, url: source, orientation, permission, captureAllowed: allowed, demo })))}>Record website</button>}
      </fieldset>
    </section>}
    {state && !storyboard && <section className="card panel">
      <h2>Saved clips</h2>
      {!state.assets.length && <p className="muted">No moving footage saved for this project.</p>}
      {state.assets.length > 0 && <label>Preview clip<select value={selected} onChange={(event) => { setSelected(event.target.value); setReuse(''); }}>
        <option value="">Select a clip</option>{state.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
      </select></label>}
      {clip && <article className="research-row">
        <h3>{clip.title}</h3><p>{clip.kind} · {clip.duration.toFixed(2)} seconds · {clip.width} × {clip.height} · {clip.codec}</p>
        <p>{clip.status} · {clip.rights === 'unverified' ? 'Reuse rights unverified' : clip.license}</p>
        {clip.footageKind && <p>{footageLabel[clip.footageKind]}</p>}
        {clip.source && <p className="source-url">{clip.source}</p>}
        {savedProvider && <button className="secondary" disabled={busy}
          onClick={() => void run(() => media.providerLink(savedProvider))}>Footage provided by {savedProvider}</button>}
        <video className="media-preview" key={clip.id} controls muted preload="metadata" src={`y4-media://preview/${clip.id}`}
          onError={() => setError('The stored video preview could not be played.')} />
        {clip.rights === 'unverified' && <label>Verified reuse permission<input maxLength={800} value={reuse}
          onChange={(event) => setReuse(event.target.value)} /></label>}
        <div className="actions">
          <button className="primary" disabled={busy || clip.status === 'approved' || (clip.rights === 'unverified' && !reuse.trim())}
            onClick={() => void run(async () => { await media.review({ project, id: clip.id, approve: true, permission: reuse }); setState(await media.state(project)); })}>Approve clip</button>
          <button className="secondary" disabled={busy || clip.status === 'rejected'}
            onClick={() => void run(async () => { await media.review({ project, id: clip.id, approve: false, permission: '' }); setState(await media.state(project)); })}>Reject clip</button>
        </div>
      </article>}
    </section>}
  </div>;
}
