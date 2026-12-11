import { productIntents } from '../product-intents.ts';
import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import { maxBatchReview, maxSceneClips, type FootageBatch, type FootageGrant, type MediaScene, type MediaApi, type MediaAsset, type MediaCandidate, type MediaProgress, type MediaSearchAttempt, type FootageKind, type MediaState, type Orientation } from '../media-contracts.ts';
import { fps, type DesignState } from '../design/contracts.ts';
import { narrationTimingIssue } from '../design/timing.ts';

declare global { interface Window { studioMedia: MediaApi } }
const media = window.studioMedia;
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The media operation failed.';

const footageLabel: Record<FootageKind, string> = {
  'product-demo': 'Possible product demonstration · verify the clip',
  'product-related': 'Product mentioned · demonstration unverified',
  stock: 'Generic stock footage',
  'official-recording': 'Recording of an official website',
  'authorized-promo': 'Authorized promotional download',
};

function SceneFootage({ scene, assets, assignable, busy, storyboard, assign }: {
  scene: MediaScene; assets: MediaAsset[]; assignable: string[]; busy: boolean; storyboard: boolean;
  assign: (assets: string[] | null) => void;
}) {
  const [format, setFormat] = useState<Orientation>('landscape');
  const length = scene.end - scene.start;
  const assigned = scene.clips.map(({ assetId }) => assetId);
  const approved = assets.filter(({ id, flow }) => assignable.includes(id) && (!flow || flow.scene === scene.index));
  const title = (id: string) => assets.find((asset) => asset.id === id)?.title ?? 'Unavailable clip';
  const sentences = scene.narration.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 20);
  const weights = sentences.map((sentence) => sentence.trim().split(/\s+/).length);
  const totalWeight = weights.reduce((sum, count) => sum + count, 0);
  const firstFrame = Math.round(scene.start * fps);
  const lastFrame = Math.round(scene.end * fps);
  let spoken = 0;
  const shots = sentences.map((sentence, index) => {
    const from = firstFrame + Math.round((lastFrame - firstFrame) * spoken / totalWeight);
    spoken += weights[index];
    const to = firstFrame + Math.round((lastFrame - firstFrame) * spoken / totalWeight);
    return { sentence, from, to };
  }).filter(({ from, to }) => to > from);
  const complete = length - scene.covered <= 0.000001;
  const coverage = complete ? 'Assigned' : scene.clips.length ? 'Partially covered' : 'Missing approved moving footage';

  function picker(label: string, index: number) {
    return <label>{label}<select value="" disabled={busy} onChange={(event) => {
      if (event.target.value) assign(index === assigned.length
        ? [...assigned, event.target.value]
        : assigned.map((id, position) => position === index ? event.target.value : id));
    }}>
      <option value="">Choose approved clip</option>
      {approved.filter(({ id }) => !assigned.includes(id)).map(({ id, title, duration }) =>
        <option key={id} value={id}>{title} · {duration.toFixed(2)} s</option>)}
    </select></label>;
  }

  if (scene.branding) return <article className="research-row">
    <h3>Scene {scene.index + 1} · Y4 outro</h3>
    <p>Follow Me · Uses the original Y4 logo and animated outro. No external footage needed.</p>
  </article>;
  return <article className="research-row">
    <h3>Scene {scene.index + 1} · {scene.start.toFixed(2)}–{scene.end.toFixed(2)} s</h3>
    <p>{scene.narration}</p>
    {shots.length > 1 && <details><summary>Suggested visual beats ({shots.length})</summary>
      <ol>{shots.map(({ sentence, from, to }) => <li key={from}>
        {(from / fps).toFixed(2)}–{(to / fps).toFixed(2)} s · {sentence}
        {productIntents(sentence).length > 0 && <p className="muted">Demonstrate {productIntents(sentence).join(' · ')}. Keep the active control readable in both formats.</p>}
      </li>)}</ol><p className="muted">Estimated sentence timing. Confirm the cuts while listening in Timeline Editor.</p>
    </details>}
    <p className={complete ? 'success' : 'muted'}><strong>{coverage}</strong> · {scene.covered.toFixed(2)} / {length.toFixed(2)} s
      {scene.mode === 'manual' && ' · Manual'}</p>
    {!!scene.clips.length && storyboard && <label>Preview framing<select value={format}
      onChange={(event) => setFormat(event.target.value as Orientation)}>
      <option value="landscape">Landscape · 16:9</option><option value="portrait">Portrait · 9:16</option>
    </select></label>}
    {!!scene.clips.length && <ol className="scene-clips">{scene.clips.map((clip, index) => <li key={clip.assetId}>
      <p>{title(clip.assetId)} · source {clip.sourceIn.toFixed(2)}–{(clip.sourceIn + clip.duration).toFixed(2)} s</p>
      {storyboard && <>
        <details>
          <summary>Preview clip</summary>
          <video className={`scene-preview ${format} ${clip.framing[format]}`} controls muted preload="none"
            src={`y4-media://preview/${clip.assetId}`}
            onPlay={({ currentTarget: video }) => {
              if (video.currentTime < clip.sourceIn || video.currentTime >= clip.sourceIn + clip.duration) {
                video.currentTime = clip.sourceIn;
              }
            }}
            onTimeUpdate={({ currentTarget: video }) => {
              const end = clip.sourceIn + clip.duration;
              if (!video.paused && video.currentTime >= end) {
                video.pause();
                video.currentTime = end;
              }
            }} />
        </details>
        {approved.some(({ id }) => !assigned.includes(id)) && picker(`Replace clip ${index + 1}`, index)}
        <button className="secondary" disabled={busy} onClick={() => assign(assigned.filter((id) => id !== clip.assetId))}>
          Remove clip {index + 1}</button>
      </>}
    </li>)}</ol>}
    {storyboard && assigned.length < maxSceneClips && approved.some(({ id }) => !assigned.includes(id)) &&
      picker(assigned.length ? 'Add another clip' : 'Assign clip', assigned.length)}
    {!!scene.suggestions.length && <>
      <p><strong>Suggested footage</strong> · {scene.suggestions.map(({ assetId }) => title(assetId)).join(' → ')} · {
        scene.suggestions.reduce((sum, clip) => sum + clip.duration, 0).toFixed(2)} s</p>
      <button className="secondary" disabled={busy} onClick={() => assign(null)}>Use suggested footage</button>
    </>}
  </article>;
}

