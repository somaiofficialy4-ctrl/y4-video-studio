import { useEffect, useRef, useState } from 'react';
import type { Project } from '../contracts.ts';
import type { OperationsApi, OperationsState, ProviderReport, ProviderSettings, RestoreResult } from '../operations-contracts.ts';
import { GeminiSettings } from './ai.tsx';
import { MediaProvidersSettings } from './media-providers.tsx';

declare global { interface Window { studioOperations: OperationsApi } }

const errorText = (reason: unknown) => reason instanceof Error
  ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'The operation could not be completed.';
const bytes = (input?: number) => input === undefined ? 'Unknown' : input >= 1024 ** 3 ? `${(input / 1024 ** 3).toFixed(2)} GiB` :
  `${(input / 1024 ** 2).toFixed(2)} MiB`;
const date = (at?: number) => at ? new Date(at).toLocaleString() : '—';
type Run = (label: string, action: () => Promise<OperationsState | RestoreResult | void>, onRetry?: (retry: boolean) => void) => void;

export default function OperationsPage({ view, projects }: { view: 'drive' | 'providers'; projects: Project[] }) {
  const api = window.studioOperations;
  const [state, setState] = useState<OperationsState>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      const started = generation.current;
      try {
        const result = await api.state();
        if (live && started === generation.current) setState(result);
      } catch (failure) {
        if (live && started === generation.current) setError(errorText(failure));
      }
      if (live) timer = setTimeout(() => void read(), 1700);
    }
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, [api]);

  const run: Run = (label, action, onRetry) => {
    setError('');
    setNotice('');
    setBusy(label);
    generation.current++;
    void action().then((result) => {
      if (result && 'status' in result) {
        setState(result.state);
        onRetry?.(result.status === 'cancelled');
        setNotice(result.status === 'restored' ? 'Restore complete. The new workspace is ready to open.' : 'Restore cancelled. Existing files were preserved.');
      } else {
        if (result) setState(result);
        setNotice(label + ' finished.');
      }
    }).catch((failure: unknown) => {
      setError(errorText(failure));
      onRetry?.(true);
    }).finally(() => {
      generation.current++;
      setState((previous) => previous && { ...previous, working: undefined });
      setBusy('');
    });
  };

  if (!state) return <section className="card panel"><p role={error ? 'alert' : 'status'}>{error || 'Loading studio operations…'}</p></section>;
  return <div className="ai-stack">
    {(busy || state.working || error || notice) && <section className="card panel">
      {error && <p role="alert">{error}</p>}
      {notice && !busy && <p role="status">{notice}</p>}
      {(busy || state.working) && <div className="actions">
        <p role="status">{state.working?.detail ?? busy}</p>
        {state.working?.total !== undefined && state.working.completed !== undefined &&
          <progress aria-label="Operation progress" max={state.working.total} value={state.working.completed} />}
        {state.working?.speed !== undefined && state.working.completed !== undefined && state.working.total !== undefined && <p>
          {bytes(state.working.completed)} of {bytes(state.working.total)} · {(100 * state.working.completed / state.working.total).toFixed(1)}%
          {' · '}{(state.working.speed / 1024).toFixed(1)} KiB/s
          {' · '}{state.working.remaining === undefined ? 'Estimating time remaining' :
            `${Math.ceil(state.working.remaining)} seconds remaining`}
        </p>}
        {state.working && <button className="secondary" onClick={() => void api.cancel().catch((reason: unknown) => setError(errorText(reason)))}>Cancel operation</button>}
      </div>}
    </section>}
    {view === 'drive'
      ? <DrivePanels api={api} state={state} busy={!!busy || !!state.working} run={run} projects={projects} />
      : <SubscriptionPanels api={api} state={state} busy={!!busy} run={run} />}
  </div>;
}

