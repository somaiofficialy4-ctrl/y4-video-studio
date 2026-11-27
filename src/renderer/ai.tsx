import { memo, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { memoryTopics } from '../ai-contracts.ts';
import type { AiApi, ChatMessage, ChatSnapshot, Conversation, GeminiStatus, Memory, MemoryDraft, Usage } from '../ai-contracts.ts';
import type { Project } from '../contracts.ts';

declare global {
  interface Window { studioAi: AiApi }
}

const api = window.studioAi;
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The operation failed. Try again.';
const blankMemory: MemoryDraft = { projectId: null, topic: 'General', text: '', approved: false, enabled: true };

function useRequest() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  return { busy, error, run, setError };
}

function ErrorText({ text }: { text: string }) {
  return text ? <p role="alert" className="error">{text}</p> : null;
}

const ChatMarkdown = memo(function ChatMarkdown({ text }: { text: string }) {
  return <Markdown skipHtml components={{
    a: ({ children }) => <span>{children}</span>,
    img: ({ alt }) => <span>{alt}</span>,
  }}>{text}</Markdown>;
});

export function GeminiSettings() {
  const [status, setStatus] = useState<GeminiStatus | null>(null);
  const [draft, setDraft] = useState<GeminiStatus | null>(null);
  const [notice, setNotice] = useState('');
  const { busy, error, run, setError } = useRequest();

  function show(next: GeminiStatus) { setStatus(next); setDraft(next); }
  useEffect(() => {
    void api.geminiStatus().then(show).catch((failure: unknown) => setError(message(failure)));
  }, [setError]);

  return <section className="card panel form ai-panel" aria-label="Gemini settings">
    <h2>Gemini</h2>
    <p className="muted">Strict Free Mode is always on. Confirm your project has no paid billing before connecting. Google’s model listing cannot verify billing or remaining quota.</p>
    <ErrorText text={error} />
    {notice && <p className="success" role="status">{notice}</p>}
    {!draft || !status ? !error && <p className="muted">Loading Gemini settings…</p> : <>
      <p className="key-status">{status.keyStored ? 'API key ••••••••' : 'No API key saved'}</p>
      {status.keyStored && !status.confirmedFree && <p className="muted">Confirm the project has no paid billing, then save Gemini settings to enable Test Connection.</p>}
      {!status.secureStorage && <p className="error">Secure storage is unavailable. Unlock or configure Secret Service or KWallet and restart the studio to save a key.</p>}
      <div className="actions">
        <button className="secondary" disabled={busy || !status.secureStorage} onClick={() => {
          setNotice('');
          void run(async () => {
            const next = await api.replaceKey();
            show(next);
          });
        }}>{status.keyStored ? 'Replace Key' : 'Add Key'}</button>
        {status.keyStored && <button className="secondary" disabled={busy} onClick={() => {
          setNotice('');
          void run(async () => { show(await api.removeKey()); setNotice('Local key removed.'); });
        }}>Remove Key</button>}
        <button className="secondary" disabled={busy || !status.confirmedFree || !status.keyStored || !status.secureStorage} onClick={() => {
          setNotice('');
          void run(async () => {
            const next = await api.testConnection();
            show(next);
            setNotice(next.models.length ? 'Gemini accepted the API key. Select a model and save your settings.' : 'Gemini accepted the API key. No reviewed free-tier models were available for this project.');
          });
        }}>Test Connection</button>
      </div>
      <form onSubmit={(event) => {
        event.preventDefault();
        setNotice('');
        void run(async () => {
          const { model, confirmedFree, dailyLimit, minuteLimit } = draft;
          show(await api.configure({ model, confirmedFree, dailyLimit, minuteLimit }));
          setNotice('Gemini settings saved.');
        });
      }}>
        <fieldset disabled={busy}>
          <label className="check"><input type="checkbox" checked={draft.confirmedFree}
            onChange={(event) => setDraft({ ...draft, confirmedFree: event.target.checked })} />
            I confirm this Gemini project has no paid billing enabled.</label>
          <label>Model<select value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })}>
            <option value="">Select an available model</option>
            {draft.models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label>Local daily request limit (UTC)<input type="number" min="1" max="100" required value={draft.dailyLimit}
            onChange={(event) => setDraft({ ...draft, dailyLimit: Number(event.target.value) })} /></label>
          <label>Local requests per rolling minute<input type="number" min="1" max="10" required value={draft.minuteLimit}
            onChange={(event) => setDraft({ ...draft, minuteLimit: Number(event.target.value) })} /></label>
          <button className="primary" type="submit">{busy ? 'Working…' : 'Save Gemini settings'}</button>
        </fieldset>
      </form>
    </>}
  </section>;
}

