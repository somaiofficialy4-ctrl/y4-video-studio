import { PublishingQueuePanel } from './publishing-queue.tsx';
import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import { platformPresets, platforms, publicationChecklist, type Metadata, type Platform, type PublishingState } from '../publishing-contracts.ts';

const limit = (value: string) => value.split(',').map((text) => text.trim()).filter(Boolean);
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The publishing operation failed.';

export default function PublishingPage({ projects, initialProject, openThumbnail, openExport }: {
  projects: Project[]; initialProject: string; openThumbnail: (project: string) => void; openExport: (project: string) => void;
}) {
  const [selected, setSelected] = useState('');
  const project = selected || initialProject || projects[0]?.id;
  return <div className="ai-stack">
    <section className="card panel"><label>Project <select value={project ?? ''} onChange={(event) => setSelected(event.target.value)}>
      {projects.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
    </select></label>
      {project && <div className="actions">
        <button className="secondary" onClick={() => openExport(project)}>Open Export Center</button>
        <button className="secondary" onClick={() => openThumbnail(project)}>Open Thumbnail Studio</button>
      </div>}
    </section>
    {project && <PublishingWorkspace project={project} key={project} />}
  </div>;
}

export function PublishingWorkspace({ project }: { project: string }) {
  const api = window.studioPhase9;
  const [state, setState] = useState<PublishingState>();
  const [destination, setDestination] = useState<Platform>('youtube');
  const [metadata, setMetadata] = useState<Metadata>();
  const [tags, setTags] = useState('');
  const [keywords, setKeywords] = useState('');
  const [aiConsent, setAiConsent] = useState(false);
  const [review, setReview] = useState(false);
  const [published, setPublished] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function load(next: PublishingState, platform: Platform) {
    const value = next.publications.find((entry) => entry.platform === platform)!.metadata;
    setMetadata(value);
    setTags(value.hashtags.join(' '));
    setKeywords(value.keywords.join(', '));
    setReview(false);
    setAiConsent(false);
    setPublished(false);
    setUrl('');
  }

  useEffect(() => {
    let live = true;
    void api.publishing(project).then((next) => {
      if (live) { setState(next); load(next, 'youtube'); }
    }).catch((error: unknown) => { if (live) setError(errorText(error)); });
    return () => { live = false; };
  }, [project, api]);

  async function run(label: string, action: () => Promise<PublishingState>) {
    setBusy(label);
    setError('');
    setNotice('');
    try { const next = await action(); setState(next); load(next, destination); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(''); }
  }
  async function suggest() {
    if (!aiConsent || !metadata) return;
    setAiConsent(false);
    setBusy('Waiting for an optional Gemini draft…');
    setError('');
    setNotice('');
    try {
      const proposed = await api.publishingSuggest({ project, platform: destination, confirmed: true });
      setMetadata({ ...metadata, ...proposed, checklist: false });
      setTags(proposed.hashtags.join(' '));
      setKeywords(proposed.keywords.join(', '));
      setReview(false);
      setNotice('Review the suggested wording against the approved script before saving.');
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  }

  function copy(label: string, text: string) {
    void api.copyText(text).then(() => setNotice(label + ' copied.')).catch((failure: unknown) => setError(errorText(failure)));
  }

  if (!state || !metadata) return <section className="card panel"><p role={error ? 'alert' : 'status'}>{error || 'Loading publishing drafts…'}</p></section>;
  const current = state.publications.find(({ platform }) => platform === destination)!;
  const preset = platformPresets[destination];
  const thumbnailOptions = state.thumbnails.filter(({ spec }) => spec.platform === destination);
  const changes: Metadata = { ...metadata, hashtags: tags.trim().split(/\s+/u).filter(Boolean), keywords: limit(keywords) };
  const dirty = (Object.keys(changes) as (keyof Metadata)[]).some((key) =>
    JSON.stringify(changes[key]) !== JSON.stringify(current.metadata[key]));
  const canExport = !dirty && (current.status === 'approved' || current.status === 'exported');
  const canExportAll = state.publications.every(({ status }) => status === 'approved' || status === 'exported');
  const change = (fields: Partial<Metadata>) => { setMetadata({ ...metadata, ...fields }); setReview(false); };
  const caption = [destination === 'youtube' || destination === 'facebook' ? '' : metadata.title, metadata.description, tags.trim()]
    .filter(Boolean).join('\n\n');
  const youtube = state.publications.find(({ platform }) => platform === 'youtube')!;
  return <div className="publishing-workbench"><section className="card panel form">
    <h2>Publishing Studio</h2>
    <p>Prepare packages for manual publication. Platforms may classify videos differently from the Y4 presets, including as Shorts or Reels. Check the destination before publishing.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {busy && <p role="status">{busy} {busy.startsWith('Verifying') && <button className="secondary" onClick={() => void api.cancel(project)}>Cancel local processing</button>}</p>}
    <div className="publishing-destinations" aria-label="Publishing destination">
      {state.publications.map(({ platform, status }) => <button className="secondary" aria-pressed={platform === destination}
        disabled={!!busy} key={platform} onClick={() => { setDestination(platform); load(state, platform); setError(''); setNotice(''); }}>
        <strong>{platformPresets[platform].label}</strong><small>{platformPresets[platform].format} · {status}</small>
      </button>)}
    </div>
    <p role="status">{dirty ? 'Unsaved draft changes' : `${current.status} · ${preset.format}`}</p>
    <fieldset disabled={!!busy}>
      <details><summary>Optional Gemini metadata draft</summary>
        <label><input type="checkbox" checked={aiConsent} onChange={(event) => setAiConsent(event.target.checked)} />
          I approve sending the current approved headline and narration to Gemini for this destination.</label>
        <button className="secondary" disabled={!aiConsent} onClick={() => void suggest()}>Draft metadata with Gemini · up to 1 request</button>
      </details>
      <label>Destination account <input maxLength={100} value={metadata.account ?? ''} onChange={(event) =>
        change({ account: event.target.value || undefined })} /></label>
      <label>Planned publication (local time) <input type="datetime-local" value={metadata.plannedAt ?? ''} onChange={(event) =>
        change({ plannedAt: event.target.value || undefined })} /></label>
      <label>Title · {metadata.title.length}/{preset.title}<input maxLength={preset.title} value={metadata.title}
        onChange={(event) => change({ title: event.target.value })} /></label>
      <label>Somali description · {caption.length}/{preset.description} including caption fields
        <textarea rows={5} maxLength={preset.description} value={metadata.description} onChange={(event) => change({ description: event.target.value })} /></label>
      <label>Hashtags · {changes.hashtags.length}/{preset.hashtags}<input value={tags} onChange={(event) => setTags(event.target.value)} /></label>
      <label>Keywords and tags (comma separated)<input maxLength={500} value={keywords} onChange={(event) => setKeywords(event.target.value)} /></label>
      <div className="actions">
        <button className="secondary" onClick={() => copy('Title', metadata.title)}>Copy title</button>
        <button className="secondary" onClick={() => copy('Description', metadata.description)}>Copy description</button>
        <button className="secondary" onClick={() => copy('Hashtags', tags)}>Copy hashtags</button>
        <button className="secondary" onClick={() => copy('Keywords', keywords)}>Copy keywords</button>
        <button className="secondary" onClick={() => copy('Caption', caption)}>Copy full caption</button>
      </div>
      <label>Video master <select value={metadata.master ?? ''} onChange={(event) => change({ master: event.target.value || null })}>
        <option value="">Choose verified {preset.format} video</option>
        {state.masters.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
      </select></label>
      <label>Thumbnail or cover <select value={metadata.thumbnail ?? ''} onChange={(event) => change({ thumbnail: event.target.value || null })}>
        <option value="">Choose approved {preset.label} image</option>
        {thumbnailOptions.map(({ id, spec, created }) => <option key={id} value={id}>{spec.headline} · {new Date(created).toLocaleString()}</option>)}
      </select></label>
      {thumbnailOptions.find(({ id }) => id === metadata.thumbnail)?.preview && <img className="phase9-rendered"
        src={thumbnailOptions.find(({ id }) => id === metadata.thumbnail)!.preview} alt="Selected publishing cover" />}
      <details open><summary>Publishing checklist</summary><ul>{publicationChecklist.map((step) => <li key={step}>{step}</li>)}</ul></details>
      <label><input type="checkbox" checked={metadata.checklist} onChange={(event) => change({ checklist: event.target.checked })} /> I reviewed the publishing checklist.</label>
      {!dirty && !!current.issues.length && <ul aria-label="Publication blockers">{current.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      <div className="actions">
        <button disabled={!dirty && current.version !== 0} onClick={() => void run('Saving local draft…', () =>
          api.publishingSave({ project, platform: destination, version: current.version, metadata: changes }))}>Save publication draft</button>
        <label><input type="checkbox" checked={review} disabled={dirty || current.status !== 'draft' || !!current.issues.length}
          onChange={(event) => setReview(event.target.checked)} /> I approve this metadata and media for the selected destination.</label>
        <button disabled={dirty || !review || current.status !== 'draft'} onClick={() => void run('Approving publication draft…', () =>
          api.publishingApprove({ project, platform: destination, version: current.version, confirmed: review }))}>Approve publication draft</button>
      </div>
      <div className="actions">
        <button disabled={!canExport} onClick={() => void run('Verifying media and preparing package…', () =>
          api.publishingExport({ project, platforms: [destination] }))}>Export platform package</button>
        <button disabled={dirty || !canExportAll} onClick={() => void run('Verifying media and preparing four packages…', () =>
          api.publishingExport({ project, platforms }))}>Export all four packages</button>
        {current.folder && <button className="secondary" onClick={() => void api.openPackage({ project, platform: destination })
          .catch((error: unknown) => setError(errorText(error)))}>Open package folder</button>}
      </div>
      {current.status === 'exported' && !dirty && <div className="actions">
        <label>Published video URL <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></label>
        <label><input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} /> I published this video manually and verified the post.</label>
        <button disabled={!published || !url} onClick={() => void run('Recording publication…', () =>
          api.publishingRecord({ project, platform: destination, version: current.version, url, confirmed: published }))}>Record manual publication</button>
      </div>}
      {current.url && <p>Manually recorded video URL <code>{current.url}</code></p>}
    </fieldset>
    {state.publications.some(({ metadata }) => metadata.plannedAt) && <details>
      <summary>Publication calendar</summary><ul>{state.publications.filter(({ metadata }) => metadata.plannedAt)
        .sort((a, b) => a.metadata.plannedAt!.localeCompare(b.metadata.plannedAt!)).map((entry) => <li key={entry.platform}>
          {new Date(entry.metadata.plannedAt!).toLocaleString()} · {platformPresets[entry.platform].label}
          {entry.metadata.account && ` · ${entry.metadata.account}`} · {entry.status}
        </li>)}</ul>
    </details>}
    {!!state.history.length && <details><summary>Publication history</summary><ul>{state.history.map((item, i) => <li key={i}>
      {new Date(item.at).toLocaleString()} · {platformPresets[item.platform].label} · {item.action} · {item.detail}
    </li>)}</ul></details>}
  </section>
    <PublishingQueuePanel project={project} entry={youtube} chosenMaster={state.masters.find(({ id }) => id === youtube.metadata.master)?.label ?? ''} />
  </div>;
}