function DrivePanels({ api, state, busy, run, projects }: { api: OperationsApi; state: OperationsState; busy: boolean; run: Run; projects: Project[] }) {
  const [encrypt, setEncrypt] = useState(false);
  const [media, setMedia] = useState(true);
  const [cloud, setCloud] = useState(false);
  const [hours, setHours] = useState(24);
  const [permission, setPermission] = useState(false);
  const [revoke, setRevoke] = useState(false);
  const [item, setItem] = useState('backup');
  const [downloadRetry, setDownloadRetry] = useState<{ id: string; account?: string }>();
  const [backup, setBackup] = useState('');
  const [expiry, setExpiry] = useState(false);
  const active = state.accounts.find(({ id }) => id === state.active);
  const approve = (action: () => void) => { setPermission(false); action(); };
  const scope = state.schedule;
  return <>
    <section className="card panel form">
      <h2>Google Drive account</h2>
      {!state.secure && <p role="status">Unlock a supported Secret Service or KWallet keyring to connect. Local backups remain available.</p>}
      <details><summary>Desktop OAuth setup</summary>
        <ol>
          <li>In Google Cloud Console, enable the Google Drive API in your chosen project.</li>
          <li>Configure the OAuth consent screen and add your Google account as a test user if the app is in testing.</li>
          <li>Create a <strong>Desktop app</strong> OAuth client and download its JSON. Choose that file below.</li>
          <li>Select <strong>Connect another account</strong> to grant per-file Drive access in your browser.</li>
        </ol>
        <p>Client configuration and refresh tokens are stored in the OS-backed credential store. The browser sign-in does not upload files.</p>
      </details>
      <div className="actions">
        <button disabled={busy || !state.secure || !!state.accounts.length} onClick={() => run('OAuth configuration', api.setup)}>{state.configured ? 'Replace Desktop OAuth client' : 'Import Desktop OAuth client'}</button>
        <button disabled={busy || !state.secure || !state.configured} onClick={() => run('Google account connection', api.connect)}>Connect another account</button>
      </div>
      {!!state.accounts.length && <>
        <label>Active account <select disabled={busy} value={state.active ?? ''} onChange={(event) =>
          run('Account selection', () => api.select(event.target.value))}>
          {state.accounts.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <p>Provider-reported storage · Used {bytes(active?.used)} · Limit {bytes(active?.limit)} · Observed {date(active?.observed)}</p>
        {active?.limit !== undefined && active.used !== undefined && active.used >= active.limit * .9 &&
          <p role="alert">Less than 10% of the reported Drive storage is available.</p>}
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => run('Drive refresh', api.quota)}>Refresh storage and backups</button>
          <label><input type="checkbox" checked={revoke} onChange={(event) => setRevoke(event.target.checked)} /> Revoke authorization at Google as well</label>
          <button className="secondary" disabled={busy || !permission} onClick={() => approve(() =>
            run('Drive disconnection', () => api.disconnect({ confirmed: true, revoke })))}>Disconnect active account</button>
        </div>
      </>}
    </section>
    <section className="card panel form">
      <h2>Backup and restore</h2>
      <p>Backups include all projects in this workspace. An archive can contain private project content. Choose where to store it.</p>
      <label><input type="checkbox" checked={media} onChange={(event) => setMedia(event.target.checked)} /> Include original media, audio, logos, fonts, thumbnails and completed delivery files</label>
      <label><input type="checkbox" checked={encrypt} onChange={(event) => setEncrypt(event.target.checked)} /> Encrypt this manual backup with a passphrase</label>
      <label><input type="checkbox" checked={permission} onChange={(event) => setPermission(event.target.checked)} />
        I explicitly authorize the selected upload, restore, workspace restart or disconnection. Existing files stay in place.</label>
      <div className="actions">
        <button disabled={busy} onClick={() => run('Local backup', () => api.backup({ includeMedia: media, encrypt }))}>Create local backup</button>
        <button className="secondary" disabled={busy || !permission} onClick={() => approve(() =>
          run('Local restore', () => api.restore({ confirmed: true })))}>Restore local backup to new workspace</button>
      </div>
      {state.archive && <p>Latest local backup <code>{state.archive}</code></p>}
      {state.restored && <div className="form" aria-label="Restored workspace ready">
        <p>Verified restored workspace <code>{state.restored}</code></p>
        <button disabled={busy} onClick={() => run('Workspace restart', () => api.openRestore({ confirmed: true }))}>
          Open restored workspace
        </button>
        <p>Opening this workspace restarts Y4. The original workspace remains available.</p>
      </div>}
      {state.secondary && <div className="form" aria-label="Active restored workspace">
        <p>Active restored workspace <code>{state.workspace}</code></p>
        <button className="secondary" disabled={busy} onClick={() => run('Workspace restart', () => api.original({ confirmed: true }))}>
          Return to original workspace
        </button>
      </div>}
      <h3>Automatic backups</h3>
      <p>Schedules run while the app is open and use the standard archive format. Local backups run with or without a connected account.</p>
      <label>Interval <select value={hours} onChange={(event) => setHours(Number(event.target.value))}>
        <option value={6}>6 hours</option><option value={12}>12 hours</option><option value={24}>Daily</option><option value={168}>Weekly</option>
      </select></label>
      <label><input type="checkbox" checked={cloud} disabled={!active} onChange={(event) => setCloud(event.target.checked)} />
        Also upload each scheduled snapshot to {active?.label ?? 'the selected Drive account'}</label>
      {cloud && <label><input type="checkbox" checked={expiry} onChange={(event) => setExpiry(event.target.checked)} />
        Authorize recurring uploads of all projects in this workspace to this account until I disable the schedule.</label>}
      <div className="actions">
        <button disabled={busy || state.secondary || (cloud && (!expiry || !active))} onClick={() =>
          run('Backup schedule', () => api.schedule({ hours, includeMedia: media, cloud, confirmed: expiry, account: active?.id }))}>Choose folder and save schedule</button>
        <button className="secondary" disabled={busy || !scope?.hours} onClick={() =>
          run('Disable schedule', () => api.schedule({ hours: 0, includeMedia: false, cloud: false, confirmed: false }))}>Disable schedule</button>
      </div>
      {!!scope?.hours && <p>Every {scope.hours} hours · {scope.cloud ? 'Local and account-bound Drive copy' : 'Local only'} · Next {date(scope.next)} · Last {date(scope.last)}</p>}
      {scope?.error && <p role="alert">{scope.error}</p>}
    </section>
    <section className="card panel form">
      <h2>Drive transfers</h2>
      <label>Upload item <select value={item} onChange={(event) => setItem(event.target.value)}>
        <option value="backup" disabled={!state.archive}>Latest local studio backup</option>
        {state.publications.map((entry) => <option key={entry.id} value={entry.id}>
          {projects.find(({ id }) => id === entry.project)?.title ?? 'Project'} · {entry.kind} · {entry.label}
        </option>)}
      </select></label>
      <button disabled={busy || !active || !permission || (item === 'backup' && !state.archive)} onClick={() => approve(() =>
        run('Drive upload', () => api.upload({ item, confirmed: true })))}>Upload selected item</button>
      {!!state.transfers.length && <ul>{state.transfers.map((row) => <li key={row.id}>
        <strong>{row.name}</strong> · {row.status} · {bytes(row.bytes)} · {row.detail}{' '}
        {row.status !== 'complete' && <button className="secondary" disabled={busy || !permission} onClick={() => approve(() =>
          run('Drive retry', () => api.retry({ id: row.id, confirmed: true, separate: row.status === 'conflict' })))}>
          {row.status === 'conflict' ? 'Preserve both and retry' : 'Retry transfer'}
        </button>}
      </li>)}</ul>}
      <label>Drive backup <select value={backup} onChange={(event) => setBackup(event.target.value)}>
        <option value="">Choose after refreshing Drive</option>
        {state.cloudBackups.map((file) => <option value={file.id} key={file.id}>{file.name} · {bytes(file.bytes)}</option>)}
      </select></label>
      <button className="secondary" disabled={busy || !active || !permission || !state.cloudBackups.some(({ id }) => id === backup)}
        onClick={() => approve(() => run('Drive backup restore', () => api.download({ id: backup, confirmed: true }),
          (retry) => setDownloadRetry(retry ? { id: backup, account: active?.id } : undefined)))}>
        {downloadRetry?.id === backup && downloadRetry.account === active?.id
          ? 'Retry download and restore' : 'Download and restore to new workspace'}
      </button>
    </section>
  </>;
}