export function Assistant({ projects, openSettings, onProject, openResearch, openScript, openVoice, openMedia, scopedProject, onPlan, initialDraft }: {
  scopedProject?: string; initialDraft?: string; onPlan?: (request: string) => void;
  projects: Project[]; openSettings: () => void; onProject: (project: Project) => void;
  openResearch: (id: string) => void; openScript: (id: string) => void; openVoice: (id: string) => void; openMedia: (id: string) => void;
}) {
  const [list, setList] = useState<Conversation[] | null>(null);
  const [selected, setSelected] = useState('');
  const [scope, setScope] = useState(scopedProject ?? '');
  const [title, setTitle] = useState('');
  const [snapshot, setSnapshot] = useState<ChatSnapshot | null>(null);
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState<boolean | null>(null);
  const [draft, setDraft] = useState(initialDraft ?? '');
  const [pendingGrowthConsent, setPendingGrowthConsent] = useState(!!initialDraft);
  const [status, setStatus] = useState<GeminiStatus | null>(null);
  const [notice, setNotice] = useState('');
  const [voiceRunning, setVoiceRunning] = useState('');
  const { busy, error, run, setError } = useRequest();
  const viewport = useRef<HTMLDivElement>(null);
  const keepAtBottom = useRef(true);

  useEffect(() => {
    void Promise.all([api.conversations(), api.geminiStatus()]).then(([conversations, next]) => {
      const visible = scopedProject ? conversations.filter(({ projectId }) => projectId === scopedProject) : conversations;
      setList(visible);
      setStatus(next);
      setSelected(visible[0]?.id ?? '');
    }).catch((failure: unknown) => setError(message(failure)));
  }, [setError, scopedProject]);

  const generating = snapshot?.generating ?? false;
  useEffect(() => {
    if (!selected) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api.chat(selected);
        if (!disposed) {
          setSnapshot(next);
          if (next.generating) timer = setTimeout(() => void poll(), 160);
        }
      } catch (failure) {
        if (!disposed) setError(message(failure));
      }
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [selected, generating, setError]);

  const last = snapshot?.messages.at(-1);
  useEffect(() => {
    if (viewport.current && keepAtBottom.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [last?.text, last?.id, selected]);

  function select(id: string) {
    if (id === selected) return;
    setSnapshot(null);
    setOlder([]);
    setHasOlder(null);
    setNotice('');
    if (!pendingGrowthConsent) setDraft('');
    setSelected(id);
    keepAtBottom.current = true;
  }

  const connected = status?.keyStored && status.secureStorage && status.confirmedFree && !!status.model;
  const conversation = list?.find(({ id }) => id === selected);
  const project = projects.find(({ id }) => id === conversation?.projectId);
  return <div className="assistant-layout">
    <section className="card panel conversation-sidebar" aria-label="Conversations">
      <h2>Conversations</h2>
      <form onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const next = await api.newConversation({ projectId: scope || null, title: title.trim() || 'New conversation' });
          setList((current) => [next, ...(current ?? [])]);
          setTitle('');
          select(next.id);
        });
      }}>
        <label>Conversation title<input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="New conversation" /></label>
        <label>Project<select disabled={!!scopedProject} value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="">No project</option>
          {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        </select></label>
        <button className="secondary" type="submit" disabled={busy || generating}>New conversation</button>
      </form>
      {!list && !error && <p className="muted">Loading conversations…</p>}
      {list?.length === 0 && <p className="muted">No conversations yet.</p>}
      <ul className="project-list">
        {list?.map((item) => <li key={item.id}><button type="button" aria-current={selected === item.id ? 'true' : undefined}
          disabled={busy || generating} onClick={() => select(item.id)}>
          <span><strong>{item.title}</strong><small>{projects.find(({ id }) => id === item.projectId)?.title ?? 'General conversation'}</small></span>
        </button></li>)}
      </ul>
    </section>
    <section className="card panel chat-panel" aria-label="Chat">
      <div className="panel-heading"><h2>{conversation?.title ?? 'Start a conversation'}</h2>
        {project && <span className="muted">{project.title}</span>}</div>
      {status && !connected && <div className="connection-note">
        <p>Gemini is disconnected or no model is selected. Saved research and voiceover requests remain available. Script drafting requires Gemini.</p>
        <button className="secondary" onClick={openSettings}>Open Settings</button>
      </div>}
      <ErrorText text={error} />
      <div className="chat-messages" ref={viewport} onScroll={(event) => {
        const element = event.currentTarget;
        keepAtBottom.current = element.scrollHeight - element.clientHeight - element.scrollTop < 80;
      }}>
        {!selected && <p className="muted">Ask in Somali or English. Choose a project when creating a conversation to include its brief.</p>}
        {selected && !snapshot && <p className="muted">Loading conversation…</p>}
        {snapshot?.messages.length === 0 && <p className="muted">Describe your video idea or ask a question.</p>}
        {(hasOlder ?? snapshot?.hasOlder) && <button className="secondary history-button" disabled={busy || generating}
          onClick={() => void run(async () => {
            const before = older[0]?.id ?? snapshot?.messages[0]?.id;
            if (before === undefined) return;
            keepAtBottom.current = false;
            const previous = await api.olderMessages({ id: selected, before });
            setOlder([...previous.messages, ...older]);
            setHasOlder(previous.hasOlder);
          })}>Load older messages</button>}
        {[...older, ...(snapshot?.messages ?? [])].map((entry) => <article className={`chat-message ${entry.role}`} key={entry.id}>
          <h3>{entry.role === 'user' ? 'You' : entry.action?.research || entry.action?.proposal.name === 'generate_voice' ? 'Studio Assistant' : 'Gemini'}</h3>
          {entry.role === 'user' ? <p className="user-text">{entry.text}</p> : <ChatMarkdown text={entry.text} />}
          {entry.role === 'user' && onPlan && <button className="secondary" type="button"
            onClick={() => onPlan(entry.text.slice(0, 500))}>Use request in production plan</button>}
          {entry.state === 'pending' && <p className="muted" role="status">Generating…</p>}
          {entry.error && <p className={entry.state === 'stopped' ? 'muted' : 'error'}>{entry.error}</p>}
          {entry.action && <div className="assistant-action">
            <p>{entry.action.proposal.name === 'research' ? 'Research public sources'
              : entry.action.proposal.name === 'create_project' ? 'Create local project'
                : entry.action.proposal.name === 'view_research' ? 'Saved research'
                  : entry.action.proposal.name === 'generate_voice' ? 'Generate Muuse Neural voiceover'
                    : entry.action.proposal.name === 'plan_footage' ? 'Plan footage for approved narration' : 'Generate a Somali script draft'}</p>
            <p className="muted">{entry.action.proposal.name === 'research'
              ? [entry.action.proposal.query, ...entry.action.proposal.urls].filter(Boolean).join(' · ')
              : entry.action.proposal.name === 'create_project' ? entry.action.proposal.brief.title
                : entry.action.proposal.name === 'draft_script' && !entry.action.research ? entry.action.proposal.instruction
                  : entry.action.proposal.name === 'generate_voice'
                    ? `Script version ${entry.action.proposal.scriptRevision} · rate ${entry.action.proposal.rate}% · sends narration to Microsoft`
                    : null}</p>
            {entry.action.research && <details>
              <summary>{entry.action.research.query} · {entry.action.research.sources.length} cited {entry.action.research.sources.length === 1 ? 'source' : 'sources'}</summary>
              <p className="muted">{entry.action.research.projectTitle ?? 'General Research'} · ID {entry.action.research.id}</p>
              {entry.action.research.analysis?.map((finding, index) => <div key={index}>
                <p>{finding.text}</p><small className="muted">{finding.sources.join(' · ')}</small>
              </div>)}
              <ul className="source-list">{entry.action.research.sources.map((source) =>
                <li key={source.url}>{source.title}<br /><small className="source-url">{source.url}</small></li>)}</ul>
            </details>}
            {entry.action.result ? <>
              <p className="success">{entry.action.result}</p>
              {entry.action.proposal.name === 'research' && <button className="secondary"
                onClick={() => openResearch(conversation?.projectId ?? '')}>Open Research Center</button>}
              {entry.action.proposal.name === 'draft_script' && (entry.action.targetProject || project) && <button className="secondary"
                onClick={() => openScript(entry.action?.targetProject ?? project!.id)}>Open Script Editor</button>}
              {entry.action.proposal.name === 'generate_voice' && <button className="secondary" onClick={() => {
                const action = entry.action?.proposal;
                if (action?.name === 'generate_voice') openVoice(action.projectId);
              }}>Open Voice Studio</button>}
              {entry.action.proposal.name === 'plan_footage' && <button className="secondary" onClick={() => {
                const action = entry.action?.proposal;
                if (action?.name === 'plan_footage') openMedia(action.projectId);
              }}>Open Media Library</button>}
            </> : entry.action.proposal.name !== 'view_research' && <button className="secondary"
              disabled={busy || generating || (entry.action.proposal.name === 'draft_script' && !connected)}
              onClick={() => void run(async () => {
              if (entry.action?.proposal.name === 'generate_voice') setVoiceRunning(entry.action.proposal.projectId);
              try {
                const result = await window.studioResearch.runAction({ conversationId: selected, messageId: entry.id });
                if (result.project) onProject(result.project);
              } finally {
                setVoiceRunning('');
                setList((await api.conversations()).filter(({ projectId }) => !scopedProject || projectId === scopedProject));
                const next = await api.chat(selected);
                const projectId = next.messages.find((message) => message.id === entry.id)?.action?.targetProject;
                if (projectId) onProject(await window.studio.open(projectId));
                setOlder([]);
                setHasOlder(null);
                setSnapshot(next);
              }
            })}>{entry.action.proposal.name === 'draft_script'
              ? entry.action.targetProject || project ? 'Approve draft generation'
                : entry.action.research?.projectTitle ? 'Use report project and generate draft' : 'Create project and generate draft'
              : entry.action.proposal.name === 'generate_voice' ? 'Approve voice generation'
                : entry.action.proposal.name === 'plan_footage' ? 'Approve footage planning' : 'Run action'}</button>}
          </div>}
          {entry.role === 'assistant' && entry.text && entry.state !== 'pending' && <button className="secondary"
            onClick={() => void run(async () => { await api.copy(entry.text); setNotice('Response copied.'); })}>Copy</button>}
        </article>)}
      </div>
      {notice && <p className="success" role="status">{notice}</p>}
      {voiceRunning && <button className="secondary" onClick={() => {
        void window.studioVoice.cancel(voiceRunning).catch((failure: unknown) => setError(message(failure)));
      }}>Cancel synthesis</button>}
      {selected && <form className="composer" onSubmit={(event) => {
        event.preventDefault();
        if (!draft.trim() || busy || generating) return;
        void run(async () => {
          if (pendingGrowthConsent && !window.confirm('Send this reviewed growth prompt to Gemini using your existing Strict Free Mode limits?')) return;
          await api.send({ id: selected, text: draft });
          setPendingGrowthConsent(false);
          keepAtBottom.current = true;
          setOlder([]);
          setHasOlder(null);
          setDraft('');
          setNotice('');
          setSnapshot(await api.chat(selected));
        });
      }}>
        <label>Message<textarea value={draft} maxLength={5000} rows={3} disabled={generating || busy}
          onChange={(event) => setDraft(event.target.value)} placeholder="Write in Somali or English…" /></label>
        <div className="actions">
          {generating ? <button type="button" className="secondary" disabled={busy}
            onClick={() => void run(() => api.stop(selected))}>Stop generation</button>
            : <button type="submit" className="primary" disabled={busy || !draft.trim()}>{scopedProject ? connected ? 'Approve and send to Gemini' : 'Send to local Assistant' : 'Send'}</button>}
          {!generating && last?.role === 'assistant' && ['failed', 'stopped'].includes(last.state) &&
            <button type="button" className="secondary" disabled={busy || !connected}
              onClick={() => void run(async () => {
                await api.retry(selected);
                setOlder([]);
                setHasOlder(null);
                setSnapshot(await api.chat(selected));
              })}>{scopedProject ? 'Approve Gemini retry' : 'Retry'}</button>}
        </div>
      </form>}
      <p className="muted assistant-note">Ask for research, a Somali script, a voiceover, or a footage plan. Review and run each proposed action.</p>
    </section>
  </div>;
}

