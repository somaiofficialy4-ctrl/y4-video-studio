import { useEffect, useState } from 'react';
import { visibilities, type Visibility, type PublishingQueueApi, type UploadJob } from '../publishing-queue.ts';
import type { UnifiedView } from '../unified-analytics.ts';
import type { Publication } from '../publishing-contracts.ts';
import { platformPresets } from '../publishing-contracts.ts';

declare global { interface Window { studioPublishing: PublishingQueueApi } }
type QueueState = Awaited<ReturnType<PublishingQueueApi['state']>>;
const describe = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') :
  'Publishing operation failed.';

export function usePublishingQueue(project?: string, poll = false) {
  const [state, setState] = useState<QueueState>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    const refresh = () => void window.studioPublishing.state(project).then((value) => {
      if (current) { setState(value); setError(''); }
    }).catch((failure: unknown) => { if (current) setError(describe(failure)); });
    refresh();
    const timer = poll ? setInterval(refresh, 2500) : undefined;
    return () => { current = false; clearInterval(timer); };
  }, [project, poll]);
  return { state, setState, error };
}

export function PublishingActivity({ state, open }: { state: QueueState; open?: (project: string) => void }) {
  if (!state.jobs.length && !state.plans.length) return <p className="muted">No scheduled uploads or manual publishing records yet.</p>;
  return <ul className="activity-list">
    {state.jobs.slice(0, 5).map((job) => <li key={job.id}><strong>{job.title}</strong><small>YouTube · {job.status}
      {job.scheduledAt && job.status === 'scheduled' ? ' · ' + new Date(job.scheduledAt).toLocaleString() : ''}</small>
      {open && <button className="secondary" onClick={() => open(job.project)}>Open project</button>}</li>)}
    {state.plans.slice(0, 5).map((plan) => <li key={plan.project + plan.platform}><strong>{plan.title || plan.projectTitle}</strong>
      <small>{platformPresets[plan.platform].label} · {plan.url ? 'Manually recorded' : 'Manual plan · ' + plan.plannedAt}</small>
      {open && <button className="secondary" onClick={() => open(plan.project)}>Open project</button>}</li>)}
  </ul>;
}

export function youtubeVideoId(result: string | null) {
  return /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(result ?? '')?.[1];
}

function ProjectPerformance({ job }: { job: UploadJob }) {
  const [state, setState] = useState<UnifiedView>();
  useEffect(() => {
    let current = true;
    void window.studioGrowth.run('unifiedView', {}).then((data) => { if (current) setState(data as UnifiedView); }).catch(() => {});
    return () => { current = false; };
  }, [job.result]);
  const id = youtubeVideoId(job.result);
  const snapshot = state?.accounts.find((account) => account.platform === 'YouTube' && account.id === job.channel)?.snapshot;
  const post = id && snapshot?.posts.find((item) => item.id === id);
  if (!post) return <p className="muted">No cached authorized ranking for this video. Eligible observations can appear after an analytics refresh.</p>;
  return <dl aria-label="Authorized YouTube performance">
    <dt>Reporting period</dt><dd>{snapshot!.from} to {snapshot!.to}</dd>
    <dt>Views</dt><dd>{post.views?.toLocaleString() ?? 'Unavailable'}</dd>
    <dt>Likes</dt><dd>{post.likes?.toLocaleString() ?? 'Unavailable'}</dd>
    <dt>Comments</dt><dd>{post.comments?.toLocaleString() ?? 'Unavailable'}</dd>
    <dt>Shares</dt><dd>{post.shares?.toLocaleString() ?? 'Unavailable'}</dd>
  </dl>;
}

