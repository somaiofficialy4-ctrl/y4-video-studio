import { DirectorPage } from './director.tsx';
import { ContentPage, type ContentResearch, type ContentStep } from './content.tsx';
import { PreviewPage } from './preview.tsx';
import { ExportCenter } from './export.tsx';
import { TimelinePage } from './timeline.tsx';
import { DesignPage } from './design.tsx';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { FormEvent } from 'react';
import { categories, modes } from '../contracts.ts';
import type { Brief, Health, Project, Settings, StudioApi } from '../contracts.ts';
import { Assistant, GeminiSettings, MemoryPage, UsagePage } from './ai.tsx';
import { MediaProvidersSettings } from './media-providers.tsx';
import { ResearchPage, ScriptPage, TrendingPage } from './research.tsx';
import { VoicePage } from './voice.tsx';
import { FlowPage } from './flow.tsx';
import { MediaPage } from './media.tsx';
import './studio.css';

import type { Phase9Api } from '../publishing-contracts.ts';
const OperationsPage = lazy(() => import('./operations.tsx'));
const GrowthPage = lazy(() => import('./growth.tsx'));
const ThumbnailPage = lazy(() => import('./thumbnail.tsx'));
const PublishingPage = lazy(() => import('./publishing.tsx'));

declare global {
  interface Window { studio: StudioApi; studioPhase9: Phase9Api }
}

const navigation = {
  Workspace: ['Dashboard', 'Create Video', 'Content Import', 'Projects'],
  Intelligence: ['Growth & Analytics', 'AI Director', 'AI Assistant', 'Trending Topics', 'Research Center', 'AI Memory', 'API Usage'],
  Production: ['Script Editor', 'Media Library', 'Google Flow Studio', 'Voice Studio', 'Storyboard', 'Design Studio', 'Timeline Editor', 'Video Preview', 'Thumbnail Studio', 'Export Center', 'Publishing Studio'],
  Studio: ['Drive & Backups', 'Subscriptions & APIs', 'System Health', 'Settings'],
} as const;

type Page = (typeof navigation)[keyof typeof navigation][number];
const available = new Set<Page>(['Growth & Analytics', 'Dashboard', 'Create Video', 'Content Import', 'Projects', 'Drive & Backups', 'Subscriptions & APIs', 'System Health', 'Settings', 'AI Director', 'AI Assistant', 'AI Memory', 'API Usage',
  'Trending Topics', 'Research Center', 'Script Editor', 'Voice Studio', 'Media Library', 'Storyboard', 'Google Flow Studio', 'Design Studio', 'Timeline Editor', 'Video Preview', 'Thumbnail Studio', 'Export Center', 'Publishing Studio']);
