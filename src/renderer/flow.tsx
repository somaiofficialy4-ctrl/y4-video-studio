import { useEffect, useState, type FormEvent } from 'react';
import type { Project } from '../contracts.ts';
import { flowDays, flowModels, type FlowApi, type FlowCredits, type FlowCreditSettings, type FlowDraft, type FlowModel,
  type FlowPurpose, type FlowRequest, type FlowState } from '../flow-contracts.ts';

declare global { interface Window { studioFlow: FlowApi } }

const api = window.studioFlow;
const defaultModel = (purpose: FlowPurpose) => purpose === 'video' ? 'omni-12' : 'banana-lite';

function CreditManager({ credits, busy, save }: { credits: FlowCredits; busy: boolean;
  save: (settings: FlowCreditSettings) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const balance = fields.get('balance');
    save({ balance: fields.has('clearBalance') ? null : balance === '' ? undefined : Number(balance),
      daily: Number(fields.get('daily')), monthly: Number(fields.get('monthly')) });
  }
  return <section className="card panel">
    <h2>Flow Credit Manager</h2>
    <p>Available locally {credits.balance ?? 'unknown'} · Daily {credits.dayUsed}/{credits.daily} · Monthly {credits.monthUsed}/{credits.monthly}</p>
    <p className="muted">Allowances use UTC calendar periods and include outstanding approvals. Plus adds 200 credits each billing cycle to Flow’s daily pool. Settle outstanding approvals before copying a fresh balance from your Flow profile.</p>
    {credits.updatedAt && <p className="muted">Balance entered {new Date(credits.updatedAt).toLocaleString()}</p>}
    <form className="brief" onSubmit={submit}>
      <label>Current balance from Flow<input name="balance" type="number" min="0" max="100000" placeholder="Leave blank to keep current entry" /></label>
      <label><input name="clearBalance" type="checkbox" /> Clear the recorded balance</label>
      <label>Daily allowance<input name="daily" type="number" min="0" max="100000" required defaultValue={credits.daily} /></label>
      <label>Monthly allowance<input name="monthly" type="number" min="0" max="100000" required defaultValue={credits.monthly} /></label>
      <button className="secondary" disabled={busy}>Save credit settings</button>
    </form>
  </section>;
}

