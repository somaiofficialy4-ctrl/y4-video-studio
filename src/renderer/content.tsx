import { useEffect, useRef, useState } from 'react';
import { categories, type Brief, type Project } from '../contracts.ts';
import { estimatedSeconds, sections, wordCount, type ScriptVersion } from '../research-contracts.ts';
import {
  draftPreviewWarning, hasY4Hook, importLanguages, maxImportLength, type ContentApi, type ContentState, type ImportKind, type ImportLanguage, type ImportReview,
  type ImportSource, type TransformMode,
} from '../content-contracts.ts';

declare global { interface Window { studioContent: ContentApi } }

const api = window.studioContent;
const draftWording = (script: ScriptVersion) => script.imported?.verbatim ?? sections.map((part) => script.narration[part]).join('\n\n');
const steps = ['Script Editor', 'Voice Studio', 'Storyboard', 'Media Library', 'Google Flow Studio', 'Design Studio', 'Timeline Editor', 'Video Preview', 'Export Center'] as const;
export type ContentStep = (typeof steps)[number];
export type ContentResearch = { project: string; query: string; urls: string[]; revision?: number };
const errorText = (value: unknown) => value instanceof Error ?
  value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The content operation failed.';

export function ContentPage({ projects, initialProject, active, onProject, onTrending, onResearch, onStep }: {
  projects: Project[]; initialProject: string; active: boolean; onProject: (project: Project) => void; onTrending: () => void;
  onResearch: (input: ContentResearch) => void; onStep: (page: ContentStep, project: string) => void;
}) {
  const [projectId, setProjectId] = useState(initialProject);
  const [kind, setKind] = useState<ImportKind>('script');
  const [custom, setCustom] = useState(!initialProject && !projects.length);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<Brief['category']>('Technology');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const project = projects.find(({ id }) => id === projectId);
  return <div className="ai-stack">
    <section className="card panel">
      <h2>Start a video</h2>
      <div className="actions">
        <button className="secondary" onClick={onTrending}>Trending Topics</button>
        <button className="secondary" aria-expanded={custom} onClick={() => setCustom(!custom)}>Custom Topic</button>
        <button className="secondary" aria-pressed={kind === 'content'} onClick={() => setKind('content')}>Import External Content</button>
        <button className="secondary" aria-pressed={kind === 'script'} onClick={() => setKind('script')}>Import Ready-to-Use Script</button>
      </div>
      <label>Project <select value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={busy}>
        <option value="">Select a project</option>
        {projects.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
      </select></label>
      {custom && <form className="form" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        void window.studio.create({ title, category, notes: '' }).then((created) => {
          onProject(created);
          setProjectId(created.id);
          setTitle('');
          setCustom(false);
        }).catch((failure: unknown) => setError(errorText(failure))).finally(() => setBusy(false));
      }}>
        <label>Custom topic<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Category<select value={category} onChange={(event) => setCategory(event.target.value as Brief['category'])}>
          {categories.map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <button disabled={busy || !title.trim()}>Create topic project</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </section>
    {project && <ContentWorkspace key={project.id} project={project} active={active} kind={kind} onResearch={onResearch} onStep={onStep} />}
  </div>;
}

function ContentWorkspace({ project, active, kind, onResearch, onStep }: {
  project: Project; active: boolean; kind: ImportKind; onResearch: (input: ContentResearch) => void;
  onStep: (page: ContentStep, project: string) => void;
}) {
  const id = project.id;
  const [state, setState] = useState<ContentState>();
  const returning = useRef(false);
  const [source, setSource] = useState<ImportSource>();
  const [sourceText, setSourceText] = useState('');
  const [label, setLabel] = useState('');
  const [links, setLinks] = useState('');
  const [file, setFile] = useState('');
  const [format, setFormat] = useState<ImportSource['format']>('text');
  const [language, setLanguage] = useState<ImportLanguage>('Somali');
  const [publicationHeadline, setPublicationHeadline] = useState('');
  const [draftText, setDraftText] = useState('');
  const [draftLanguage, setDraftLanguage] = useState<ImportLanguage>('Somali');
  const [addHook, setAddHook] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function openSource(value: ImportSource, script: ContentState['script']) {
    setSource(value);
    const useDraft = script?.imported?.id === value.id;
    setPublicationHeadline(useDraft ? script.publicationHeadline ?? '' : '');
    setDraftText(useDraft ? draftWording(script) : value.text);
    setDraftLanguage(useDraft ? script.imported!.language : value.language);
    setAddHook(false);
  }

  useEffect(() => {
    let current = true;
    void (async () => {
      const value = await api.state(id);
      const sourceId = value.script?.imported?.id ?? value.sources[0]?.id;
      const saved = sourceId ? await api.source({ project: id, id: sourceId }) : null;
      if (!current) return;
      setState(value);
      if (saved) openSource(saved, value.script);
    })().catch((failure: unknown) => { if (current) setError(errorText(failure)); });
    return () => { current = false; };
  }, [id]);

  useEffect(() => {
    if (!active) { returning.current = true; return; }
    if (!returning.current) return;
    returning.current = false;
    let current = true;
    void api.state(id).then((result) => { if (current) setState(result); })
      .catch((failure: unknown) => { if (current) setError(errorText(failure)); });
    return () => { current = false; };
  }, [active, id]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); } catch (failure) { setError(errorText(failure)); } finally { setBusy(false); }
  }

  function factCheck() {
    const script = state?.script;
    onResearch({ project: id, query: project.title, urls: source?.links ?? [],
      revision: script?.state === 'draft' && script.imported ? script.revision : undefined });
  }

  async function saveDraft(text: string, language: ImportLanguage, startWorkflow = false) {
    if (!source || !state) return;
    const prior = state.script;
    if (prior?.state === 'approved' && !window.confirm('Save a new draft? Voice and production approvals depend on the current approved script.')) return;
    const saved = await api.draft({ project: id, id: source.id, revision: prior?.revision ?? 0, text, language, publicationHeadline, addHook: addHook && text === draftText });
    setState(await api.state(id));
    openSource(source, saved);
    setNotice(startWorkflow ? 'Video workflow started. Review the saved draft below before approving narration.'
      : `Saved script draft ${saved.revision}.`);
  }

  async function transform(mode: TransformMode) {
    if (!source || !window.confirm('Send the text in the narration editor to Gemini for this proposal? This can use a Strict Free Mode request.')) return;
    setDraftText(await api.transform({ project: id, id: source.id, mode, text: draftText, confirmed: true }));
    setDraftLanguage('Somali');
    setAddHook(false);
    setNotice('Gemini proposal received. Review and save it as a draft to use it.');
  }

  const script = state?.script;
  const isDraft = script?.state === 'draft' && !!script.imported;
  const relevantClaims = state?.claims.filter(({ excluded }) => !excluded) ?? [];
  const needsFacts = relevantClaims.some(({ status }) => status !== 'verified');
  const previewProblem = script?.imported?.language !== 'Somali' ? 'Save a Somali narration draft to preview it.'
    : !script || !hasY4Hook(script.narration.hook) || sections.some((name) => !script.narration[name].trim())
      ? 'Complete the saved narration and start it with “Ma ogtahay” to preview it.'
      : /[<>]/.test(draftWording(script)) ? 'Remove angle-bracket markup from the saved narration before previewing.' : '';
  const seconds = estimatedSeconds(draftText, state?.wordsPerMinute);
  const bracketed = /[<>]/.test(draftText);
  const markup = /^\s*(?:#{1,6}\s|[-*]\s|\x60{3})|\[[^\]]+\]\(https?:\/\//m.test(draftText);
  const exactSource = source?.text === draftText;
  return <>
    {state?.preview && <p className="draft-preview-warning" role="status">{draftPreviewWarning}</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {busy && <p role="status">Working on the current content request…</p>}
    {!state && !error && <p role="status">Loading content records…</p>}
    {state && <>
      <section className="card panel">
        <h2>{kind === 'script' ? 'Ready-to-use script' : 'External content'}</h2>
        <form className="form" onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const value = await api.saveSource({ project: id, kind, language, format, label, file, text: sourceText,
              links: links.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) });
            openSource(value, null);
            setState(await api.state(id));
            setNotice('Original source saved in this project.');
            setSourceText('');
            setFile('');
            setLabel('');
            setLinks('');
          });
        }}>
          <fieldset disabled={busy}>
            <label>Source name<input required maxLength={160} value={label} onChange={(event) => setLabel(event.target.value)}
              placeholder="Example: ChatGPT, Gemini, article title or my draft" /></label>
            <label>Source language<select value={language} onChange={(event) => setLanguage(event.target.value as ImportLanguage)}>
              {importLanguages.map((name) => <option key={name}>{name}</option>)}
            </select></label>
            <label>Source format<select value={format} onChange={(event) => setFormat(event.target.value as ImportSource['format'])}>
              <option value="text">Plain text</option><option value="markdown">Markdown</option>
            </select></label>
            <label>Paste original text<textarea required rows={7} maxLength={maxImportLength} value={sourceText}
              onChange={(event) => { setSourceText(event.target.value); setFile(''); }} /></label>
            <label>Open TXT or Markdown file<input type="file" accept=".txt,.md,.markdown" onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (!selected) return;
              void run(async () => {
                if (!/\.(?:txt|md|markdown)$/i.test(selected.name) || selected.size > maxImportLength * 4) {
                  throw new Error('Choose a UTF-8 TXT or Markdown file within the import size limit.');
                }
                const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await selected.arrayBuffer());
                if (text.length > maxImportLength) throw new Error('The file exceeds 64,000 characters.');
                setFile(selected.name.slice(0, 180));
                setSourceText(text);
                setFormat(/\.txt$/i.test(selected.name) ? 'text' : 'markdown');
                if (!label.trim()) setLabel(selected.name.slice(0, 160));
              });
            }} /></label>
            {file && <p className="muted">Loaded {file}</p>}
            <label>Source links<textarea value={links} maxLength={6200} rows={2} onChange={(event) => setLinks(event.target.value)}
              placeholder="Up to three public HTTPS links, one per line" /></label>
            {(!label.trim() || !sourceText.trim()) && <p className="muted">Enter a source name and paste text or open a file to enable saving.</p>}
            <button disabled={!label.trim() || !sourceText.trim()}>Save original source</button>
          </fieldset>
        </form>
        {!!state.sources.length && <label>Saved import<select value={source?.id ?? ''} disabled={busy} onChange={(event) => {
          const next = event.target.value;
          if (!next) return;
          void run(async () => openSource(await api.source({ project: id, id: next }), script ?? null));
        }}>
          <option value="" disabled>Select a saved import</option>
          {state.sources.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.kind === 'script' ? 'script' : 'content'}</option>)}
        </select></label>}
      </section>
      {source && <section className="card panel">
        <h2>Prepare narration</h2>
        <p>{source.label} · {source.language} · {source.format === 'text' ? 'plain text' : 'Markdown'}{source.file && ` · ${source.file}`}</p>
        {source.links.length ? <ul>{source.links.map((item) => <li key={item} className="source-url">{item}</li>)}</ul>
          : <p className="muted">No source links supplied.</p>}
        <details><summary>Original imported text</summary><div className="user-text imported-source">{source.text}</div></details>
        <fieldset disabled={busy}>
          <label>Publication headline<input maxLength={100} value={publicationHeadline}
            onChange={(event) => setPublicationHeadline(event.target.value)} /></label>
          <label>Narration draft<textarea rows={8} value={draftText} maxLength={maxImportLength}
            onChange={(event) => { setDraftText(event.target.value); setAddHook(false); }} /></label>
          <label>Narration language<select value={draftLanguage} onChange={(event) => setDraftLanguage(event.target.value as ImportLanguage)}>
            {importLanguages.map((name) => <option key={name}>{name}</option>)}
          </select></label>
          <p>{wordCount(draftText)} words · about {seconds} s at {state.wordsPerMinute} words/min · target 58 s</p>
          {draftText.trim() && (seconds < 54 || seconds > 62) && <p className="muted">The estimate is outside the target range. Review wording and measure the actual audio in Voice Studio.</p>}
          {!hasY4Hook(draftText) && <label className="check">
            <input checked={addHook} type="checkbox" onChange={(event) => setAddHook(event.target.checked)} />
            Approve adding “Ma ogtahay?” before the selected text when saving
          </label>}
          {(markup || bracketed) && <p>Markup is preserved. Review headings, links and speech tags for text you intend to narrate.</p>}
          <div className="actions">
            <button className="secondary" onClick={() => void run(() => saveDraft(source.text, source.language))}>Use Original Script</button>
            <button className="secondary" disabled={(exactSource && draftLanguage === source.language && !addHook && publicationHeadline === (script?.publicationHeadline ?? '')) || !draftText.trim()}
              onClick={() => void run(() => saveDraft(draftText, draftLanguage))}>Save Edited Draft</button>
            <button className="secondary" disabled={!draftText.trim()} onClick={() => void run(() => transform('improve'))}>Improve with AI</button>
            <button className="secondary" disabled={!draftText.trim()} onClick={() => void run(() => transform('translate'))}>Translate to Somali</button>
            <button className="secondary" disabled={!draftText.trim()} onClick={() => void run(() => transform('summarize'))}>Summarize for a 60-second video</button>
            <button className="secondary" disabled={!isDraft} onClick={factCheck}>Fact Check</button>
            <button disabled={!draftText.trim()} onClick={() => {
              if (script?.state === 'approved' && script.imported?.id === source.id && state.review &&
                draftWording(script) === draftText && script.imported.language === draftLanguage && publicationHeadline === (script.publicationHeadline ?? '')) {
                onStep('Voice Studio', id);
                return;
              }
              if (isDraft && script.imported?.id === source.id &&
                draftWording(script) === draftText && script.imported.language === draftLanguage && !addHook && publicationHeadline === (script.publicationHeadline ?? '')) {
                setNotice('Review and approve the saved draft below to continue to Voice Studio.');
                return;
              }
              void run(() => saveDraft(draftText, draftLanguage, true));
            }}>Generate Video from Content</button>
          </div>
          {!isDraft && <p className="muted">Save an imported narration draft to check its individual claims.</p>}
        </fieldset>
      </section>}
      {script?.imported && <section className="card panel">
        <h2>Production review</h2>
        <p>Script version {script.revision} · {script.state === 'approved' && !state.review ? 'approval outdated' : script.state} · {script.imported.language} · {state.review
          ? state.review.verdict === 'verified' ? 'Factual checks recorded by you' : 'No factual claims declared'
          : 'Factual and reuse rights review pending'}</p>
        <details><summary>Exact saved narration for review</summary><div className="user-text imported-source">{draftWording(script)}</div></details>
        {state.claims.length > 0 && <p>{relevantClaims.filter(({ status }) => status === 'verified').length} of {relevantClaims.length} factual claims verified by you.</p>}
        {needsFacts && <p>Unverified, partially verified and disputed claims block production approval. Open Fact Check to review their sources.</p>}
        {state.review && <p>Rights and attribution · {state.review.rights}</p>}
        {(isDraft || (script.state === 'approved' && !state.review)) && <>
          <button className="secondary" disabled={busy || !!previewProblem} onClick={() => void run(async () => {
            await api.enablePreview({ project: id, revision: script.revision });
            onStep('Voice Studio', id);
          })}>Continue in Draft Preview Mode</button>
          {previewProblem && <p>{previewProblem}</p>}
          <p className="muted">Preview uses this saved script revision. Design approval and exports stay blocked while the review is pending.</p>
        </>}
        {isDraft && <>
          {script.imported.language === 'English' && <p>Save a Somali draft before approving production.</p>}
          {!hasY4Hook(draftWording(script)) && <p>The saved draft is missing “Ma ogtahay”. Approve the opening addition or edit the narration.</p>}
          <ReviewForm key={script.revision} state={state} disabled={busy || needsFacts} onResearch={factCheck} onSave={(review) => void run(async () => {
            await api.review({ project: id, revision: script.revision, ...review, confirmed: true });
            setState(await api.state(id));
            setNotice('Review saved for this script version.');
          })} />
          <button disabled={busy || !state.review || !!previewProblem} onClick={() => void run(async () => {
            await window.studioResearch.reviewScript({ projectId: id, revision: script.revision, decision: 'approved' });
            setState(await api.state(id));
            setNotice('Script approved. Continue to Voice Studio.');
          })}>Approve imported script</button>
          {!state.review && <p className="muted">Save factual and reuse-rights review for this revision to enable production approval.</p>}
        </>}
      </section>}
      <section className="card panel">
        <h2>Production workflow</h2>
        <div className="actions">
          <button className="secondary" onClick={factCheck}>Research Center</button>
          {steps.map((step) => <button className="secondary" key={step} onClick={() => onStep(step, id)}>
            {step === 'Storyboard' ? 'Storyboard and Intelligent Footage' : step === 'Export Center' ? 'Export Center (planned)' : step}
          </button>)}
        </div>
      </section>
    </>}
  </>;
}