function SubscriptionPanels({ api, state, busy, run }: { api: OperationsApi; state: OperationsState; busy: boolean; run: Run }) {
  const [selected, select] = useState(state.providers[0].provider);
  const report = state.providers.find(({ provider }) => provider === selected)!;
  return <>
    <section className="card panel">
      <h2>Subscriptions &amp; APIs</h2>
      <p>Usage comes from this workspace. A recorded date or balance is a manual reference. Provider data is shown with its source and observation time.</p>
      <div className="ops-grid">{state.providers.map((row) => <article key={row.provider}>
        <button className="secondary" aria-pressed={selected === row.provider} onClick={() => select(row.provider)}>{row.provider}</button>
        <p>{row.daily === null ? 'Usage unavailable' : `${row.daily} today (UTC) · ${row.monthly} this month · ${row.usageUnit}`}</p>
        {row.settings.balance !== null && <p>Manual balance {row.settings.balance} {row.settings.unit} · {date(row.updated)}</p>}
        {row.warnings.map((warning) => <p key={warning} className="error">{warning}</p>)}
      </article>)}</div>
    </section>
    <ProviderForm key={report.provider + ':' + report.updated} row={report} busy={busy} save={(settings) =>
      run('Provider preferences', () => api.provider({ provider: report.provider, settings }))} />
    {selected === 'Google Drive' && <section className="card panel">
      <h3>Drive storage</h3>
      {state.accounts.map((account) => <p key={account.id}>{account.label} · {bytes(account.used)} used of {bytes(account.limit)} · Google reported {date(account.observed)}</p>)}
      {!state.accounts.length && <p>Connect an account in Drive &amp; Backups to read storage quota.</p>}
    </section>}
    <BudgetForms key={JSON.stringify(state.limits)} state={state} api={api} run={run} busy={busy} />
    <details className="card panel"><summary>Gemini credential and free-only settings</summary><GeminiSettings /></details>
    <details className="card panel"><summary>Pixabay and Pexels credentials</summary><MediaProvidersSettings /></details>
  </>;
}

