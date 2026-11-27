import { useEffect, useState } from 'react';
import type { GrowthAction, GrowthApi } from '../growth-contracts.ts';
import { analyticsRetentionDays, audiencePeriods, intervals, metricInRange, netAudience, type GrowthPeriod,
  type LivePlatform, type UnifiedAccount, type UnifiedView } from '../unified-analytics.ts';

const platforms = ['YouTube', 'Facebook', 'Instagram', 'TikTok'] as const;
const labels: Record<string, string> = {
  estimatedMinutesWatched: 'Watch minutes', subscribersGained: 'Subscribers gained (gross)', subscribersLost: 'Subscribers lost (gross)',
  page_total_actions: 'Page call-to-action clicks', page_media_view: 'Media views',
  page_total_media_view_unique: 'Unique media viewers', total_interactions: 'Total interactions',
};
const number = (value?: number | null) => value == null ? 'Unavailable' : value.toLocaleString();
const iso = (stamp: number) => new Date(stamp).toISOString().slice(0, 10);
const stamp = (value: number) => new Date(value).toLocaleString();
const stateLabel = {
  connected: 'Connected', refreshing: 'Refreshing', throttled: 'Rate-limited', unavailable: 'Refresh unavailable',
  reauthorize: 'Reconnect required',
};

function AccountAnalytics({ account, from, to, period, exporting }: {
  account: UnifiedAccount; from: string; to: string; period: GrowthPeriod; exporting: (format: 'pdf' | 'csv') => void;
}) {
  const [metric, setMetric] = useState('');
  const snapshot = account.snapshot;
  const points = account.audience.filter((row) => iso(row.observed) >= from && iso(row.observed) <= to);
  const growth = audiencePeriods(points, period);
  const first = points[0];
  const latest = points.at(-1);
  const selectedChange = account.platform !== 'YouTube' && first && latest && first.observed !== latest.observed
    ? netAudience(first.value, latest.value) : undefined;
  const rows = (snapshot?.rows ?? []).filter((row) => metricInRange(row, from, to));
  const metrics = [...new Set(rows.map((row) => row.metric))].sort();
  const selected = metrics.includes(metric) ? metric : metrics[0];
  const metricRows = rows.filter((row) => row.metric === selected);
  const posts = snapshot?.postBasis === 'period views'
    ? from <= snapshot.from && to >= snapshot.to ? snapshot.posts : []
    : snapshot?.posts.filter((row) => row.day && row.day >= from && row.day <= to) ?? [];
  const rankMetric = account.platform === 'YouTube' ? 'views' : account.platform === 'Facebook' ? 'reactions' : 'likes';
  const top = posts.filter((row) => row[rankMetric] != null).sort((a, b) => (b[rankMetric] ?? 0) - (a[rankMetric] ?? 0)).slice(0, 10);
  const audienceMax = Math.max(1, ...points.map((row) => row.value ?? 0));
  const metricsMax = Math.max(1, ...metricRows.map((row) => row.value ?? 0));
  const interactions = rows.filter((row) => row.metric === 'total_interactions' && row.basis === 'interval' && row.value !== null).at(-1);
  const reach = interactions && rows.find((row) => row.metric === 'reach' && row.basis === 'interval' &&
    row.from === interactions.from && row.day === interactions.day && row.value !== null);
  const engagement = reach?.value && interactions?.value != null ? 100 * interactions.value / reach.value : null;
  return <article className="card panel">
    <h3>{account.label}</h3>
    <p>{stateLabel[account.status]} · {account.platform === 'YouTube' ? 'Subscribers' : 'Followers'} {number(snapshot?.audience)}
      {snapshot ? ' · Last updated ' + stamp(snapshot.observed) : ' · No saved observations'}</p>
    <p>{account.expires ? 'Grant expires ' + stamp(account.expires) : 'The connector did not report a grant expiration date.'}</p>
    {account.expires && account.expires - Date.now() < 7 * 86_400_000 && account.expires > Date.now() && <p role="status">Authorization expires within seven days.</p>}
    {account.retryAt && account.status !== 'reauthorize' && <p>Next eligible retry {stamp(account.retryAt)}.</p>}
    {selectedChange && first && latest && <p>Net follower change {selectedChange.net > 0 ? '+' : ''}{selectedChange.net.toLocaleString()} ·
      {' '}{selectedChange.percent === null ? 'N/A' : selectedChange.percent.toFixed(1) + '%'} · {iso(first.observed)} through {iso(latest.observed)}</p>}
    {snapshot && <>
      <details>
        <summary>Audience and performance</summary>
        {growth.length ? <ul>{growth.map(({ key, first, last, previous, observedDays }) => {
          const baseline = previous ?? (first.observed < last.observed ? first : undefined);
          const change = account.platform !== 'YouTube' && baseline ? netAudience(baseline.value, last.value) : undefined;
          return <li key={key}>{key} · {number(last.value)} · {observedDays} observed day(s)
            {last.value !== null && <> <meter max={audienceMax} value={last.value} aria-label={`Audience on ${key}`} /></>}
            {change && baseline ? <> · Net {change.net > 0 ? '+' : ''}{change.net.toLocaleString()} ·
              {' '}{change.percent === null ? 'N/A' : change.percent.toFixed(1) + '%'} since {iso(baseline.observed)}</> : null}
          </li>;
        })}</ul> : <p>No audience history in this range.</p>}
        {account.platform === 'YouTube' && <p>YouTube subscriber counts and gross gains and losses are shown as reported. Derived YouTube growth rates require provider approval.</p>}
        {account.platform !== 'YouTube' && <p>Net change compares observed totals. Gross new followers are unavailable in this connector.</p>}
        <label>Provider metric <select value={selected ?? ''} onChange={(event) => setMetric(event.target.value)}>
          {!metrics.length && <option value="">No metrics in this range</option>}
          {metrics.map((key) => <option value={key} key={key}>{labels[key] ?? key}</option>)}
        </select></label>
        {metricRows.length > 0 && <div style={{ maxHeight: 300, overflow: 'auto' }}>
          <ul>{metricRows.map((row) => <li key={[row.day, row.basis, row.from].join(':')}>
            {row.from ? row.from + ' through ' : ''}{row.day} · {number(row.value)}{' '}
            {row.value !== null && <meter max={metricsMax} value={row.value} aria-label={row.day + ' ' + selected} />}
          </li>)}</ul>
        </div>}
        {account.platform === 'Instagram' && <p>Interactions per account reached {engagement === null || !interactions ?
          'Unavailable' : `${engagement.toFixed(2)}% · ${interactions.from} through ${interactions.day}`}</p>}
        {top.length ? <>
          <h4>{account.platform === 'YouTube' ? 'Top videos by views' : `Recent posts ranked by ${rankMetric}`}</h4>
          {account.platform === 'YouTube' && <p>{snapshot.from} through {snapshot.to} · provider report window</p>}
          <ul>{top.map((row) => <li key={row.id}>{row.label ?? row.id}{row.day ? ' · ' + row.day : ''} · {rankMetric} {number(row[rankMetric])}
            {row.comments !== undefined && <> · Comments {number(row.comments)}</>}
            {row.shares !== undefined && <> · Shares {number(row.shares)}</>}
          </li>)}</ul>
        </> : <p>{snapshot.postBasis === 'period views' && snapshot.posts.length
          ? `Select a date range covering ${snapshot.from} through ${snapshot.to} to see the provider’s ranked video report.`
          : 'Post ranks are unavailable for this date range.'}</p>}
        <div className="actions">
          <button disabled={!rows.length && !points.length} onClick={() => exporting('csv')}>Export account CSV</button>
          <button disabled={!rows.length && !points.length} onClick={() => exporting('pdf')}>Export account PDF</button>
        </div>
      </details>
    </>}
  </article>;
}