export function MemoryPage({ projects }: { projects: Project[] }) {
  const [items, setItems] = useState<Memory[] | null>(null);
  const [draft, setDraft] = useState<MemoryDraft & { id?: string }>(blankMemory);
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const { busy, error, run, setError } = useRequest();
  useEffect(() => {
    void api.memories().then(setItems).catch((failure: unknown) => setError(message(failure)));
  }, [setError]);

  function save(value: MemoryDraft & { id?: string }) {
    void run(async () => {
      const saved = await api.saveMemory(value);
      setItems((current) => [saved, ...(current ?? []).filter(({ id }) => id !== saved.id)]);
      setDraft(blankMemory);
      setNotice(saved.approved ? 'Approved memory saved.' : 'Memory saved for review.');
    });
  }

  const visible = items?.filter(({ projectId }) => !filter || (filter === 'global' ? projectId === null : projectId === filter));
  return <div className="ai-stack">
    <section className="card panel form">
      <h2>{draft.id ? 'Edit memory' : 'Add memory'}</h2>
      <p className="muted">Approved, enabled memories can be sent to Gemini when relevant. Project memories stay scoped to that project.</p>
      <ErrorText text={error} />
      {notice && <p className="success" role="status">{notice}</p>}
      <form onSubmit={(event) => { event.preventDefault(); save(draft); }}>
        <fieldset disabled={busy}>
          <label>Scope<select value={draft.projectId ?? ''} onChange={(event) => setDraft({ ...draft, projectId: event.target.value || null })}>
            <option value="">Global</option>{projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select></label>
          <label>Topic<select value={draft.topic} onChange={(event) => setDraft({ ...draft, topic: event.target.value as MemoryDraft['topic'] })}>
            {memoryTopics.map((topic) => <option key={topic}>{topic}</option>)}
          </select></label>
          <label>Preference<textarea required maxLength={600} rows={3} value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={draft.approved}
            onChange={(event) => setDraft({ ...draft, approved: event.target.checked })} /> Approved for assistant use</label>
          <label className="check"><input type="checkbox" checked={draft.enabled}
            onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> Enabled</label>
          <div className="actions"><button className="primary">Save memory</button>
            {draft.id && <button type="button" className="secondary" onClick={() => setDraft(blankMemory)}>Cancel edit</button>}</div>
        </fieldset>
      </form>
    </section>
    <section className="card panel">
      <div className="panel-heading"><h2>Saved memories</h2>
        <label className="memory-filter">Filter<select value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">All scopes</option><option value="global">Global</option>
          {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        </select></label>
      </div>
      {!items && !error && <p className="muted">Loading memories…</p>}
      {visible?.length === 0 && <p className="muted">No memories in this scope.</p>}
      {visible?.map((item) => <article className="memory-row" key={item.id}>
        <h3>{item.topic}</h3>
        <p>{item.text}</p>
        <p className="muted">{projects.find(({ id }) => id === item.projectId)?.title ?? 'Global'} · {
          item.approved ? item.enabled ? 'Approved and enabled' : 'Disabled' : 'Awaiting approval'}</p>
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => {
            setDraft(item);
            setNotice('');
            document.querySelector<HTMLTextAreaElement>('.ai-stack textarea')?.focus();
          }}>Edit</button>
          {!item.approved && <button className="secondary" disabled={busy} onClick={() => save({ ...item, approved: true })}>Approve</button>}
          {item.approved && <button className="secondary" disabled={busy} onClick={() => save({ ...item, enabled: !item.enabled })}>{item.enabled ? 'Disable' : 'Enable'}</button>}
          <button className="secondary" disabled={busy} onClick={() => {
            if (!window.confirm('Delete this memory?')) return;
            void run(async () => {
              await api.deleteMemory(item.id);
              setItems((current) => current?.filter(({ id }) => id !== item.id) ?? []);
              if (draft.id === item.id) setDraft(blankMemory);
              setNotice('Memory deleted.');
            });
          }}>Delete</button>
        </div>
      </article>)}
    </section>
  </div>;
}

export function UsagePage() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const { busy, error, run, setError } = useRequest();
  useEffect(() => {
    void api.usage().then(setUsage).catch((failure: unknown) => setError(message(failure)));
  }, [setError]);
  const metric = (value: number | null) => value ?? '—';

  return <section className="card panel">
    <div className="panel-heading"><h2>Today’s usage (UTC)</h2><button className="secondary" disabled={busy}
      onClick={() => void run(async () => setUsage(await api.usage()))}>Refresh</button></div>
    <p className="muted">Request counts are measured by this studio. Token totals come from responses that include usage metadata. Google resets daily model quotas at midnight Pacific time. Project-specific requests, token limits, and remaining Gemini TTS quota are available in Google AI Studio and unknown here.</p>
    <ErrorText text={error} />
    {!usage && !error && <p className="muted">Loading usage…</p>}
    {usage && <>
      <dl>
        <dt>Provider attempts</dt><dd>{usage.requests}</dd><dt>Successful</dt><dd>{usage.successes}</dd>
        <dt>Failed</dt><dd>{usage.failures}</dd><dt>Stopped</dt><dd>{usage.stopped}</dd><dt>Local cache hits</dt><dd>{usage.cacheHits}</dd>
        <dt>Input tokens</dt><dd>{metric(usage.input)}</dd><dt>Output tokens</dt><dd>{metric(usage.output)}</dd>
        <dt>Provider cached tokens</dt><dd>{metric(usage.providerCached)}</dd>
        <dt>Shared local limits</dt><dd>{usage.dailyLimit}/UTC day · {usage.minuteLimit}/rolling minute</dd>
        {usage.blockedUntil > Date.now() && <><dt>Local cooldown until</dt><dd>{new Date(usage.blockedUntil).toLocaleString()}</dd></>}
        <dt>Gemini TTS attempts</dt><dd>{usage.ttsRequests}</dd><dt>Gemini TTS local cache hits</dt><dd>{usage.ttsCacheHits}</dd>
      </dl>
      <h3>Recent requests</h3>
      {usage.history.length === 0 ? <p className="muted">No requests recorded.</p> :
        <div className="usage-table"><table>
          <thead><tr><th>Time (UTC)</th><th>Request</th><th>Status</th><th>Input</th><th>Output</th><th>Cached tokens</th></tr></thead>
          <tbody>{usage.history.map((row) => <tr key={row.id}>
            <td>{new Date(row.started).toISOString().replace('T', ' ').slice(0, 19)}</td>
            <td>{row.kind === 'analysis' ? 'Research analysis' : row.kind === 'script' ? 'Script draft'
              : row.kind === 'connection' ? 'Connection test' : row.kind === 'tts-test' ? 'Gemini TTS test'
                : row.kind === 'tts-narration' ? 'Gemini TTS narration' : 'Chat'}{row.model && <small>{row.model}</small>}</td>
            <td>{row.status}{row.error && <small>{row.error}</small>}{row.diagnostic && <small>{row.diagnostic}</small>}</td>
            <td>{metric(row.input)}</td><td>{metric(row.output)}</td><td>{metric(row.providerCached)}</td>
          </tr>)}</tbody>
        </table></div>}
    </>}
  </section>;
}