const emptyBrief: Brief = { title: '', category: 'Technology', notes: '' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The operation failed. Try again.';

function App() {
  const [page, setPage] = useState<Page>('Dashboard');
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [active, setActive] = useState<Project | null>(null);
  const [productionProject, setProductionProject] = useState('');
  const [growthDraft, setGrowthDraft] = useState<string>();
  const [directorCorrection, setDirectorCorrection] = useState<string>();
  const [contentResearch, setContentResearch] = useState<ContentResearch>();
  const [pendingOpen, setPendingOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void window.studio.list().then(setProjects).catch((error: unknown) => setError(message(error)));
  }, []);

  function go(next: Page): void {
    setPage(next);
    if (next !== 'AI Assistant') setGrowthDraft(undefined);
    setContentResearch(undefined);
    setActive(null);
    setError('');
    setMobileNav(false);
  }

  function production(next: ContentStep | 'Research Center' | 'Media Library' | 'Content Import' | 'AI Director' | 'Trending Topics' | 'Video Preview' | 'Settings' | 'Thumbnail Studio' | 'Export Center' | 'Publishing Studio', projectId: string) {
    setProductionProject(projectId);
    go(next);
  }

  async function open(id: string): Promise<void> {
    setError('');
    setPendingOpen(true);
    try {
      const project = await window.studio.open(id);
      go('Projects');
      setActive(project);
    } catch (error) {
      setError(message(error));
    } finally {
      setPendingOpen(false);
    }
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
    return <ul className="project-list">{(recent ? projects.slice(0, 5) : projects).map((project) => (
      <li key={project.id}><button disabled={pendingOpen} onClick={() => void open(project.id)}>
        <span><strong>{project.title}</strong><small>{project.category}</small></span>
        <span className="project-date">{dateFormat.format(new Date(project.updatedAt))} <span aria-hidden="true">↗</span></span>
      </button></li>
    ))}</ul>;
  }

  return <div className={page === 'Growth & Analytics' ? 'shell growth-shell' : 'shell'}>
    <aside className={mobileNav ? 'sidebar expanded' : 'sidebar'}>
      <div className="brand"><span className="brand-mark" aria-hidden="true">Y4</span><span>Y4 Video Studio</span></div>
      <button className="menu secondary" aria-expanded={mobileNav} aria-controls="studio-nav" onClick={() => setMobileNav(!mobileNav)}>Menu</button>
      <nav id="studio-nav" aria-label="Studio">
        {Object.entries(navigation).map(([group, items]) => <div className="nav-group" key={group}>
          <div className="nav-group-label">{group}</div>
          {items.map((item) => <button key={item} data-future={!available.has(item)}
            aria-current={page === item ? 'page' : undefined} onClick={() => go(item)}>{item}</button>)}
        </div>)}
      </nav>
    </aside>
    <main className="workspace">
      {page !== 'Growth & Analytics' && <div className="topline"><span>Studio workspace</span><span className="local"><i /> Local storage</span></div>}
      {page !== 'Growth & Analytics' && <header className="page-header"><h1>{page}</h1>{(page === 'Dashboard' || (page === 'Projects' && !active)) &&
        <button className="primary" onClick={() => go('Create Video')}><span aria-hidden="true">＋ </span>Create Video</button>}</header>}
      {error && <p className="error" role="alert">{error}</p>}
      {page === 'Dashboard' && <>
        <section className="hero">
          <div className="hero-content">
            <h2>Somali video workspace</h2>
            <p>Outline an idea for a technology, AI, cybersecurity, software, or gaming video and save it to your studio.</p>
          </div>
        </section>
        <div className="summary">
          <div className="card metric"><span>Saved projects</span><strong>{projects?.length ?? '—'}</strong></div>
          <div className="card metric"><span>Default production mode</span><strong className="metric-text">Approval</strong></div>
          <button className="card metric health-link" onClick={() => go('System Health')}><span>Hardware and tools</span><strong className="metric-text">System Health ↗</strong></button>
        </div>
        <section className="card panel"><div className="panel-heading"><h2>Recent projects</h2>
          {!!projects?.length && <button className="secondary" onClick={() => go('Projects')}>View all</button>}</div><ProjectList recent /></section>
      </>}
      {page === 'Create Video' && <><div className="actions"><button className="secondary"
        onClick={() => go('Content Import')}>Start with content or a script</button></div><BriefForm initial={emptyBrief} onSubmit={async (input) => {
        const project = await window.studio.create(input);
        remember(project);
        go('Projects');
        setActive(project);
      }} /></>}
      {page === 'Projects' && (active ? <>
        <button className="secondary back" onClick={() => setActive(null)}>← All projects</button>
        <BriefForm key={active.id} initial={active} editing onSubmit={async (input) => {
          const saved = await window.studio.save({ ...input, id: active.id, revision: active.revision });
          remember(saved);
          setActive(saved);
        }} />
        <div className="actions ai-panel"><button className="secondary" onClick={() => production('Research Center', active.id)}>Research project</button>
          <button className="secondary" onClick={() => production('Script Editor', active.id)}>Edit script</button>
          <button className="secondary" onClick={() => production('Content Import', active.id)}>Import content or script</button>
          <button className="secondary" onClick={() => production('Voice Studio', active.id)}>Open Voice Studio</button>
          <button className="secondary" onClick={() => production('Media Library', active.id)}>Open Media Library</button>
          <button className="secondary" onClick={() => production('Google Flow Studio', active.id)}>Open Google Flow Studio</button>
          <button className="secondary" onClick={() => production('Design Studio', active.id)}>Open Design Studio</button>
          <button className="secondary" onClick={() => production('Timeline Editor', active.id)}>Open Timeline Editor</button></div>
      </> : <section className="card panel"><h2>Saved projects</h2><ProjectList /></section>)}
      {(page === 'Content Import' || contentResearch) && <div hidden={page !== 'Content Import'}>
        <ContentPage projects={projects ?? []} initialProject={productionProject} active={page === 'Content Import'}
        onProject={remember} onTrending={() => go('Trending Topics')} onStep={production} onResearch={(input) => {
          production('Research Center', input.project);
          setContentResearch(input);
        }} /></div>}
      {page === 'AI Director' && <DirectorPage projects={projects ?? []} initialProject={productionProject} openModule={production} correction={directorCorrection} />}
      {page === 'Video Preview' && <PreviewPage projects={projects ?? []} initialProject={productionProject}
        openDesign={(id) => production('Design Studio', id)} openTimeline={(id) => production('Timeline Editor', id)}
        openDirector={(id, scene) => {
          setDirectorCorrection(scene === undefined ? 'Review production preview' : `Review preview correction for scene ${scene + 1}`);
          production('AI Director', id);
        }} />}
      {page === 'Settings' && <><StudioSettings /><GeminiSettings /><MediaProvidersSettings /></>}
      {page === 'AI Assistant' && <Assistant initialDraft={growthDraft} projects={projects ?? []} openSettings={() => go('Settings')}
        onProject={remember} openResearch={(id) => production('Research Center', id)} openScript={(id) => production('Script Editor', id)}
        openVoice={(id) => production('Voice Studio', id)} openMedia={(id) => production('Media Library', id)} />}
      {page === 'Media Library' && <MediaPage projects={projects ?? []} initialProject={productionProject} />}
      {page === 'Google Flow Studio' && <FlowPage projects={projects ?? []} initialProject={productionProject}
        openMedia={(id) => production('Media Library', id)} openStoryboard={(id) => production('Storyboard', id)} />}
      {page === 'Design Studio' && <DesignPage projects={projects ?? []} initialProject={productionProject}
        openStoryboard={(id) => production('Storyboard', id)} />}
      {page === 'Timeline Editor' && <TimelinePage projects={projects ?? []} initialProject={productionProject} selectProject={setProductionProject}
        openDesign={(id) => production('Design Studio', id)} openStoryboard={(id) => production('Storyboard', id)} />}
      {page === 'Storyboard' && <MediaPage projects={projects ?? []} initialProject={productionProject} storyboard selectProject={setProductionProject}
        openTimeline={(id) => production('Timeline Editor', id)} />}
      {page === 'Trending Topics' && <TrendingPage onProject={(project) => { remember(project); go('Projects'); setActive(project); }} />}
      {page === 'Research Center' && <ResearchPage projects={projects ?? []} initialProject={productionProject} imported={contentResearch} returnToContent={() => go('Content Import')} />}
      {page === 'Script Editor' && <ScriptPage projects={projects ?? []} initialProject={productionProject}
        openResearch={(id) => production('Research Center', id)} openVoice={(id) => production('Voice Studio', id)}
        openContent={(id) => production('Content Import', id)} />}
      {page === 'Voice Studio' && <VoicePage projects={projects ?? []} initialProject={productionProject} selectProject={setProductionProject}
        openScript={(id) => production('Script Editor', id)} />}
      {page === 'AI Memory' && <MemoryPage projects={projects ?? []} />}
      {page === 'API Usage' && <UsagePage />}
      {(page === 'Drive & Backups' || page === 'Subscriptions & APIs') && <Suspense fallback={<p>Loading local operations…</p>}>
        <OperationsPage key={page} view={page === 'Drive & Backups' ? 'drive' : 'providers'} projects={projects ?? []} />
      </Suspense>}
      {page === "Growth & Analytics" && <Suspense fallback={<p>Loading analytics…</p>}>
        <GrowthPage open={go} onAdvisor={(draft) => { setGrowthDraft(draft); go('AI Assistant'); }} onProject={(project) => { remember(project); production("Script Editor", project.id); }} />
      </Suspense>}
      {page === 'System Health' && <SystemHealth />}
      {page === 'Thumbnail Studio' && <Suspense fallback={<p>Loading Thumbnail Studio…</p>}>
        <ThumbnailPage projects={projects ?? []} initialProject={productionProject} openFlow={(id) => production('Google Flow Studio', id)} />
      </Suspense>}
      {page === 'Publishing Studio' && <Suspense fallback={<p>Loading Publishing Studio…</p>}>
        <PublishingPage projects={projects ?? []} initialProject={productionProject}
          openThumbnail={(id) => production('Thumbnail Studio', id)} openExport={(id) => production('Export Center', id)} />
      </Suspense>}
      {page === 'Export Center' && <ExportCenter projects={projects ?? []} initialProject={productionProject} />}
      {!available.has(page) && <section className="card panel"><h2>Planned feature</h2>
        <p className="muted">{page} will become available in a later phase.</p></section>}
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