export function PublishingQueuePanel({ project, entry, chosenMaster }: {
  project: string; entry: Publication; chosenMaster: string;
}) {
  const { state, setState, error: readError } = usePublishingQueue(project, true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kids, setKids] = useState('');
  const [synthetic, setSynthetic] = useState('');
  const [date, setDate] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [confirmation, setConfirmation] = useState(false);
  const channel = state?.channel;
  const canUpload = !!channel && !!entry.metadata.master && (entry.status === 'approved' || entry.status === 'exported');
  useEffect(() => { setConfirmation(false); }, [entry.version, channel?.id]);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setConfirmation(false);
    try { await action(); setState(await window.studioPublishing.state(project)); }
    catch (failure) { setError(describe(failure)); }
    finally { setBusy(false); }
  }
  function action(job: UploadJob, next: 'cancel' | 'retry') {
    if (window.confirm(next === 'retry' ? 'Resume the same approved YouTube upload with ' + job.visibility + ' visibility?' : 'Cancel this local upload? A video already accepted by YouTube may remain there.')) {
      void run(() => window.studioPublishing.change({ id: job.id, action: next, confirmed: true }));
    }
  }
  return <section className="card panel publishing-queue">
    <h2>Publishing access and queue</h2>
    <p className="muted">Facebook and Instagram use manual packages with the current read permissions. TikTok analytics production approval is pending. Use a manual package for TikTok publishing.</p>
    {!state?.enabled ? <p className="muted">Direct upload is unavailable in this session.</p> : <>
      <p>{channel ? `YouTube publishing channel · ${channel.label}` : 'YouTube publishing authorization is separate from analytics.'}</p>
      {state.secure ? <div className="actions">
        <button className="secondary" disabled={busy} onClick={() => {
          if (window.confirm('Open Google sign-in to authorize YouTube uploads and verify the destination channel?')) {
            void run(() => window.studioPublishing.connect(true));
          }
        }}>{channel ? 'Switch publishing channel' : 'Authorize YouTube publishing'}</button>
        {channel && <button className="secondary" disabled={busy} onClick={() => {
          if (window.confirm('Remove the local YouTube publishing grant? YouTube analytics credentials are managed separately.')) {
            void run(() => window.studioPublishing.disconnect(true));
          }
        }}>Disconnect publishing</button>}
      </div> : <p className="muted">Unlock the desktop keyring to authorize publishing.</p>}
      {canUpload && channel && <fieldset disabled={busy} className="upload-review">
        <legend>YouTube upload</legend>
        <dl><dt>Channel</dt><dd>{channel.label} · {channel.id}</dd>
          <dt>Video</dt><dd>{chosenMaster || 'Approved landscape master'} · landscape.mp4</dd>
          <dt>Title</dt><dd>{entry.metadata.title}</dd>
          <dt>Description</dt><dd>{entry.metadata.description || 'Empty'}</dd>
          <dt>Hashtags</dt><dd>{entry.metadata.hashtags.join(' ') || 'None'}</dd>
          </dl>
        <label>Audience<select value={kids} onChange={(event) => { setKids(event.target.value); setConfirmation(false); }}>
          <option value="">Choose audience</option><option value="yes">Made for kids</option><option value="no">Not made for kids</option></select></label>
        <label>Requires altered or synthetic content disclosure?<select value={synthetic} onChange={(event) => { setSynthetic(event.target.value); setConfirmation(false); }}>
          <option value="">Choose disclosure</option><option value="yes">Yes</option><option value="no">No</option></select></label>
        <label>Visibility<select value={visibility} onChange={(event) => {
          setVisibility(event.target.value as Visibility); setDate(''); setConfirmation(false);
        }}>{visibilities.map((item) => <option key={item}>{item}</option>)}</select></label>
        {visibility === 'private' ? <>
          <label>Upload time (optional)<input type="datetime-local" value={date} onChange={(event) => { setDate(event.target.value); setConfirmation(false); }} /></label>
          <p className="muted">Scheduled uploads are private. Keep Y4 Video Studio running and connected. Missed uploads require a fresh confirmation.</p>
        </> : <p className="muted">Anyone {visibility === 'unlisted' ? 'with the link may' : 'may'} view the video once YouTube makes it available. Availability depends on the channel and provider policy.</p>}
        <label className="check"><input type="checkbox" checked={confirmation} onChange={(event) => setConfirmation(event.target.checked)} />
          I approve uploading this exact video and metadata to the channel shown with {visibility} visibility.</label>
        <button className="primary" disabled={!confirmation || !kids || !synthetic} onClick={() => void run(() => window.studioPublishing.enqueue({
          project, version: entry.version, channel: channel.id, visibility, scheduledAt: date ? new Date(date).getTime() : null,
          madeForKids: kids === 'yes', synthetic: synthetic === 'yes', confirmed: confirmation,
        }))}>{date ? 'Schedule private upload' : 'Upload now'}</button>
      </fieldset>}
    </>}
    {(error || readError) && <p className="error" role="alert">{error || readError}</p>}
    {busy && <p aria-live="polite">Working…</p>}
    {state?.jobs.map((job) => <article className="queue-entry" key={job.id}>
      <h3>{job.title} · {job.status}</h3><p>{job.detail}</p>
      {job.scheduledAt !== null && <p className="muted">{new Date(job.scheduledAt).toLocaleString()}</p>}
      {job.status === 'uploading' && <progress aria-label="YouTube upload progress" max={job.size || 1} value={job.uploaded} />}
      {job.result && <div className="actions"><code>{job.result}</code><button className="secondary"
        onClick={() => void run(() => window.studioPhase9.copyText(job.result!))}>Copy video link</button></div>}
      {job.result && <ProjectPerformance job={job} />}
      <div className="actions">
        {['scheduled', 'queued', 'uploading', 'failed', 'needs review', 'authorization required'].includes(job.status) &&
          <button className="secondary" disabled={busy} onClick={() => action(job, 'cancel')}>Cancel local upload</button>}
        {['failed', 'cancelled', 'needs review', 'authorization required'].includes(job.status) &&
          <button className="secondary" disabled={busy} onClick={() => action(job, 'retry')}>Review and resume</button>}
      </div>
    </article>)}
  </section>;
}
