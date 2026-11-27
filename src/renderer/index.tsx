import { netAudience, type UnifiedView } from '../unified-analytics.ts';
import { PublishingActivity, usePublishingQueue } from './publishing-queue.tsx';
import { DirectorPage } from './director.tsx';
import { ContentPage, type ContentResearch, type ContentStep } from './content.tsx';
import { PreviewPage } from './preview.tsx';
import { ExportCenter } from './export.tsx';
import { TimelinePage } from './timeline.tsx';
import { DesignPage } from './design.tsx';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { FormEvent } from 'react';
import { categories, modes, newWorkflow, type Workflow } from '../contracts.ts';
import type { Brief, Health, Project, Settings, StudioApi } from '../contracts.ts';
import { Assistant, GeminiSettings, MemoryPage, UsagePage } from './ai.tsx';
import { MediaProvidersSettings } from './media-providers.tsx';
import { ResearchPage, ScriptPage, TrendingPage } from './research.tsx';
import { VoicePage } from './voice.tsx';
import { FlowPage } from './flow.tsx';
import { MediaPage } from './media.tsx';
import './studio.css';
import { ProjectControls, stages, WorkspacePreview, type WorkflowTool } from './project-workspace.tsx';

import type { Phase9Api } from '../publishing-contracts.ts';
const OperationsPage = lazy(() => import('./operations.tsx'));
const GrowthPage = lazy(() => import('./growth.tsx'));
const ThumbnailPage = lazy(() => import('./thumbnail.tsx'));
const PublishingPage = lazy(() => import('./publishing.tsx'));

declare global {
  interface Window { studio: StudioApi; studioPhase9: Phase9Api }
}

const navigation = {
  Workspace: ['Dashboard', 'Create Video', 'Content Import', 'Projects', 'Asset Library'],
  Intelligence: ['Growth & Analytics', 'AI Director', 'AI Assistant', 'Trending Topics', 'Research Center', 'AI Memory', 'API Usage'],
  Production: ['Script Editor', 'Media Library', 'Google Flow Studio', 'Voice Studio', 'Storyboard', 'Design Studio', 'Timeline Editor', 'Video Preview', 'Thumbnail Studio', 'Export Center', 'Publishing Studio'],
  Studio: ['Drive & Backups', 'Subscriptions & APIs', 'System Health', 'Settings'],
} as const;