export function FlowPage({ projects, initialProject, openMedia, openStoryboard }: { projects: Project[]; initialProject: string;
  openMedia: (id: string) => void; openStoryboard: (id: string) => void }) {
  const [selection, setProject] = useState<string>();
  const project = selection ?? (initialProject || projects[0]?.id || '');
  return <>
    <section className="card panel"><label>Project<select value={project} onChange={(event) => setProject(event.target.value)}>
      <option value="">Select a project</option>
      {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
    </select></label></section>
    <FlowWorkspace key={project} project={project} openMedia={openMedia} openStoryboard={openStoryboard} />
  </>;
}

function FlowWorkspace({ project, openMedia, openStoryboard }: { project: string;
  openMedia: (id: string) => void; openStoryboard: (id: string) => void }) {
  const [state, setState] = useState<FlowState>();
  const [credits, setCredits] = useState<FlowCredits>();
  const [purpose, setPurpose] = useState<FlowPurpose>('video');
  const [model, setModel] = useState<FlowModel>('omni-12');
  const [scene, setScene] = useState(0);
  const [seconds, setSeconds] = useState(6);
  const [resolution, setResolution] = useState<'360p' | '720p'>('360p');
  const [visualDirection, setVisualDirection] = useState('');
  const [review, setReview] = useState<{ draft: FlowDraft; prompt: string; credits: number }>();
  const [confirmed, setConfirmed] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const report = (problem: unknown) => setError(problem instanceof Error ?
    problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The Flow action failed.');

  useEffect(() => {
    let active = true;
    void Promise.all([api.credits(), project ? api.state(project) : undefined]).then(([balance, data]) => {
      if (active) { setCredits(balance); setState(data); }
    }).catch((problem) => { if (active) report(problem); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [project]);

  async function refresh() {
    const [balance, data] = await Promise.all([api.credits(), project ? api.state(project) : undefined]);
    setCredits(balance);
    setState(data);
  }

  async function run(action: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusy(true);
    try { await action(); } catch (problem) { report(problem); } finally { setBusy(false); }
  }

  function resetReview() { setReview(undefined); setConfirmed(false); }

  const choices = (Object.keys(flowModels) as FlowModel[]).filter((key) => {
    const item = flowModels[key];
    return item.video === (purpose === 'video') && (!('retires' in item) || flowDays(new Date()).day < item.retires);
  });
  const durations = model === 'omni-12' ? Array.from({ length: 13 }, (_, index) => index + 3) :
    model === 'veo-quality' ? [8] : [4, 6, 8];

  function regenerate(item: FlowRequest) {
    resetReview();
    setPurpose(item.purpose);
    const retryModel = choicesForRetry(item);
    setModel(retryModel);
    setScene(item.scene ?? 0);
    setSeconds(retryModel === item.model ? item.seconds : 6);
    setResolution(item.resolution);
    setVisualDirection(item.visualDirection);
    setNotice('Update the visual direction if needed, then prepare a new estimate.');
  }

  return <div className="ai-panel">
    <p className="muted">Use your signed-in Google AI Plus account in the browser. Estimates cover one output. Compare the model, duration, resolution, output count and credit total in Flow before generating.</p>
    {credits && <CreditManager credits={credits} busy={busy} save={(settings) => void run(async () => {
      setCredits(await api.configure(settings)); setNotice('Credit settings saved.');
    })} />}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="muted" role="status">{notice}</p>}
    {project && <section className="card panel">
      <div className="panel-heading"><h2>Prepare a prompt</h2><button className="secondary" disabled={busy}
        onClick={() => void run(async () => { resetReview(); await refresh(); })}>Refresh</button></div>
      {state?.revision == null ? <p className="muted">Approve the current script in Script Editor to prepare prompts.</p> : <>
        <p>Start with authorized website recordings and product demonstrations in Storyboard. Generated footage is illustrative B-roll.</p>
        <div className="actions"><button className="secondary" onClick={() => openStoryboard(project)}>Open Storyboard</button>
          <button className="secondary" onClick={() => openMedia(project)}>Open Media Library</button></div>
        <form className="brief" onChange={resetReview} onSubmit={(event) => {
          event.preventDefault();
          const draft: FlowDraft = { project, revision: state.revision!, scene: purpose === 'thumbnail' ? null : scene,
            purpose, model, seconds: purpose === 'video' ? seconds : 0, resolution, visualDirection };
          void run(async () => setReview({ draft, ...await api.prepare(draft) }));
        }}>
          <label>Asset type<select value={purpose} onChange={(event) => {
            const next = event.target.value as FlowPurpose;
            setPurpose(next); setModel(defaultModel(next)); setSeconds(6);
          }}><option value="video">Scene video</option><option value="image">Scene illustration</option><option value="thumbnail">Project thumbnail</option></select></label>
          {purpose !== 'thumbnail' && <label>Scene<select value={scene} onChange={(event) => setScene(Number(event.target.value))}>
            {state.scenes.map(({ index, authentic }) => <option key={index} value={index}>
              Scene {index + 1}{authentic ? ' · authentic footage available' : ''}
            </option>)}</select></label>}
          {purpose !== 'thumbnail' && <p>{state.scenes.find(({ index }) => index === scene)?.narration}</p>}
          <label>Flow model<select value={model} onChange={(event) => {
            const next = event.target.value as FlowModel;
            setModel(next); setSeconds(next === 'veo-quality' ? 8 : 6);
          }}>{choices.map((key) => {
            const item = flowModels[key];
            return <option key={key} value={key}>{item.label}{'retires' in item ? ' · retires Dec 5, 2026' : ''}</option>;
          })}</select></label>
          {purpose === 'video' && <label>Clip duration<select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>
            {durations.map((duration) => <option key={duration} value={duration}>{duration} seconds</option>)}</select></label>}
          {model === 'omni-12' && <label>Generation resolution<select value={resolution}
            onChange={(event) => setResolution(event.target.value as typeof resolution)}><option>360p</option><option>720p</option></select></label>}
          <label>Visual direction (optional)<textarea value={visualDirection} maxLength={500}
            onChange={(event) => setVisualDirection(event.target.value)} /></label>
          <button className="secondary" disabled={busy}>Prepare prompt and estimate</button>
        </form>
        {review && <div className="research-row">
          <label>Prepared prompt<textarea rows={7} readOnly value={review.prompt} /></label>
          <p>Estimated cost for one output · <strong>{review.credits} credits</strong></p>
          <label><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            {review.draft.purpose === 'video' ? ' I checked for suitable authentic footage and approve this estimate.' : ' I approve this generation estimate.'}</label>
          <div className="actions"><button className="primary" disabled={busy || !confirmed} onClick={() => void run(async () => {
            await api.approve({ ...review.draft, credits: review.credits, confirmed: true }); resetReview(); await refresh();
            setNotice('Generation approved. Open Flow from the approval below.');
          })}>Approve one generation</button></div>
        </div>}
      </>}
    </section>}
    {!!state?.requests.length && <section className="card panel">
      <h2>Generation approvals</h2>
      <p className="muted">Open Flow copies the approved prompt for you. After generating there, record the generation here and select your downloaded file. Review it in Media Library.</p>
      <label><input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
        I have permission to reuse the Flow output I select.</label>
      {state.requests.map((item) => {
        const current = item.revision === state.revision;
        const target = { project, id: item.id };
        return <article className="research-row" key={item.id}>
          <h3>{item.scene === null ? 'Thumbnail' : `Scene ${item.scene + 1}`} · {flowModels[item.model].label}</h3>
          <p>{item.purpose} · {item.credits} credits · {item.status === 'used' ? 'generation recorded' : item.status === 'reserved' ? 'approved' : 'cancelled'}
            {!current && ' · previous script'}</p>
          <div className="actions">
            {item.status === 'reserved' && <>
              <button className="primary" disabled={busy || !current} onClick={() => void run(async () => {
                await api.open(target); setNotice('Prompt copied. Paste it in Flow and verify the total for one output.');
              })}>Copy prompt and open Flow</button>
              <button className="secondary" disabled={busy} onClick={() => void run(async () => {
                await api.settle({ ...target, used: true }); await refresh();
              })}>Record generation</button>
              <button className="secondary" disabled={busy} onClick={() => void run(async () => {
                await api.settle({ ...target, used: false }); await refresh();
              })}>Release unused approval</button>
            </>}
            {item.status === 'used' && <button className="primary" disabled={busy || !authorized || !current}
              onClick={() => void run(async () => {
                if (await api.importMedia({ ...target, authorized: true })) setNotice('Output saved for review in Media Library.');
                setAuthorized(false);
              })}>Import download</button>}
            {item.status !== 'reserved' && current && <button className="secondary" disabled={busy}
              onClick={() => regenerate(item)}>Prepare regeneration</button>}
          </div>
        </article>;
      })}
    </section>}
  </div>;
}

function choicesForRetry(item: FlowRequest): FlowModel {
  const model = flowModels[item.model];
  return 'retires' in model && flowDays(new Date()).day >= model.retires ? defaultModel(item.purpose) : item.model;
}
