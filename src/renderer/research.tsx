import type { DirectorPlan } from '../director-contracts.ts';
import { ClaimResearch } from './claim-research.tsx';
import type { ContentResearch } from './content.tsx';
import { useEffect, useState } from 'react';
import { categories } from '../contracts.ts';
import type { Brief, Project } from '../contracts.ts';
import { estimatedSeconds, sections, wordCount } from '../research-contracts.ts';
import type { ResearchApi, ResearchReport, ScriptContent, ScriptState, ScriptVersion, Source, Topics } from '../research-contracts.ts';
import { analysisSources, hasCurrentAnalysis } from '../research-relevance.ts';

declare global {
  interface Window { studioResearch: ResearchApi }
}

const api = window.studioResearch;
const date = (value: string | number | null) => value === null ? 'Publication date unavailable' : new Date(value).toLocaleDateString();
const plainError = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The operation failed. Try again.';

function useOperation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); }
    catch (failure) { setError(plainError(failure)); }
    finally { setBusy(false); }
  }
  return { busy, error, notice, run, setNotice, setError };
}

function Feedback({ error, notice }: { error: string; notice: string }) {
  return <>{error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="success" role="status">{notice}</p>}</>;
}

function ProjectPicker({ projects, value, onChange, global = false, disabled = false }: {
  projects: Project[]; value: string; onChange: (value: string) => void; global?: boolean; disabled?: boolean;
}) {
  return <label>Project<select disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{global ? 'General research' : 'Select a project'}</option>
    {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
  </select></label>;
}

function SourceList({ sources }: { sources: Source[] }) {
  return <ul className="source-list">{sources.map((source) => <li key={source.url}>
    <strong>{source.title}</strong>
    <p className="muted">{source.publisher} · {date(source.published)}</p>
    {source.excerpt && <details><summary>Publisher excerpt</summary><p>{source.excerpt}</p></details>}
    <span className="source-url">{source.url}</span>
    <button className="secondary" onClick={(event) => {
      const control = event.currentTarget;
      void window.studioAi.copy(source.url).then(() => { control.textContent = 'Copied'; }, () => { control.textContent = 'Copy failed'; });
    }}>Copy link</button>
  </li>)}</ul>;
}

export function TrendingPage({ onProject }: { onProject: (project: Project) => void }) {
  const [data, setData] = useState<Topics | null>(null);
  const { busy, error, notice, run, setError } = useOperation();
  useEffect(() => {
    let live = true;
    void api.topics(false).then((result) => { if (live) setData(result); })
      .catch((failure: unknown) => { if (live) setError(plainError(failure)); });
    return () => { live = false; };
  }, [setError]);

  return <section className="card panel">
    <div className="panel-heading"><h2>Public news feeds</h2><button className="secondary" disabled={busy || (!data && !error)}
      onClick={() => void run(async () => setData(await api.topics(true)))}>Refresh feeds</button></div>
    <p className="muted">Community activity and recent publisher coverage are labeled separately.</p>
    <Feedback error={error} notice={notice} />
    {!data && !error && <p className="muted" role="status">Checking public feeds…</p>}
    {data?.checked && <p className="muted">Last checked {new Date(data.checked).toLocaleString()}</p>}
    {data?.notes.map((note, index) => <p className="muted" key={index}>{note}</p>)}
    {data?.items.length === 0 && <p className="muted">No news suggestions are available.</p>}
    {data?.items.map((item) => <article className="research-row" key={item.id}>
      <h3>{item.title}</h3>
      <p className="muted">{item.category} · {item.signal && item.published ? 'Community post ' : ''}{date(item.published)} · {item.signal ?? 'Recent news suggestion'}</p>
      <p>{item.summary}</p>
      <details><summary>Sources ({item.sources.length})</summary><SourceList sources={item.sources} /></details>
      <button className="primary" disabled={busy} onClick={() => void run(async () => onProject(await api.fromTopic(item.id)))}>Create project</button>
    </article>)}
  </section>;
}

export function ResearchPage({ projects, initialProject, imported, initialTopic, initialUrl, returnToContent }: {
  projects: Project[]; initialProject: string; imported?: ContentResearch; initialTopic?: string; initialUrl?: string; returnToContent: () => void;
}) {
  if (imported?.revision !== undefined) {
    return <ClaimResearch project={imported.project} revision={imported.revision} back={returnToContent} />;
  }
  return <>
    {imported && <button className="secondary" onClick={returnToContent}>Return to Content Import</button>}
    <PublicResearch projects={projects} initialProject={initialProject} imported={imported} initialTopic={initialTopic} initialUrl={initialUrl} />
  </>;
}

function EditorialReview({ project, reports }: { project: string; reports: ResearchReport[] | null }) {
  const [plan, setPlan] = useState<DirectorPlan | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [narration, setNarration] = useState('');
  const { busy, error, run, setError } = useOperation();
  useEffect(() => {
    let active = true;
    void Promise.all([window.studioDirector.state(project), api.scripts(project)]).then(([result, scripts]) => {
      if (!active) return;
      setPlan(result);
      const script = scripts.versions.find(({ revision }) => revision === result?.editorial?.revision);
      setNarration(script ? sections.map((section) => script.narration[section]).join(' ') : '');
    })
      .catch((failure: unknown) => { if (active) setError(plainError(failure)); });
    return () => { active = false; };
  }, [project, reports, setError]);
  const review = plan?.editorial;
  const candidates = [...new Map((reports ?? []).flatMap((report) => report.sources
    .filter(({ url }) => review?.attachedSources.includes(url) ||
      report.claims.some((claim) => claim.sourceUrl === url && claim.status === 'user-verified'))
    .map((source) => [source.url, source] as const))).values()].slice(0, 12);
  function attach(url: string, selected: boolean) {
    if (!review) return;
    const urls = selected ? [...review.attachedSources, url] : review.attachedSources.filter((source) => source !== url);
    void run(async () => {
      setPlan(await window.studioDirector.attachEditorialEvidence({ project, scriptRevision: review.revision, urls }));
      setReviewed(false);
    });
  }
  return <section className="card panel form" aria-label="Editorial review">
    <h2>Editorial review</h2>
    <p>{review ? `Approved Somali script revision ${review.revision} · ${review.approved ? 'Editorial approval current' : 'Editorial approval pending'}`
      : 'Approve the current script and prepare a Director plan to start editorial review.'}</p>
    {narration && <details><summary>Read approved narration</summary><p>{narration}</p></details>}
    {review?.sources.map(({ url, checked }) => <p key={url}>{url} · {checked ? 'Source claims checked' : 'Claims need verification in Saved research'}</p>)}
    {review?.acceptsEvidence && candidates.length > 0 && <details><summary>Link checked sources to revision {review.revision}</summary>
      <p>Attach sources for the narration you reviewed. This preserves the script and approved audio.</p>
      {candidates.map(({ url, title, publisher }) => <label key={url}>
        <input type="checkbox" checked={review.attachedSources.includes(url)} disabled={busy}
          onChange={(event) => attach(url, event.target.checked)} /> {title} · {publisher}
      </label>)}
    </details>}
    {review && !review.approved && <fieldset key={review.revision} disabled={busy}>
      <label><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
        I reviewed the Somali wording, grammar, pronunciation, factual support, citation relevance, and source reuse rights.
        {plan?.factMode === 'no-claims' && ' This narration makes no factual claims requiring citations.'}</label>
      {plan?.factToken && <button className="primary" disabled={!reviewed} onClick={() => void run(async () => {
        let current = await window.studioDirector.state(project);
        if (!current || current.editorial?.revision !== review.revision) throw new Error('The script changed. Reopen and review the new revision.');
        if (current.status === 'proposed') current = await window.studioDirector.change({ project, revision: current.revision, change: 'approve' });
        if (!current.factToken) throw new Error('Verify the current source claims before approving.');
        setPlan(await window.studioDirector.change({ project, revision: current.revision, change: 'confirm-facts', token: current.factToken }));
        setReviewed(false);
      })}>Approve editorial review</button>}
      {!plan?.factToken && <p>Check the cited claims below. Add or correct supporting citations in Script Editor as needed. Approve media reuse separately in Media Library.</p>}
    </fieldset>}
    {!!review?.history.length && <details><summary>Editorial review history</summary><ul>
      {review.history.map(({ revision, at }) => <li key={revision + ':' + at}>Revision {revision} · {new Date(at).toLocaleString()}</li>)}
    </ul></details>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

function PublicResearch({ projects, initialProject, imported, initialTopic, initialUrl }: {
  projects: Project[]; initialProject: string; imported?: ContentResearch; initialTopic?: string; initialUrl?: string;
}) {
  const [approved, setApproved] = useState<Awaited<ReturnType<ResearchApi['approvedClaims']>>>(null);
  const [claimId, setClaimId] = useState('');
  const [scope, setScope] = useState(initialProject);
  const [query, setQuery] = useState(imported?.query ?? initialTopic ?? '');
  const [category, setCategory] = useState<Brief['category'] | ''>('');
  const [links, setLinks] = useState(imported?.urls.join('\n') ?? initialUrl ?? '');
  const [reports, setReports] = useState<ResearchReport[] | null>(null);
  const { busy, error, notice, run, setNotice, setError } = useOperation();

  useEffect(() => {
    let live = true;
    void api.reports(scope || null).then((result) => { if (live) setReports(result); })
      .catch((failure: unknown) => { if (live) setError(plainError(failure)); });
    if (scope) void api.approvedClaims(scope).then((result) => { if (live) setApproved(result); }).catch(() => {});
    return () => { live = false; };
  }, [scope, setError]);

  function update(report: ResearchReport) {
    setReports((current) => [report, ...(current ?? []).filter(({ id }) => id !== report.id)]
      .sort((a, b) => b.created - a.created));
  }

  return <div className="ai-stack">
    <form className="card panel form" onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        update(await api.research({ projectId: scope || null, query, category: category || null,
          urls: links.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) }));
        setNotice('Research report saved locally.');
      });
    }}>
      <h2>Research public sources</h2>
      <fieldset disabled={busy}>
        <ProjectPicker projects={projects} value={scope} global onChange={(value) => { setScope(value); setReports(null); setApproved(null); setClaimId(''); }} />
        <label>Topic<input value={query} maxLength={300} onChange={(event) => setQuery(event.target.value)} placeholder="Example: AI news or a software comparison" /></label>
        <label>Category<select value={category} onChange={(event) => setCategory(event.target.value as typeof category)}>
          <option value="">Any category</option>{categories.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>Public links<textarea maxLength={6500} rows={3} value={links} onChange={(event) => setLinks(event.target.value)}
          placeholder="Up to three public HTTPS article URLs, one per line" /></label>
        <button className="primary" disabled={!query.trim() && !links.trim()}>{busy ? 'Working…' : 'Run research'}</button>
      </fieldset>
      <Feedback error={error} notice={notice} />
    </form>
    {scope && <EditorialReview key={scope} project={scope} reports={reports} />}
    <section className="card panel">
      {approved && approved.claims.length > 0 && <div className="form">
        <h2>Research approved narration · revision {approved.revision}</h2>
        <label>Claim<select value={claimId} disabled={busy} onChange={(event) => setClaimId(event.target.value)}>
          <option value="">Choose a claim to research</option>
          {approved.claims.map(({ id, text, query }) => <option key={id} value={id}>{query} · {text}</option>)}
        </select></label>
        <button type="button" className="secondary" disabled={busy || !claimId} onClick={() => void run(async () => {
          update(await api.researchApprovedClaim({ project: scope, revision: approved.revision, claim: claimId,
            urls: links.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) }));
          setNotice('Claim-specific research saved. Check the source passages before approving.');
        })}>Find evidence for this claim</button>
      </div>}
      <h2>Saved research</h2>
      {!reports && !error && <p className="muted">Loading research…</p>}
      {reports?.length === 0 && <p className="muted">No reports saved for this scope.</p>}
      {reports?.map((report) => {
        const evidence = analysisSources(report);
        const currentAnalysis = hasCurrentAnalysis(report, evidence);
        return <article className="research-row" key={report.id}>
        <h3>{report.query}</h3>
        <p className="muted">{date(report.created)} · {report.sources.length} source links</p>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          await window.studioAi.copy(report.id);
          setNotice('Research ID copied.');
        })}>Copy research ID</button>
        {!!report.sources.length && <p className="muted">{evidence.length} eligible source excerpts for Gemini analysis. Other saved links remain available for review.</p>}
        {report.notes.map((note, index) => <p className="muted" key={index}>{note}</p>)}
        {report.diagnostics?.length ? <details><summary>Retrieval diagnostics ({report.diagnostics.length})</summary>
          <ul className="source-list">{report.diagnostics.map((entry, index) => <li key={index}>
            <strong>{entry.outcome === 'used' ? 'Evidence retrieved' : entry.outcome === 'discovered' ? 'Discovery only' : 'Excluded'}</strong>
            <p>{entry.detail}</p>
            <p className="muted source-url">{entry.url}
              {entry.finalUrl && entry.url !== entry.finalUrl && <> → {entry.finalUrl}</>}</p>
          </li>)}</ul>
        </details> : null}
        {(!report.pipeline || !evidence.length) && <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          update(await api.retryResearch(report.id));
          setNotice('New research report saved. The original report is available below.');
        })}>Research again</button>}
        {!!report.sources.length && <details><summary>Source links</summary><SourceList sources={report.sources} /></details>}
        {!!report.claims.length && <details><summary>Source claims ({report.claims.length})</summary>
          <ul className="source-list">{report.claims.map((claim, index) => <li key={index}>
            <p>{claim.text}</p><p className="muted">{claim.status} · {new URL(claim.sourceUrl).hostname}
              {!evidence.some(({ url }) => url === claim.sourceUrl) && ' · excluded from analysis'}</p>
            <button className="secondary" disabled={busy} onClick={() => void run(async () =>
              update(await api.verifyClaim({ id: report.id, index, verified: claim.status !== 'user-verified' })))}>
              {claim.status === 'user-verified' ? 'Undo verification' : 'Mark checked by me'}
            </button>
          </li>)}</ul>
        </details>}
        {report.analysis && <details open={currentAnalysis}><summary>{currentAnalysis ? 'Gemini analysis · review against sources' : 'Previous analysis · some citations no longer qualify'}</summary>
          {!report.analysis.length && <p className="muted">Gemini found no supported findings in the selected evidence.</p>}
          <ul className="source-list">{report.analysis.map((item, index) => <li key={index}>
            <p>{item.text}</p><p className="muted">{item.sources.map((url) => report.sources.find((source) => source.url === url)?.title ?? url).join(' · ')}</p>
          </li>)}</ul>
        </details>}
        {!currentAnalysis && !!evidence.length &&
          <button className="secondary" disabled={busy} onClick={() => void run(async () => {
            update(await api.analyzeReport(report.id));
            setNotice('Source analysis saved.');
          })}>Analyze with Gemini</button>}
      </article>;
      })}
    </section>
  </div>;
}

