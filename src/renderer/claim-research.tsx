import { useEffect, useState } from 'react';
import { claimStatuses, type ClaimStatus, type ScriptClaim } from '../content-contracts.ts';

const api = window.studioContent;
const errorText = (problem: unknown) => problem instanceof Error
  ? problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The claim operation failed.';

export function ClaimResearch({ project, revision, back }: { project: string; revision: number; back: () => void }) {
  const [claims, setClaims] = useState<ScriptClaim[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void api.state(project).then((state) => {
      if (!current) return;
      if (state.script?.revision === revision &&
          (state.script.state === 'draft' ||
            (state.script.state === 'approved' && !state.script.imported))) {
        setClaims(state.claims);
        setError('');
      } else {
        setClaims(undefined);
        setError('The saved script changed or is read-only. Reopen Fact Check for the current revision.');
      }
    }).catch((failure: unknown) => { if (current) setError(errorText(failure)); });
    return () => { current = false; };
  }, [project, revision]);

  return <div className="ai-stack">
    <section className="card panel">
      <h2>Script Fact Check</h2>
      <button className="secondary" onClick={back}>Return to previous workspace</button>
      <p>Script revision {revision}. Review each suggested factual sentence. Look up a claim, or add a source you checked yourself. Search results are leads until you record a verdict.</p>
      <p className="muted">Public search sends the editable keywords to public indexes. It uses no Gemini requests. Exclude a non-factual sentence only after checking the wording.</p>
      {error && <p role="alert">{error}</p>}
      {!error && !claims && <p role="status">Loading the saved script’s claims…</p>}
      {claims?.length === 0 && <p>No candidate claims were found automatically. Reread the exact narration before confirming factual review.</p>}
    </section>
    {claims?.map((claim) => <ClaimCard key={`${project}:${revision}:${claim.id}`} project={project} revision={revision} initial={claim} />)}
  </div>;
}

function ClaimCard({ initial, project, revision }: { initial: ScriptClaim; project: string; revision: number }) {
  const [claim, setClaim] = useState(initial);
  const [query, setQuery] = useState(initial.query);
  const [verdict, setVerdict] = useState<ClaimStatus>(initial.status);
  const [excluded, setExcluded] = useState(initial.excluded);
  const [note, setNote] = useState(initial.note);
  const [supporting, setSupporting] = useState(initial.supporting);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const scope = { project, revision, claim: claim.id };

  async function run(work: () => Promise<ScriptClaim>, status: string) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const updated = await work();
      setClaim(updated);
      setVerdict(updated.status);
      setSupporting(updated.supporting);
      setExcluded(updated.excluded);
      setNote(updated.note);
      setQuery(updated.query);
      setMessage(status);
    } catch (problem) { setError(errorText(problem)); }
    finally { setBusy(false); }
  }

  return <section className="card panel">
    <div className="panel-heading"><h3>Script claim</h3><strong>{claim.excluded ? 'Excluded as non-factual' : claim.status}</strong></div>
    <p className="user-text">{claim.text}</p>
    {claim.reviewed ? <p className="muted">
      Reviewed by local editor · {new Date(claim.reviewed.at).toLocaleString()}
    </p> : <p className="muted">
      No current recorded review. Check the evidence and save a verdict.
    </p>}
    <fieldset disabled={busy}>
      <label>Claim search keywords<input maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <button className="secondary" disabled={!query.trim()}
        onClick={() => void run(() => api.searchClaim({ ...scope, query }), 'Search finished. Review the source passages before recording a verdict.')}>
        Find sources for this claim
      </button>
      {!query.trim() && <p>Enter keywords to find sources.</p>}
      {claim.feedback.map((line, index) => <p className="muted" key={index}>{line}</p>)}
      {claim.sources.length > 0 && <ul className="source-list">{claim.sources.map((source) =>
        <li key={source.url}><strong>{source.title}</strong> · {source.kind === 'manual' ? 'Manually supplied' : source.kind}
          <p className="source-url">{source.url}</p>
          <p>{source.excerpt}</p>
          <div className="actions">
            <button className="secondary" onClick={() => {
              void window.studioAi.copy(source.url).then(() => setMessage('Source link copied.')).catch((problem: unknown) => setError(errorText(problem)));
            }}>Copy source link</button>
            {!excluded && <label className="check"><input type="checkbox" checked={supporting.includes(source.url)}
              onChange={(event) => setSupporting(event.target.checked ? [...supporting, source.url] : supporting.filter((value) => value !== source.url))} />
              I checked this source for this verdict</label>}
          </div>
        </li>)}</ul>}
      <details><summary>Add a supporting or conflicting source manually</summary>
        <form className="form" onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const item = await api.addClaimSource({ ...scope, url, title, excerpt });
            setUrl(''); setTitle(''); setExcerpt('');
            return item;
          }, 'Source saved. New or changed evidence requires a fresh verdict.');
        }}>
          <label>Public HTTPS source<input required maxLength={2048} value={url} onChange={(event) => setUrl(event.target.value)} /></label>
          <label>Source title<input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>Relevant passage<textarea required maxLength={1200} rows={3} value={excerpt} onChange={(event) => setExcerpt(event.target.value)} /></label>
          <button className="secondary">Add source</button>
        </form>
      </details>
      <label className="check"><input type="checkbox" checked={excluded} onChange={(event) => setExcluded(event.target.checked)} />
        This sentence is not a factual claim</label>
      {!excluded && <label>Verification status<select value={verdict} onChange={(event) => setVerdict(event.target.value as ClaimStatus)}>
        {claimStatuses.map((item) => <option key={item}>{item}</option>)}
      </select></label>}
      <label>{excluded ? 'Reason for excluding this sentence' : 'Verification notes'}<textarea rows={2} maxLength={700} value={note}
        onChange={(event) => setNote(event.target.value)} /></label>
      <button disabled={!claim.evidenceToken ||
          (excluded ? !note.trim() : verdict !== 'unverified' && !supporting.length)}
        onClick={() => void run(async () => {
          const evidenceToken = claim.evidenceToken;
          if (!evidenceToken) {
            throw new Error('Reopen Fact Check to load the current evidence.');
          }
          return api.markClaim({
            ...scope,
            status: excluded ? 'unverified' : verdict,
            note,
            excluded,
            supporting: excluded ? [] : supporting,
            evidenceToken,
          });
        }, 'Claim review saved.')}>Save claim review</button>
      {!claim.evidenceToken && <p role="alert">
        Reopen Fact Check to load the current evidence before saving.
      </p>}
      {excluded && !note.trim() && <p>Enter a reason to save the exclusion.</p>}
      {!excluded && verdict !== 'unverified' && !supporting.length && <p>Select at least one source you checked for this verdict.</p>}
    </fieldset>
    {busy && <p role="status">Working on this claim…</p>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