export default function UnifiedAnalyticsPanel({ api, from, to, setFrom, setTo }: {
  api: GrowthApi; from: string; to: string; setFrom: (value: string) => void; setTo: (value: string) => void;
}) {
  const [state, setState] = useState<UnifiedView>();
  const [period, setPeriod] = useState<GrowthPeriod>('daily');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const read = (action: GrowthAction) => {
      void api.run(action, {}).then((data) => { if (active) setState(data as UnifiedView); })
        .catch((error: unknown) => { if (active) setError(String(error)); });
    };
    read('unifiedView');
    read('unifiedOpen');
    const timer = window.setInterval(() => { if (!document.hidden) read('unifiedView'); }, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [api]);

  async function run(action: GrowthAction, input: object) {
    setError('');
    setBusy(true);
    try {
      const data = await api.run(action, input);
      if (action !== 'unifiedExport') setState(data as UnifiedView);
      if (action === 'unifiedConfigure' && (data as UnifiedView).enabled && (data as UnifiedView).automatic) {
        setState(await api.run('unifiedOpen', {}) as UnifiedView);
      }
    } catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  }

  const configure = (settings: { enabled: boolean; automatic: boolean; minutes: number }) =>
    void run('unifiedConfigure', { ...settings, confirmed: true });
  const refresh = (platform?: LivePlatform) => void run('unifiedRefresh', { platform, confirmed: true });

  return <section className="card panel form" aria-label="Unified social analytics">
    <h2>Unified social analytics</h2>
    <p>Side-by-side provider totals reflect each connected account. Followers and subscribers can overlap across platforms.</p>
    {error && <p role="alert">{error}</p>}
    {state && <>
      {state.enabled ? <div className="actions">
        <button disabled={busy || state.busy} onClick={() => refresh()}>Refresh all</button>
        <label><input type="checkbox" checked={state.automatic} disabled={busy} onChange={(event) =>
          configure({ ...state, automatic: event.target.checked })} /> Refresh when opened and while Studio runs</label>
        <label>Refresh interval <select value={state.minutes} disabled={busy} onChange={(event) => configure({ ...state, minutes: Number(event.target.value) })}>
          {intervals.map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
        </select></label>
        <button disabled={busy} onClick={() => {
          if (window.confirm('Turn off unified refresh and delete downloaded analytics from this device?')) configure({ ...state, enabled: false });
        }}>Clear cache and disable</button>
      </div> : <button disabled={busy} onClick={() => {
        if (window.confirm('Allow Y4 to refresh authorized YouTube, Facebook and Instagram accounts on dashboard open and every 30 minutes while running, and retain observations on this device for up to 28 days?')) {
          configure({ enabled: true, automatic: true, minutes: 30 });
        }
      }}>Enable unified refresh and local history</button>}
      <p>Provider observations expire after {analyticsRetentionDays} days. Account disconnection clears its cache. Date filters apply to the charts and exports below.</p>
      <div className="actions">
        <label>Analytics from <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>Analytics through <input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <button type="button" onClick={() => {
          const today = Date.now();
          setFrom(iso(today - 89 * 86_400_000));
          setTo(iso(today));
        }}>Last 90 days</button>
      </div>
      <label>Audience period <select value={period} onChange={(event) => setPeriod(event.target.value as GrowthPeriod)}>
        <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
      </select></label>
      {(busy || state.busy) && <p role="status">Analytics operation in progress…</p>}
      <div className="ops-grid">
        {platforms.map((platform) => {
          const accounts = state.accounts.filter((row) => row.platform === platform);
          return <section className="card panel" key={platform}>
            <h3>{platform}</h3>
            {platform === 'TikTok' ? <p>Production approval pending. Sandbox access is available in the TikTok connector.</p> : <>
              <button disabled={!state.enabled || !accounts.length || busy || state.busy} onClick={() => refresh(platform)}>Refresh {platform}</button>
              {!accounts.length && <p>{state.locked.includes(platform) ? 'Secure storage is locked or unavailable.' : 'No connected account.'}</p>}
              {accounts.map((account) => <AccountAnalytics key={account.id} account={account} from={from} to={to} period={period}
                exporting={(format) => void run('unifiedExport', { platform, id: account.id, from, to, format })} />)}
            </>}
          </section>;
        })}
      </div>
      <section aria-label="Growth notifications">
        <h3>Growth notifications</h3>
        <ul>{state.accounts.flatMap((account) => {
          if (account.status === 'reauthorize') return [<li key={account.platform + account.id}>{account.label} · Reconnect this account.</li>];
          const latest = account.audience.at(-1);
          const previous = account.audience.at(-2);
          if (account.platform === 'YouTube' || !latest || !previous) return [];
          const change = netAudience(previous.value, latest.value);
          return change?.net ? [<li key={account.platform + account.id}>{account.platform} · {account.label} ·
            {' '}{change.net > 0 ? '+' : ''}{change.net.toLocaleString()} net followers since {iso(previous.observed)}</li>] : [];
        })}</ul>
      </section>
    </>}
  </section>;
}
