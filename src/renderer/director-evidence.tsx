import { evidenceSignals } from '../director-evidence.ts';
import { useEffect, useState } from 'react';
import type { Brief } from '../contracts.ts';
import type { ContentState } from '../content-contracts.ts';
import type { MediaDiscovery, MediaState } from '../media-contracts.ts';
import type { ResearchReport } from '../research-contracts.ts';

export function DirectorEvidence({ project, topic, category }: { project: string; topic: string; category: Brief['category'] | null }) {
  const [open, setOpen] = useState(false);
  return <details className="card panel" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Research and footage proposals</summary>
    {open && <Evidence key={project} {...{ project, topic, category }} />}
  </details>;
}

function Evidence({ project, topic, category }: { project: string; topic: string; category: Brief['category'] | null }) {
  const [content, setContent] = useState<ContentState>();
  const [media, setMedia] = useState<MediaState>();
  const [scene, setScene] = useState('');
  const [query, setQuery] = useState(topic);
  const [reports, setReports] = useState<ResearchReport[]>([]);
  const [footage, setFootage] = useState<MediaDiscovery>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void Promise.all([window.studioContent.state(project), window.studioMedia.state(project), window.studioResearch.reports(project)])
      .then(([script, storyboard, saved]) => {
        if (active) { setContent(script); setMedia(storyboard); setReports(saved); }
      }).catch(() => { if (active) setError('Could not load saved evidence.'); });
    return () => { active = false; };
  }, [project]);
  async function run(task: () => Promise<void>) {
    setBusy(true); setError('');
    try { await task(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The request failed.'); }
    finally { setBusy(false); }
  }
  return <>
    <label>Research query <input maxLength={180} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    <button disabled={busy || !query.trim()} onClick={() => void run(async () => {
      const report = await window.studioResearch.research({ projectId: project, query: query.trim(), category, urls: [] });
      setReports((current) => [report, ...current.filter(({ id }) => id !== report.id)]);
    })}>Approve public-source research</button>
    {reports.slice(0, 3).map((report) => <details key={report.id}><summary>{report.query} · {report.sources.length} sources</summary>
      {evidenceSignals(report).map((signal) => <p key={signal}>{signal}</p>)}
      {report.notes.map((note) => <p key={note}>{note}</p>)}
      <ul>{report.claims.map((claim, index) => <li key={index}>{claim.text} · {claim.status} · {claim.sourceUrl}</li>)}</ul>
      <ul>{report.sources.map((source) => <li key={source.url}>{source.title} · {source.publisher} · {source.published ?? 'Date unavailable'} · {source.url}</li>)}</ul>
    </details>)}
    {content?.script?.imported && content.claims.length > 0 && <ul>{content.claims.map((claim) => <li key={claim.id}>
      {claim.text} · {claim.status}{' '}
      {claim.feedback.length > 0 && <ul>{claim.feedback.map((note) => <li key={note}>{note}</li>)}</ul>}
      {claim.sources.length > 0 && <ul>{claim.sources.slice(0, 4).map((source) => <li key={source.url}>{source.title} · {source.url}</li>)}</ul>}
      <button className="secondary" disabled={busy || !claim.query} onClick={() => void run(async () => {
        const updated = await window.studioContent.searchClaim({ project, revision: content.script!.revision, claim: claim.id, query: claim.query });
        setContent((current) => current && { ...current, claims: current.claims.map((item) => item.id === updated.id ? updated : item) });
      })}>Approve evidence search</button>
    </li>)}</ul>}
    <label>Footage scene <select value={scene} onChange={(event) => { setScene(event.target.value); setFootage(undefined); }}>
      <option value="">Choose a Storyboard scene</option>
      {media?.scenes.filter(({ branding }) => !branding).map(({ index, narration }) => <option key={index} value={index}>Scene {index + 1} · {narration.slice(0, 100)}</option>)}
    </select></label>
    <button disabled={busy || !scene} onClick={() => void run(async () =>
      setFootage(await window.studioMedia.discover(project, Number(scene))))}>Approve scene footage search</button>
    {footage && <><p>{footage.note}</p><ul>{footage.items.slice(0, 8).map((item) => <li key={item.id}>
      {item.title} · {item.footageKind ?? item.provider} · {item.license} · {item.attribution} · {item.page}
    </li>)}</ul><p>Review footage and reuse rights in Storyboard before importing or assigning it.</p></>}
    {busy && <p role="status">Fetching approved sources…</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