function FootageAutomation({ project, state, busy, run, onState }: {
  project: string; state: MediaState; busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>; onState: (next: MediaState) => void;
}) {
  const [grants, setGrants] = useState<FootageGrant[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [report, setReport] = useState<FootageBatch['scenes']>([]);
  const eligibleIds = state.reviewClips.filter(({ id }) => selected.includes(id)).map(({ id }) => id);
  const needsPermission = grants.some(({ permission }) => !permission.trim());

  function changeGrant(id: string, update: Partial<FootageGrant>) {
    setGrants((current) => current.map((grant) => grant.sourceId === id ? { ...grant, ...update } : grant));
  }

  function review(approve: boolean) {
    const voice = state.voice;
    if (!voice) return;
    void run(async () => {
      onState(await media.reviewBatch({ project, voice, ids: eligibleIds, approve }));
      setSelected([]);
    });
  }

  return <section className="card panel form">
    <div className="panel-heading"><h2>Find footage</h2>
      <button className="primary" disabled={busy || !state.voice || needsPermission} onClick={() => {
        const voice = state.voice;
        if (!voice) return;
        void run(async () => {
          const result = await media.findAll({ project, voice, grants });
          onState(result.state);
          setReport(result.scenes);
          setSelected([]);
        });
      }}>Find footage for all scenes</button></div>
    {!!state.officialSources.length && <details>
      <summary>Official sources and reuse permission</summary>
      {state.officialSources.map((source) => {
        const grant = grants.find(({ sourceId }) => sourceId === source.id);
        return <div className="research-row" key={source.id}>
          <p><strong>{source.title}</strong> · {source.scenes.map((index) => `Scene ${index + 1}`).join(', ')}</p>
          <p className="source-url">{source.url}</p>
          <label className="check"><input type="checkbox" disabled={busy} checked={Boolean(grant)} onChange={(event) =>
            setGrants(event.target.checked ? [...grants, { sourceId: source.id, permission: '', allowPromo: false }]
              : grants.filter(({ sourceId }) => sourceId !== source.id))} />
            I have permission to record and reuse this page and its public demonstration links.</label>
          {grant && <>
            <label>Permission and attribution<textarea disabled={busy} maxLength={800} value={grant.permission}
              onChange={(event) => changeGrant(source.id, { permission: event.target.value })} /></label>
            <label className="check"><input type="checkbox" disabled={busy} checked={grant.allowPromo}
              onChange={(event) => changeGrant(source.id, { allowPromo: event.target.checked })} />
              My permission also covers downloading and reusing explicitly offered promotional clips.</label>
          </>}
        </div>;
      })}
    </details>}
    {!!report.length && <details open>
      <summary>Search results by scene</summary>
      {report.map(({ index, keywords, notes }) => <div className="research-row" key={index}>
        <strong>Scene {index + 1}</strong>
        {!!keywords.length && <p>{keywords.join(' · ')}</p>}
        {notes.map((note, offset) => <p className="muted" key={offset}>{note}</p>)}
      </div>)}
    </details>}
    {!!state.reviewClips.length && <>
      <div className="panel-heading"><h3>Review recommended clips</h3>
        <button className="secondary" disabled={busy} onClick={() =>
          setSelected(state.reviewClips.slice(0, maxBatchReview).map(({ id }) => id))}>Select recommended clips</button></div>
      {state.scenesPending.filter(({ index, covered }) => covered > (state.scenes.find((scene) => scene.index === index)?.covered ?? 0))
        .map(({ index, covered }) => <p key={index}>Scene {index + 1} · {covered.toFixed(2)} s of possible coverage after review</p>)}
      {state.reviewClips.map(({ id, scenes }) => {
        const asset = state.assets.find((candidate) => candidate.id === id);
        if (!asset) return null;
        return <article className="research-row" key={id}>
          <label className="check"><input type="checkbox" disabled={busy || (!selected.includes(id) && eligibleIds.length >= maxBatchReview)}
            checked={selected.includes(id)} onChange={(event) =>
              setSelected(event.target.checked ? [...eligibleIds, id] : eligibleIds.filter((value) => value !== id))} />
            {asset.title} · {scenes.map((index) => `Scene ${index + 1}`).join(', ')}</label>
          <p>{asset.footageKind && footageLabel[asset.footageKind]} · {asset.duration.toFixed(2)} s · {asset.license}</p>
          {asset.source && <p className="source-url">{asset.source}</p>}
          {asset.recordedPage && asset.recordedPage !== asset.source && <p className="source-url">Recorded page · {asset.recordedPage}</p>}
          {asset.recordedPage && asset.description && <p>{asset.description}</p>}
          {asset.downloadSource && <p className="source-url">{asset.downloadSource}</p>}
          <details><summary>Preview clip</summary><video className="media-preview" controls muted preload="none"
            src={`y4-media://preview/${id}`} /></details>
        </article>;
      })}
      <div className="actions">
        <button className="primary" disabled={busy || !eligibleIds.length} onClick={() => review(true)}>Approve selected and assign</button>
        <button className="secondary" disabled={busy || !eligibleIds.length} onClick={() => review(false)}>Reject selected</button>
      </div>
    </>}
  </section>;
}

export function MediaPage({ projects, initialProject, storyboard = false, selectProject, openTimeline }: {
  projects: Project[]; initialProject: string; storyboard?: boolean;
  selectProject?: (id: string) => void; openTimeline?: (id: string) => void;
}) {
  const [project, setProject] = useState(initialProject || projects[0]?.id || '');
  const [state, setState] = useState<MediaState | null>(null);
  const [design, setDesign] = useState<DesignState>();
  const [keywords, setKeywords] = useState('');
  const [alternatives, setAlternatives] = useState<string[]>([]);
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
  const [recordSeconds, setRecordSeconds] = useState(8);
  const [recordZoom, setRecordZoom] = useState(120);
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
  function search(query: string) {
    void run(async () => {
      const next = await media.discover(project, scene, query);
      setItems(next.items); setDiagnostics(next.diagnostics); setAlternatives(next.alternatives ?? []); setNotice(next.note);
    });
  }

  useEffect(() => {
    let active = true;
    if (storyboard && project && state) {
      void window.studioDesign.state(project).then((result) => { if (active) setDesign(result); })
        .catch(() => { if (active) setDesign(undefined); });
    }
    return () => { active = false; };
  }, [storyboard, project, state]);
  const timingIssue = state?.voiceDuration != null ? narrationTimingIssue(state.voiceDuration) : null;

  return <div className="ai-stack">
    <DraftWarning project={project} />
    <section className="card panel">
      <label>Project<select value={project} disabled={busy} onChange={(event) => {
        setProject(event.target.value); selectProject?.(event.target.value); setSearchScene(''); setKeywords(''); setDiagnostics([]); setAlternatives([]); setState(null); setItems([]); setSelected(''); setNotice(''); setError('');
      }}>
        <option value="">Select a project</option>
        {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      {storyboard && project && openTimeline && <div className="actions">
        <button className="secondary" onClick={() => openTimeline(project)}>Open Timeline Editor</button>
      </div>}
      {busy && tab === 'record' && <button className="secondary" onClick={() => void media.cancelRecording(project)}>Cancel recording</button>}
      {busy && <p className="muted" role="status"> {progress?.message ?? 'Working on media…'}
        {!!progress?.received && ` ${(progress.received / 1048576).toFixed(1)} MiB`}
        {!!progress?.total && ` of ${(progress.total / 1048576).toFixed(1)} MiB`}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
    </section>
    {state?.ready && <FootageAutomation key={`${project}/${state.voice}`} project={project}
      state={state} busy={busy} run={run} onState={setState} />}
    {state && <section className="card panel">
      <div className="panel-heading"><h2>Scene footage</h2>
        <button className="primary" disabled={!state.ready || busy}
          onClick={() => void run(async () => { setState(await media.plan(project)); setSearchScene(''); setItems([]); setDiagnostics([]); setAlternatives([]); })}>Plan scenes</button></div>
      {state.voiceDuration != null && <p className="muted">Estimated segment boundaries use {state.voiceDuration.toFixed(2)} seconds of approved narration.</p>}
      {storyboard && design && <p className="muted">{(design.preview.frames / fps).toFixed(2)} s preview · Outro at {(design.preview.outroFrom / fps).toFixed(2)} s</p>}
      {timingIssue && <p className="error">{timingIssue}</p>}
      {!state.ready && <p className="muted">Approve the current script and voiceover to plan scenes.</p>}
      {state.ready && !state.scenes.length && <p className="muted">Generate a scene plan to see which clips are needed.</p>}
      {state.scenes.map((scene) => <SceneFootage key={`${state.voice}/${scene.index}`} scene={scene} assets={state.assets} assignable={state.assignable}
        busy={busy} storyboard={storyboard} assign={(assets) => void run(async () => {
          if (state.voice) setState(await media.assign({ project, voice: state.voice, scene: scene.index, assets }));
        })} />)}
    </section>}
    {!!project && !storyboard && <section className="card panel form">
      <div className="panel-heading"><h2>Acquire moving footage</h2>
        <button className="secondary" disabled={busy} onClick={() => search(keywords.trim())}>Discover footage</button></div>
      {!!state?.scenes.length && <label>Search footage for<select value={searchScene} disabled={busy} onChange={(event) => {
        setSearchScene(event.target.value); setItems([]); setDiagnostics([]); setAlternatives([]); setNotice('');
      }}>
        <option value="">Whole project</option>
        {state.scenes.filter(({ branding }) => !branding).map(({ index, start, end }) => <option key={index} value={index}>
          Scene {index + 1} · {start.toFixed(1)}–{end.toFixed(1)} s
        </option>)}
      </select></label>}
      <label>Manual English keywords (optional)<input value={keywords} maxLength={100} disabled={busy}
        placeholder="e.g. smartphone app tutorial" onChange={(event) => {
          setKeywords(event.target.value); setItems([]); setDiagnostics([]); setAlternatives([]); setNotice('');
        }} /></label>
      {!!alternatives.length && <div className="actions" aria-label="Alternative footage searches">
        {alternatives.map((query) => <button key={query} className="secondary" disabled={busy}
          onClick={() => { setKeywords(query); search(query); }}>Retry with {query}</button>)}
      </div>}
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
        <h3>{item.title}</h3>{item.footageKind && <p>{footageLabel[item.footageKind]} · metadata relevance {item.relevance ?? 0}. Review the actual footage before approving.</p>}<p>{item.license} · {item.attribution}</p><p className="source-url">{item.page}</p>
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
        {tab === 'record' && <label>Recording duration (seconds)<input type="number" min={3} max={12} step={1} value={recordSeconds}
          onChange={(event) => setRecordSeconds(Number(event.target.value))} /></label>}
        {tab === 'record' && <label>Page scale ({recordZoom}%)<input type="range" min={100} max={160} step={5} value={recordZoom}
          onChange={(event) => setRecordZoom(Number(event.target.value))} /></label>}
        {tab === 'record' && <button className="primary" disabled={!allowed || !source.trim()} onClick={() => void run(async () =>
          saved(await media.record({ project, url: source, orientation, permission, captureAllowed: allowed, demo, seconds: recordSeconds, zoom: recordZoom })))}>Record website</button>}
      </fieldset>
    </section>}
    {state && !storyboard && <section className="card panel">
      <h2>Saved media</h2>
      {!state.assets.length && <p className="muted">No media saved for this project.</p>}
      {state.assets.length > 0 && <label>Preview media<select value={selected} onChange={(event) => { setSelected(event.target.value); setReuse(''); }}>
        <option value="">Select media</option>{state.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
      </select></label>}
      {clip && <article className="research-row">
        <h3>{clip.title}</h3><p>{clip.flow ? 'Google Flow generated illustration' : clip.kind} ·
          {clip.duration > 0 && ` ${clip.duration.toFixed(2)} seconds ·`} {clip.width} × {clip.height} · {clip.codec}</p>
        {clip.flow && <p>{clip.flow.scene === null ? 'Project thumbnail' : `Scene ${clip.flow.scene + 1}`} · Script revision {clip.flow.revision}</p>}
        <p>{clip.status} · {clip.rights === 'unverified' ? 'Reuse rights unverified' : clip.license}</p>
        {clip.footageKind && <p>{footageLabel[clip.footageKind]}</p>}
        {clip.source && <p className="source-url">{clip.source}</p>}
        {clip.recordedPage && clip.recordedPage !== clip.source && <p className="source-url">Recorded page · {clip.recordedPage}</p>}
        {clip.recordedPage && clip.description && <p>{clip.description}</p>}
        {savedProvider && <button className="secondary" disabled={busy}
          onClick={() => void run(() => media.providerLink(savedProvider))}>Footage provided by {savedProvider}</button>}
        {clip.flow && clip.flow.purpose !== 'video' ?
          <img className="media-preview" alt="Generated illustration" src={`y4-media://preview/${clip.id}`}
            onError={() => setError('The stored image preview could not be displayed.')} /> :
          <video className="media-preview" key={clip.id} controls muted preload="none" src={`y4-media://preview/${clip.id}`}
            onError={() => setError('The stored video preview could not be played.')} />}
        {clip.rights === 'unverified' && <label>Verified reuse permission<input maxLength={800} value={reuse}
          onChange={(event) => setReuse(event.target.value)} /></label>}
        <div className="actions">
          <button className="primary" disabled={busy || clip.status === 'approved' || (clip.rights === 'unverified' && !reuse.trim())}
            onClick={() => void run(async () => {
              await media.review({ project, id: clip.id, approve: true, permission: reuse });
              const next = await media.state(project);
              setState(next);
              const count = next.scenes.filter(({ suggestions }) => suggestions.some(({ assetId }) => assetId === clip.id)).length;
              setNotice(count ? `Clip approved. Suggested for ${count} scene${count === 1 ? '' : 's'}.` : clip.flow ? 'Media approved.' : 'Clip approved.');
            })}>{clip.flow ? 'Approve media' : 'Approve clip'}</button>
          <button className="secondary" disabled={busy || clip.status === 'rejected'}
            onClick={() => void run(async () => { await media.review({ project, id: clip.id, approve: false, permission: '' }); setState(await media.state(project)); })}>{clip.flow ? 'Reject media' : 'Reject clip'}</button>
        </div>
      </article>}
    </section>}
  </div>;
}