const optional = (input: string) => input === '' ? null : Number(input);
function ProviderForm({ row, busy, save }: { row: ProviderReport; busy: boolean; save: (settings: ProviderSettings) => void }) {
  const [data, setData] = useState(row.settings);
  const edit = (patch: Partial<ProviderSettings>) => setData({ ...data, ...patch });
  const showBudget = !['Google AI Plus', 'Google Flow'].includes(row.provider);
  return <form className="card panel form" onSubmit={(event) => { event.preventDefault(); save(data); }}>
    <h3>{row.provider}</h3>
    <p>{row.detail}</p>
    <fieldset disabled={busy}>
      <label>Plan or entitlement as observed <input value={data.plan} maxLength={80} onChange={(event) => edit({ plan: event.target.value })} /></label>
      {(['start', 'expiry', 'renew'] as const).map((key) => <label key={key}>{key === 'renew' ? 'Renewal date' : key === 'expiry' ? 'Expiry date' : 'Start date'}
        <input type="date" value={data[key]} onChange={(event) => edit({ [key]: event.target.value })} /></label>)}
      {row.provider !== 'Google Flow' && <>
        <label>Manual balance <input type="number" min={0} step={1} value={data.balance ?? ''} onChange={(event) =>
          edit({ balance: optional(event.target.value) })} /></label>
        <label>Balance unit <input value={data.unit} maxLength={30} placeholder="Credits, requests, bytes…" onChange={(event) => edit({ unit: event.target.value })} /></label>
      </>}
      {showBudget && (['daily', 'monthly'] as const).map((key) => <label key={key}>Local {key} request budget
        <input type="number" min={0} step={1} value={data[key] ?? ''} placeholder="No additional local limit" onChange={(event) =>
          edit({ [key]: optional(event.target.value) })} /></label>)}
      {row.provider !== 'Google AI Plus' && <label><input type="checkbox" checked={data.enabled} onChange={(event) => edit({ enabled: event.target.checked })} />
        Allow new requests for this provider under existing free-only and approval rules</label>}
      <button>Save provider record</button>
    </fieldset>
  </form>;
}

function BudgetForms({ state, api, run, busy }: { state: OperationsState; api: OperationsApi; run: Run; busy: boolean }) {
  const [daily, setDaily] = useState(state.limits.geminiDaily);
  const [minute, setMinute] = useState(state.limits.geminiMinute);
  const [flowDaily, setFlowDaily] = useState(state.limits.flowDaily);
  const [flowMonthly, setFlowMonthly] = useState(state.limits.flowMonthly);
  const [changeBalance, setChangeBalance] = useState(false);
  const [balance, setBalance] = useState<number | null>(state.limits.flowBalance);
  return <details className="card panel form"><summary>Shared Gemini limits and Flow credit budget</summary>
    <form onSubmit={(event) => { event.preventDefault(); run('Gemini budget', () => api.gemini({ daily, minute })); }}>
      <fieldset disabled={busy}>
        <legend>Gemini shared text and speech limits</legend>
        <label>Requests per UTC day <input type="number" min={1} max={100} value={daily} onChange={(event) => setDaily(Number(event.target.value))} /></label>
        <label>Requests per rolling minute <input type="number" min={1} max={10} value={minute} onChange={(event) => setMinute(Number(event.target.value))} /></label>
        <button>Save Gemini limits</button>
      </fieldset>
    </form>
    <form onSubmit={(event) => { event.preventDefault(); run('Flow budget', () => api.flow({ balance: changeBalance ? balance : undefined, daily: flowDaily, monthly: flowMonthly })); }}>
      <fieldset disabled={busy}>
        <legend>Flow credits</legend>
        <label><input type="checkbox" checked={changeBalance} onChange={(event) => setChangeBalance(event.target.checked)} /> Set a balance I observed in Flow</label>
        <label>Balance observed in Flow <input disabled={!changeBalance} type="number" min={0} value={balance ?? ''} onChange={(event) => setBalance(optional(event.target.value))} /></label>
        <label>Daily credit limit <input type="number" min={0} value={flowDaily} onChange={(event) => setFlowDaily(Number(event.target.value))} /></label>
        <label>Monthly credit limit <input type="number" min={0} value={flowMonthly} onChange={(event) => setFlowMonthly(Number(event.target.value))} /></label>
        <button>Save Flow balance and budget</button>
      </fieldset>
    </form>
  </details>;
}