type Page = (typeof navigation)[keyof typeof navigation][number];
const sidebar = [
  ['Create Video', 'Create Content', '＋'], ['Dashboard', 'Dashboard', '◈'], ['Projects', 'My Projects', '▤'],
  ['Publishing Studio', 'Publishing Studio', '↗'], ['Growth & Analytics', 'Growth & Analytics', '▥'],
  ['Asset Library', 'Asset Library', '▧'], ['Settings', 'Settings', '⚙'],
] as const;
const settingsTools = ['AI Assistant', 'AI Memory', 'API Usage', 'Drive & Backups', 'Subscriptions & APIs', 'System Health', 'Growth & Analytics'] as const;
const assetTools = ['Design Studio', 'Media Library', 'Voice Studio', 'Google Flow Studio', 'Thumbnail Studio'] as const;
const emptyBrief: Brief = { title: '', category: 'Technology', notes: '' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The operation failed. Try again.';

function DashboardPublishing({ open }: { open: (project: string) => void }) {
  const { state, error } = usePublishingQueue();
  return <section className="card panel"><h2>Publishing activity</h2>
    {state ? <PublishingActivity state={state} open={open} /> : <p className="muted">{error || 'Loading publishing activity…'}</p>}
  </section>;
}

function DashboardConnections({ open }: { open: () => void }) {
  const [view, setView] = useState<UnifiedView>();
  useEffect(() => {
    let current = true;
    void window.studioGrowth.run('unifiedView', {}).then((data) => { if (current) setView(data as UnifiedView); }).catch(() => {});
    return () => { current = false; };
  }, []);
  return <section className="card panel"><div className="panel-heading"><h2>Connected platforms</h2>
    <button className="secondary" onClick={open}>Open analytics</button></div>
    {view?.accounts.length ? <ul className="activity-list">{view.accounts.slice(0, 6).map((account) => {
      const samples = account.audience.filter((row) => row.value !== null);
      const recent = samples.at(-1);
      const previous = samples.at(-2);
      const growth = account.platform !== 'YouTube' && recent && previous ? (netAudience(previous.value, recent.value)?.net ?? null) : null;
      return <li key={account.platform + account.id}><strong>{account.platform} · {account.label}</strong>
        <small>{account.status === 'reauthorize' ? 'Reconnect required' : account.status === 'connected' ? 'Connected' : account.status}
          {recent && ' · ' + recent.value?.toLocaleString() + (account.platform === 'YouTube' ? ' subscribers' : ' followers')}
          {growth !== null && ' · Last observed net change ' + (growth > 0 ? '+' : '') + growth.toLocaleString()}</small></li>;
    })}</ul> : <p className="muted">Connect a supported owner account to see recent authorized observations.</p>}
  </section>;
}

function App() {
  const [page, setPage] = useState<Page>('Dashboard');
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [active, setActive] = useState<Project | null>(null);
  const [savedWorkflows, setSavedWorkflows] = useState<Record<string, Workflow>>({});
  const [showArchived, setShowArchived] = useState(false);
  const [grid, setGrid] = useState(true);
  const [workflow, setWorkflow] = useState<Workflow>(newWorkflow);
  const [sourceUrl, setSourceUrl] = useState('');
  const [formMode, setFormMode] = useState<Workflow['mode']>('Manual');
  const [query, setQuery] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [productionProject, setProductionProject] = useState('');
  const [growthDraft, setGrowthDraft] = useState<string>();
  const [directorCorrection, setDirectorCorrection] = useState<string>();
  const [contentResearch, setContentResearch] = useState<ContentResearch>();
  const [pendingOpen, setPendingOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void Promise.all([window.studio.list(), window.studio.workflows()]).then(([list, saved]) => {
      setProjects(list);
      setSavedWorkflows(saved);
    }).catch((error: unknown) => setError(message(error)));
  }, []);

  function go(next: Page): void {
    setPage(next);
    if (next !== 'AI Assistant') setGrowthDraft(undefined);
    setContentResearch(undefined);
    setActive(null);
    setPreviewOpen(false);
    setError('');
    setMobileNav(false);
  }

  function updateWorkflow(state: Workflow, id = active?.id) {
    if (!id) return;
    setWorkflow(state);
    setSavedWorkflows((current) => ({ ...current, [id]: state }));
    setSavedNotice('Saving workspace position…');
    void window.studio.saveWorkflow(id, state).then(() => setSavedNotice('Workspace position saved locally'))
      .catch(() => setSavedNotice('Workspace position could not be saved.'));
  }

  function readWorkflow(id: string) {
    return savedWorkflows[id] ?? newWorkflow;
  }

  function enter(project: Project, state = readWorkflow(project.id), tool?: WorkflowTool) {
    setActive(project);
    setProductionProject(project.id);
    setPage(tool ?? stages[state.stage].tools[0]);
    setMobileNav(false);
    setContentResearch(undefined);
    setError('');
    updateWorkflow(state, project.id);
  }

  function workspaceTool(tool: WorkflowTool, stage?: number) {
    const index = stage ?? stages.findIndex(({ tools }) => (tools as readonly string[]).includes(tool));
    updateWorkflow({ ...workflow, stage: index < 0 ? workflow.stage : index });
    if (tool !== 'Research Center') setContentResearch(undefined);
    setPage(tool);
    setError('');
  }

  function production(next: ContentStep | 'Research Center' | 'Media Library' | 'Content Import' | 'AI Director' | 'Trending Topics' | 'Video Preview' | 'Settings' | 'Thumbnail Studio' | 'Export Center' | 'Publishing Studio', projectId: string) {
    if (active?.id === projectId) {
      if (next === 'Settings') setPage(next);
      else workspaceTool(next);
      return;
    }
    const project = projects?.find(({ id }) => id === projectId);
    const stage = stages.findIndex(({ tools }) => (tools as readonly string[]).includes(next));
    if (project && stage >= 0) enter(project, { ...readWorkflow(projectId), stage }, next as WorkflowTool);
    else { go(next); setProductionProject(projectId); }
  }

  async function open(id: string): Promise<void> {
    setError('');
    setPendingOpen(true);
    try { enter(await window.studio.open(id)); }
    catch (error) { setError(message(error)); }
    finally { setPendingOpen(false); }
  }

  function remember(project: Project): void {
    setProjects((current) => [project, ...(current ?? []).filter(({ id }) => id !== project.id)]);
  }

  function ProjectList({ recent = false }: { recent?: boolean }) {
    if (!projects) return <p className="muted">Project list unavailable or still loading.</p>;
    if (!projects.length) return <div className="empty">
      <div className="empty-icon" aria-hidden="true">▱</div>
      <h3>No projects yet</h3>
      <p>Add a title, category, and brief for your first Somali video.</p>
      <button className="secondary" onClick={() => go('Create Video')}>Create a project</button>
    </div>;
    const rows = projects.filter(({ id, title }) => (recent ? !readWorkflow(id).archived :
      readWorkflow(id).archived === showArchived && title.toLowerCase().includes(query.trim().toLowerCase())));
    if (!rows.length) return <p className="muted">No matching projects.</p>;
    return <ul className={grid && !recent ? 'project-list projects-grid' : 'project-list'}>{(recent ? rows.slice(0, 5) : rows).map((project) => (
      <li key={project.id}>
        <button disabled={pendingOpen} onClick={() => void open(project.id)}>
          <span><strong>{project.title}</strong><small>{project.category} · {stages[readWorkflow(project.id).stage].title}</small></span>
          <span className="project-date">{dateFormat.format(new Date(project.updatedAt))} <span aria-hidden="true">↗</span></span>
        </button>
        {!recent && <div className="actions project-row-actions">
          <button className="secondary" onClick={() => void window.studio.create({
            title: (project.title.slice(0, 110) + ' (copy)'), category: project.category, notes: project.notes,
          }).then(remember).catch((failure: unknown) => setError(message(failure)))}>Duplicate brief</button>
          <button className="secondary" onClick={() => updateWorkflow({ ...readWorkflow(project.id), archived: !showArchived }, project.id)}>
            {showArchived ? 'Unarchive' : 'Archive'}</button>
        </div>}
      </li>
    ))}</ul>;
  }

  const latestProject = projects?.find(({ id }) => !readWorkflow(id).archived);
  return <div className={page === 'Growth & Analytics' ? 'shell growth-shell' : 'shell'}>
    <aside className={mobileNav ? 'sidebar expanded' : 'sidebar'}>
      <div className="brand"><span className="brand-mark" aria-hidden="true">Y4</span><span>Y4 Video Studio</span></div>
      <button className="menu secondary" aria-expanded={mobileNav} aria-controls="studio-nav" onClick={() => setMobileNav(!mobileNav)}>Menu</button>
      <nav id="studio-nav" aria-label="Studio">
        {sidebar.map(([route, label, icon]) => <button key={route} className={route === 'Create Video' ? 'primary studio-create' : undefined}
          aria-label={label} aria-current={(active ? route === 'Create Video' : page === route) ? 'page' : undefined} onClick={() => go(route)}>
          <span aria-hidden="true">{icon}</span>{label}</button>)}
      </nav>
    </aside>
    <main className="workspace" data-studio-tool={page}>
      {page !== 'Growth & Analytics' && <header className="page-header">
        <h1>{active ? 'Create Content' : sidebar.find(([route]) => route === page)?.[1] ?? page}</h1>
        {active && <button className="secondary" onClick={() => go('Projects')}>My Projects</button>}
      </header>}
      {active && <>
        <ProjectControls key={active.id} project={active} state={workflow} tool={page}
          update={updateWorkflow} open={workspaceTool} save={() => updateWorkflow(workflow)} />
        <div className="workspace-project-bar">
          <p className="muted" aria-live="polite">{savedNotice}</p>
        </div>
      </>}
      <div className={active ? 'tool-host project-tools' : 'tool-host'}>
        <div className="tool-body">
      {error && <p className="error" role="alert">{error}</p>}
      {page === 'Dashboard' && <>
        <section className="hero">
          <div className="hero-content">
            <h2>Make your next Y4 video</h2>
            <p>Research, produce and prepare your Somali technology video in one project workspace.</p>
            <div className="actions"><button className="primary" onClick={() => go('Create Video')}>Start a project</button>
            {latestProject && <button className="secondary" disabled={pendingOpen} onClick={() => void open(latestProject.id)}>Continue last project</button>}</div>
          </div>
        </section>
        <div className="summary">
          <div className="card metric"><span>Saved projects</span><strong>{projects?.length ?? '—'}</strong></div>
          <div className="card metric"><span>Default production mode</span><strong className="metric-text">Approval</strong></div>
          <button className="card metric health-link" onClick={() => go('System Health')}><span>Tools and diagnostics</span><strong className="metric-text">System Health ↗</strong></button>
        </div>
        <section className="card panel"><div className="panel-heading"><h2>Recent projects</h2>
          {!!projects?.length && <button className="secondary" onClick={() => go('Projects')}>View all</button>}</div><ProjectList recent /></section>
        <div className="dashboard-activity"><DashboardPublishing open={(id) => void open(id)} />
          <DashboardConnections open={() => go('Growth & Analytics')} /></div>
      </>}
      {page === 'Create Video' && <>
        <section className="card panel create-setup"><h2>What would you like to create today?</h2>
          <p className="muted">Somali · 60 seconds · 30 FPS · Landscape for YouTube, Facebook and Instagram · Portrait for TikTok</p>
          <div className="actions"><button className="secondary" onClick={() => go('Content Import')}>Start with a source URL or script</button>
          <button className="secondary" onClick={() => go('Trending Topics')}>Browse trending topics</button></div>
          <label>Production mode<select value={formMode} onChange={(event) => setFormMode(event.target.value === 'Automatic' ? 'Automatic' : 'Manual')}>
            <option>Manual</option><option>Automatic</option></select></label>
          <label>Website or source URL <span className="muted">(optional)</span>
            <input type="url" maxLength={2048} value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://…" /></label>
          <p className="muted">You can attach local media in Footage &amp; Media after creating the project.</p>
        </section>
        <BriefForm initial={emptyBrief} onSubmit={async (input) => {
          const source = sourceUrl.trim();
          if (source) {
            const url = URL.parse(source);
            if (!url || url.protocol !== 'https:' || url.username || url.password || source.length > 2048) {
              throw new Error('Enter a public HTTPS source URL without credentials.');
            }
          }
          const project = await window.studio.create(input);
          remember(project);
          setSourceUrl('');
          enter(project, { ...newWorkflow, mode: formMode, sourceUrl: source || undefined });
        }} />
      </>}
      {page === 'Projects' && <section className="card panel"><h2>Saved projects</h2>
        <label>Search projects<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="actions project-filters">
          <button className="secondary" onClick={() => setShowArchived(!showArchived)}>{showArchived ? 'Show active' : 'Show archived'}</button>
          <button className="secondary" onClick={() => setGrid(!grid)}>{grid ? 'List view' : 'Grid view'}</button>
        </div><ProjectList /></section>}
      {active && page === 'Research Center' && <details open className="card panel"><summary>Project brief</summary>
        <BriefForm key={active.id} initial={active} editing onSubmit={async (input) => {
          const saved = await window.studio.save({ ...input, id: active.id, revision: active.revision });
          remember(saved); setActive(saved);
        }} />
      </details>}
      {page === 'Asset Library' && <section className="card panel"><h2>Studio assets</h2><div className="actions">
        {assetTools.map((item) => <button className="secondary" key={item} onClick={() => go(item)}>{item}</button>)}</div>
        <p className="muted">Templates, typography and branding live in Design Studio. Open a project to work with its footage, narration and thumbnails.</p>
      </section>}
      {(page === 'Asset Library' || page === 'Settings') && <details className="card panel"><summary>Studio tools</summary>
        <div className="tool-directory">{Object.entries(navigation).map(([group, items]) => <section key={group}><h3>{group}</h3>
          <div className="actions">{items.filter((item) => item !== page && !settingsTools.includes(item as typeof settingsTools[number])).map((item) =>
            <button className="secondary" key={item} onClick={() => go(item)}>{item}</button>)}</div></section>)}</div>
      </details>}
      {(page === 'Content Import' || contentResearch) && <div hidden={page !== 'Content Import'}>
        <ContentPage projects={active ? [active] : projects ?? []} initialProject={productionProject} active={page === 'Content Import'}
        onProject={(project) => { remember(project); if (!active || active.id !== project.id) enter(project, readWorkflow(project.id), 'Content Import'); }} onTrending={() => active ? workspaceTool('Trending Topics') : go('Trending Topics')} onStep={production} onResearch={(input) => {
          production('Research Center', input.project);
          setContentResearch(input);
        }} /></div>}
      {page === 'AI Director' && <DirectorPage projects={active ? [active] : projects ?? []} initialProject={productionProject} openModule={production} correction={directorCorrection} />}
      {page === 'Video Preview' && <PreviewPage projects={active ? [active] : projects ?? []} initialProject={productionProject}
        openDesign={(id) => production('Design Studio', id)} openTimeline={(id) => production('Timeline Editor', id)}
        openDirector={(id, scene) => {
          setDirectorCorrection(scene === undefined ? 'Review production preview' : `Review preview correction for scene ${scene + 1}`);
          production('AI Director', id);
        }} />}
      {page === 'Settings' && <><div className="actions">{settingsTools.map((item) => <button className="secondary" key={item} onClick={() => go(item)}>{item}</button>)}</div><StudioSettings /><GeminiSettings /><MediaProvidersSettings /></>}
      {page === 'AI Assistant' && <Assistant initialDraft={growthDraft} projects={active ? [active] : projects ?? []} openSettings={() => go('Settings')}
        onProject={remember} openResearch={(id) => production('Research Center', id)} openScript={(id) => production('Script Editor', id)}
        openVoice={(id) => production('Voice Studio', id)} openMedia={(id) => production('Media Library', id)} />}
      {page === 'Media Library' && <MediaPage projects={active ? [active] : projects ?? []} initialProject={productionProject} />}
      {page === 'Google Flow Studio' && <FlowPage projects={active ? [active] : projects ?? []} initialProject={productionProject}
        openMedia={(id) => production('Media Library', id)} openStoryboard={(id) => production('Storyboard', id)} />}
      {page === 'Design Studio' && <DesignPage projects={active ? [active] : projects ?? []} initialProject={productionProject}
        openStoryboard={(id) => production('Storyboard', id)} />}
      {page === 'Timeline Editor' && <TimelinePage projects={active ? [active] : projects ?? []} initialProject={productionProject} selectProject={setProductionProject}
        openDesign={(id) => production('Design Studio', id)} openStoryboard={(id) => production('Storyboard', id)} />}
      {page === 'Storyboard' && <MediaPage projects={active ? [active] : projects ?? []} initialProject={productionProject} storyboard selectProject={setProductionProject}
        openTimeline={(id) => production('Timeline Editor', id)} />}
      {page === 'Trending Topics' && <TrendingPage onProject={(project) => { remember(project); enter(project); }} />}
      {page === 'Research Center' && <ResearchPage projects={active ? [active] : projects ?? []} initialProject={productionProject} imported={contentResearch} initialTopic={active?.title} initialUrl={active ? workflow.sourceUrl : undefined} returnToContent={() => active ? workspaceTool('Content Import') : go('Content Import')} />}
      {page === 'Script Editor' && <ScriptPage projects={active ? [active] : projects ?? []} initialProject={productionProject}
        openResearch={(id) => production('Research Center', id)} openVoice={(id) => production('Voice Studio', id)}
        openContent={(id) => production('Content Import', id)} />}
      {page === 'Voice Studio' && <VoicePage projects={active ? [active] : projects ?? []} initialProject={productionProject} selectProject={setProductionProject}
        openScript={(id) => production('Script Editor', id)} />}
      {page === 'AI Memory' && <MemoryPage projects={active ? [active] : projects ?? []} />}
      {page === 'API Usage' && <UsagePage />}
      {(page === 'Drive & Backups' || page === 'Subscriptions & APIs') && <Suspense fallback={<p>Loading local operations…</p>}>
        <OperationsPage key={page} view={page === 'Drive & Backups' ? 'drive' : 'providers'} projects={active ? [active] : projects ?? []} />
      </Suspense>}
      {page === "Growth & Analytics" && <Suspense fallback={<p>Loading analytics…</p>}>
        <GrowthPage open={go} openProject={(id) => void open(id)} onAdvisor={(draft) => { setGrowthDraft(draft); go('AI Assistant'); }} onProject={(project) => { remember(project); enter(project, { ...newWorkflow, stage: 1 }); }} />
      </Suspense>}
      {page === 'System Health' && <SystemHealth />}
      {page === 'Thumbnail Studio' && <Suspense fallback={<p>Loading Thumbnail Studio…</p>}>
        <ThumbnailPage projects={active ? [active] : projects ?? []} initialProject={productionProject} openFlow={(id) => production('Google Flow Studio', id)} />
      </Suspense>}
      {page === 'Publishing Studio' && <Suspense fallback={<p>Loading Publishing Studio…</p>}>
        <PublishingPage projects={active ? [active] : projects ?? []} initialProject={productionProject}
          openThumbnail={(id) => production('Thumbnail Studio', id)} openExport={(id) => production('Export Center', id)} />
      </Suspense>}
      {page === 'Export Center' && <ExportCenter projects={active ? [active] : projects ?? []} initialProject={productionProject} />}
        </div>
        {active && <aside className="card panel project-preview">
          <h2>Project preview</h2>
          <button className="secondary" aria-expanded={previewOpen} onClick={() => setPreviewOpen(!previewOpen)}>
            {previewOpen ? 'Close preview' : 'Load preview'}</button>
          {previewOpen && <WorkspacePreview key={active.id + page} id={active.id}
            format={workflow.format} setFormat={(format) => updateWorkflow({ ...workflow, format })} />}
          {!previewOpen && <p className="muted">Play the current composition in landscape or portrait.</p>}
        </aside>}
      </div>
    </main>
  </div>;
}