const labels = { hook: 'Opening', body: 'Main narration', close: 'Closing' } as const;
const initialContent: ScriptContent = { narration: { hook: '', body: '', close: '' },
  citations: { hook: [], body: [], close: [] }, onScreen: 'Y4 animated Follow Me outro' };

function contentOf(version: ScriptVersion | undefined): ScriptContent {
  return version ? { narration: version.narration, citations: version.citations, onScreen: version.onScreen,
    ...(version.publicationHeadline ? { publicationHeadline: version.publicationHeadline } : {}) } : initialContent;
}

export function ScriptPage({ projects, initialProject, openResearch, openVoice, openContent }: {
  projects: Project[]; initialProject: string; openResearch: (projectId: string) => void; openVoice: (projectId: string) => void; openContent: (projectId: string) => void;
}) {
  const [projectId, setProjectId] = useState(initialProject || projects[0]?.id || '');
  const [loaded, setLoaded] = useState<ScriptState | null>(null);
  const [draft, setDraft] = useState<ScriptContent>(initialContent);
  const [instruction, setInstruction] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [preview, setPreview] = useState<ScriptVersion | null>(null);
  const { busy, error, notice, run, setNotice, setError } = useOperation();

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    void api.scripts(projectId).then((result) => {
      if (live) { setLoaded(result); setDraft(contentOf(result.versions[0])); }
    }).catch((failure: unknown) => { if (live) setError(plainError(failure)); });
    return () => { live = false; };
  }, [projectId, setError]);

  const latest = loaded?.versions[0];
  const revision = latest?.revision ?? 0;
  const dirty = JSON.stringify(draft) !== JSON.stringify(contentOf(latest));
  const full = sections.map((key) => draft.narration[key]).join(' ');
  const words = wordCount(full);
  const request = { projectId, revision };

  function changed(version: ScriptVersion) {
    setLoaded((current) => current && { ...current, versions: [version, ...current.versions].slice(0, 50) });
    setDraft(contentOf(version));
    setPreview(null);
    setNotice(`Saved version ${version.revision} · ${version.state}`);
  }

  async function generate(section: (typeof sections)[number] | null) {
    if (!authorized) return;
    setAuthorized(false);
    changed(await api.generateScript({ ...request, instruction, section, content: draft, confirmed: true }));
  }

  return <div className="ai-stack">
    <section className="card panel form">
      <h2>Somali narration</h2>
      <ProjectPicker value={projectId} projects={projects} disabled={busy} onChange={(id) => {
        if (dirty && !window.confirm('Discard unsaved script changes?')) return;
        setProjectId(id);
        setLoaded(null);
        setDraft(initialContent);
        setInstruction('');
        setAuthorized(false);
        setPreview(null);
      }} />
      <Feedback error={error} notice={notice} />
      {!projectId && <p className="muted">Select a saved project to edit its script.</p>}
      {projectId && !loaded && !error && <p className="muted">Loading script history…</p>}
      {loaded && <fieldset disabled={busy}>
        <p className="muted">{latest ? `Version ${latest.revision} · ${latest.state}` : 'No saved draft'} · {words} words · ~{estimatedSeconds(full, loaded.timing.wordsPerMinute)} seconds estimated · 58-second narration target</p>
        <label>AI editing instructions<textarea rows={2} maxLength={1500} value={instruction}
          onChange={(event) => setInstruction(event.target.value)} placeholder="Example: Qoraalka ka dhig mid kooban." /></label>
        <label className="check"><input type="checkbox" checked={authorized}
          onChange={(event) => setAuthorized(event.target.checked)} /> I authorize one Gemini script request.</label>
        <button className="secondary" type="button" disabled={!authorized} onClick={() => void run(() => generate(null))}>{words ? 'Rewrite draft with Gemini' : 'Draft with Gemini'}</button>
        {sections.map((key) => <div key={key} className="script-section">
          <label>{labels[key]}<textarea maxLength={3000} rows={key === 'body' ? 7 : 3} value={draft.narration[key]}
            onChange={(event) => setDraft({ ...draft, narration: { ...draft.narration, [key]: event.target.value },
              citations: { ...draft.citations, [key]: [] } })} /></label>
          <details><summary>Citations ({draft.citations[key].length})</summary>
            {!loaded.sources.length && <p className="muted">No research sources saved for this project.</p>}
            {loaded.sources.map((source) => <label className="check" key={source.url}>
              <input type="checkbox" checked={draft.citations[key].includes(source.url)} onChange={(event) => {
                const current = draft.citations[key];
                if (event.target.checked && current.length >= 12) return;
                setDraft({ ...draft, citations: { ...draft.citations, [key]: event.target.checked
                  ? [...current, source.url] : current.filter((url) => url !== source.url) } });
              }} />{source.title}
            </label>)}
          </details>
          <button className="secondary" type="button" disabled={!words || !authorized}
            onClick={() => void run(() => generate(key))}>Regenerate {labels[key].toLowerCase()}</button>
        </div>)}
        <label>Publication headline<input value={draft.publicationHeadline ?? ''} maxLength={100}
          onChange={(event) => setDraft({ ...draft, publicationHeadline: event.target.value })} /></label>
        <label>On-screen text and outro<textarea value={draft.onScreen} maxLength={400} rows={2}
          onChange={(event) => setDraft({ ...draft, onScreen: event.target.value })} /></label>
        <div className="actions">
          <button className="primary" type="button" disabled={!dirty || !words}
            onClick={() => void run(async () => changed(await api.saveScript({ ...request, content: draft })))}>Save draft</button>
          <button className="secondary" type="button" disabled={dirty || latest?.state !== 'draft'}
            onClick={() => void run(async () => changed(await api.reviewScript({ ...request, decision: 'approved' })))}>Approve script</button>
          <button className="secondary" type="button" disabled={dirty || latest?.state !== 'draft'}
            onClick={() => void run(async () => changed(await api.reviewScript({ ...request, decision: 'rejected' })))}>Reject script</button>
          <button className="secondary" type="button" onClick={() => {
            if (!dirty || window.confirm('Discard unsaved script changes?')) openResearch(projectId);
          }}>Open Research Center</button>
          {latest?.imported && <button className="secondary" type="button" onClick={() => {
            if (!dirty || window.confirm('Discard unsaved script changes?')) openContent(projectId);
          }}>Open imported source and review</button>}
          {latest?.state === 'approved' && !dirty && <button className="secondary" type="button"
            onClick={() => openVoice(projectId)}>Open Voice Studio</button>}
        </div>
        <p className="muted">{loaded.timing.wordsPerMinute} words/min · {loaded.timing.basis === 'fallback'
          ? `fallback estimate (${loaded.timing.samples}/2 qualifying Charon recordings)`
          : `median of ${loaded.timing.samples} approved Charon recordings (${loaded.timing.basis === 'project' ? 'this project' : 'matching settings'})`}</p>
        {loaded.timing.measured && <p className="muted">Last approved take · {loaded.timing.measured.duration.toFixed(2)} s measured ·
          {' '}{loaded.timing.measured.voice} · script revision {loaded.timing.measured.revision}</p>}
      </fieldset>}
    </section>
    {loaded && <section className="card panel"><h2>Version history</h2>
      {!loaded.versions.length && <p className="muted">Save a draft to start version history.</p>}
      {loaded.versions.map((version) => <article className="research-row" key={version.revision}>
        <div className="panel-heading"><p>Version {version.revision} · {version.state} · {version.origin}</p><button className="secondary"
          disabled={busy} onClick={() => setPreview(preview?.revision === version.revision ? null : version)}>Preview</button></div>
        {preview?.revision === version.revision && <>
          {sections.map((key) => <p className="user-text" key={key}>{version.narration[key]}</p>)}
          <p>{version.onScreen}</p>
          <button className="secondary" disabled={busy} onClick={() => {
            if (!dirty || window.confirm('Replace unsaved script changes?')) void run(async () => changed(
              await api.restoreScript({ ...request, sourceRevision: version.revision })));
          }}>Restore as draft</button>
        </>}
      </article>)}
      {!!loaded.sources.length && <details><summary>Project research sources</summary><SourceList sources={loaded.sources} /></details>}
    </section>}
  </div>;
}