function ReviewForm({ state, disabled, onResearch, onSave }: {
  state: ContentState; disabled: boolean; onResearch: () => void; onSave: (review: ImportReview) => void;
}) {
  const [verdict, setVerdict] = useState<ImportReview['verdict'] | ''>(state.review?.verdict ?? '');
  const [evidence, setEvidence] = useState(state.review?.evidence ?? []);
  const [rights, setRights] = useState(state.review?.rights ?? '');
  const [confirm, setConfirm] = useState(false);
  const claims = state.claims.filter(({ excluded }) => !excluded);
  return <form className="form" onSubmit={(event) => {
    event.preventDefault();
    if (verdict && confirm) onSave({ verdict, rights, evidence: verdict === 'verified' && !claims.length ? evidence : [] });
  }}>
    {disabled && <button type="button" className="secondary" onClick={onResearch}>Open Fact Check</button>}
    <fieldset disabled={disabled}>
      <label>Factual verification<select value={verdict} onChange={(event) => setVerdict(event.target.value as typeof verdict)}>
        <option value="">Select a review result</option>
        <option value="verified">I checked the factual claims against sources</option>
        <option value="no-factual-claims" disabled={!!claims.length}>This narration makes no factual claims</option>
      </select></label>
      {verdict === 'verified' && <>
        {!claims.length && !state.evidence.length && <p>Check relevant claims in Research Center before attaching them.</p>}
        {!claims.length && state.evidence.map((item) => {
          const matches = (value: typeof evidence[number]) => value.report === item.report && value.index === item.index;
          const checked = evidence.some(matches);
          return <label className="check" key={`${item.report}:${item.index}`}>
            <input type="checkbox" checked={checked} disabled={!checked && evidence.length >= 24}
              onChange={() => setEvidence(checked ? evidence.filter((value) => !matches(value)) : [...evidence, { report: item.report, index: item.index }])} />
            {item.text} · {item.url}
          </label>;
        })}
        <button type="button" className="secondary" onClick={onResearch}>Open Research Center</button>
      </>}
      <label>Reuse rights and attribution<textarea required rows={2} maxLength={700} value={rights}
        placeholder="Ownership, license or permission, and attribution if required" onChange={(event) => setRights(event.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
        I reviewed the exact saved wording, completeness, sources and reuse rights
      </label>
      {(!confirm || !verdict || !rights.trim()) && <p className="muted">Choose a factual verdict, record reuse rights and confirm the saved wording to enable review.</p>}
      <button disabled={!confirm || !verdict || !rights.trim() ||
        (verdict === 'verified' && !claims.length && !evidence.length) || (verdict === 'no-factual-claims' && !!claims.length)}>Save factual and rights review</button>
    </fieldset>
  </form>;
}