function BriefForm({ initial, onSubmit, editing = false }: {
  initial: Brief; onSubmit: (input: Brief) => Promise<void>; editing?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await onSubmit(draft);
      if (editing) setFeedback({ text: 'Project saved locally.', error: false });
    } catch (error) {
      setFeedback({ text: message(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return <form className="card panel form" onSubmit={(event) => void submit(event)}>
    <h2>{editing ? 'Edit project brief' : 'Project brief'}</h2>
    <fieldset disabled={busy}>
      <label>Project title<input required maxLength={120} value={draft.title}
        onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Give your video a working title" /></label>
      <label>Category<select value={draft.category}
        onChange={(event) => setDraft({ ...draft, category: event.target.value as Brief['category'] })}>
        {categories.map((category) => <option key={category}>{category}</option>)}</select></label>
      <label>Notes <span className="muted">(optional)</span><textarea value={draft.notes} rows={7} maxLength={12000}
        onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
        placeholder="What should the audience learn or see?" /></label>
      <button className="primary" type="submit">{busy ? 'Saving…' : editing ? 'Save project' : 'Create project'}</button>
    </fieldset>
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'error' : 'success'}>{feedback.text}</p>}
  </form>;
}

function StudioSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    void window.studio.getSettings().then(setSettings).catch((error: unknown) => {
      setFeedback({ text: message(error), error: true });
    });
  }, []);

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!settings) return;
    setBusy(true);
    setFeedback(null);
    try {
      setSettings(await window.studio.saveSettings(settings));
      setFeedback({ text: 'Preferences saved locally.', error: false });
    } catch (error) {
      setFeedback({ text: message(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return <form className="card panel form" onSubmit={(event) => void save(event)}>
    <h2>Production preferences</h2>
    <p className="muted">These preferences apply when production and rendering become available.</p>
    {settings && <fieldset disabled={busy}>
      <label>Production mode<select value={settings.mode} onChange={(event) =>
        setSettings({ ...settings, mode: event.target.value as Settings['mode'] })}>
        {modes.map((mode) => <option key={mode}>{mode}</option>)}</select></label>
      <label>Maximum rendering concurrency<select value={settings.renderConcurrency} onChange={(event) =>
        setSettings({ ...settings, renderConcurrency: event.target.value === '1' ? 1 : 2 })}>
        <option value="1">1 worker</option><option value="2">2 workers</option></select></label>
      <button className="primary" type="submit">{busy ? 'Saving…' : 'Save preferences'}</button>
    </fieldset>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'error' : 'success'}>{feedback.text}</p>}
  </form>;
}

function SystemHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  async function refresh(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      setHealth(await window.studio.health());
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, []);
  return <section className="card panel">
    <div className="panel-heading"><h2>Local environment</h2><button className="secondary" disabled={busy}
      onClick={() => void refresh()}>{busy ? 'Checking…' : 'Refresh'}</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {health && <>
      <dl>
        <dt>Platform</dt><dd>{health.platform}</dd>
        <dt>Processor</dt><dd>{health.cpu} · {health.logicalCpus} available threads</dd>
        <dt>Memory</dt><dd>{gib(health.totalMemory)} total · {gib(health.freeMemory)} free</dd>
        <dt>Swap</dt><dd>{health.swap === null ? 'Unavailable' : gib(health.swap)}</dd>
        <dt>Project storage</dt><dd>{gib(health.freeStorage)} available</dd>
      </dl>
      <h3>Dependency versions</h3>
      <dl>{health.dependencies.map(({ name, version, requiredLater }) => <div className="dependency" key={name}>
        <dt>{name}</dt><dd>{version ?? (requiredLater ? 'Unavailable · used in later phases' : 'Version unavailable')}</dd>
      </div>)}</dl>
    </>}
  </section>;
}

createRoot(document.getElementById('root')!).render(<App />);
