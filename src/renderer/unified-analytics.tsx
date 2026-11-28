import { usePublishingQueue, youtubeVideoId } from './publishing-queue.tsx';
import { useEffect, useState } from 'react';
import type { GrowthAction, GrowthApi, SocialPlatform } from '../growth-contracts.ts';
import { analyticsRetentionDays, audiencePeriods, intervals, metricInRange, netAudience, type GrowthPeriod,
  type LivePlatform, type UnifiedAccount, type UnifiedView } from '../unified-analytics.ts';
import { amount, AudienceChart, ComparisonChart, isoDay, PlatformIcon, Sparkline } from './analytics-charts.tsx';

const platforms = ['YouTube', 'TikTok', 'Facebook', 'Instagram'] as const;
const tabs = ['Overview', ...platforms] as const;
type Tab = typeof tabs[number];
type Period = { from: string; to: string; period: GrowthPeriod };
const labels: Record<string, string> = {
  estimatedMinutesWatched: 'Watch time (minutes)', subscribersGained: 'Subscribers gained (gross)', subscribersLost: 'Subscribers lost (gross)',
  page_total_actions: 'Page call-to-action clicks', page_media_view: 'Media views',
  page_total_media_view_unique: 'Unique media viewers', total_interactions: 'Total interactions',
};
const metricLabel = (name: string) => labels[name] ?? name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');
const stamp = (value: number) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const stateLabel = {
  connected: 'Connected', refreshing: 'Refreshing', throttled: 'Rate-limited', unavailable: 'Refresh unavailable',
  reauthorize: 'Reconnect required',
};
const periodLabels: Record<GrowthPeriod, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
const signed = (value: number) => (value > 0 ? '+' : '') + amount(value);
const percentage = (value: number | null) => value === null ? 'N/A' : (value > 0 ? '+' : '') + value.toFixed(1) + '%';

function observations(account: UnifiedAccount | undefined, { from, to }: Period) {
  return (account?.audience ?? []).filter((row) => {
    const day = isoDay(row.observed);
    return day >= from && day <= to;
  });
}

function changeFor(account: UnifiedAccount | undefined, dates: Period) {
  if (!account || account.platform === 'YouTube') return undefined;
  const firstLast = observations(account, dates);
  const first = firstLast[0];
  const last = firstLast.at(-1);
  if (!first || !last || first.observed === last.observed) return undefined;
  const change = netAudience(first.value, last.value);
  return change && { ...change, from: isoDay(first.observed), to: isoDay(last.observed) };
}

function PlatformKpi({ platform, entries, account, dates, locked, refresh, disabled, select }: {
  platform: SocialPlatform; entries: UnifiedAccount[]; account?: UnifiedAccount; dates: Period; locked: boolean;
  refresh: () => void; disabled: boolean; select: (id: string) => void;
}) {
  const snapshot = account?.snapshot;
  const latestSample = account?.audience.at(-1);
  const audience = latestSample ? latestSample.value : snapshot?.audience;
  const measuredAt = latestSample?.observed ?? snapshot?.audienceObserved ?? snapshot?.observed;
  const lastKnown = latestSample?.value === null ? account?.audience.findLast((point) => point.value !== null) : undefined;
  const cache = account?.deferred;
  const cached = !!cache || account?.status === 'reauthorize' || account?.status === 'unavailable' || account?.status === 'throttled' ||
    (measuredAt !== undefined && Date.now() - measuredAt >= 5 * 60_000);
  const measurement = measuredAt === undefined ? 'No refresh yet' :
    (audience == null ? 'Checked' : cached ? 'Cached' : 'Observed') + ' · ' + stamp(measuredAt);
  const change = changeFor(account, dates);
  const expired = account?.status === 'reauthorize' && (/\b190\/463\b/.test(account.problem ?? '') ||
    (account.expires !== undefined && account.expires <= Date.now()));
  const status = platform === 'TikTok' ? 'Pending Approval' : expired ? 'Expired authorization' :
    account ? stateLabel[account.status] : locked ? 'Keyring locked' : 'Disconnected';
  const tone = account?.status === 'connected' ? 'ok' : platform === 'TikTok' || account || locked ? 'warn' : 'neutral';
  return <article className="ga-panel ga-kpi" data-ga-kpi={platform}>
    <div className="ga-kpi-heading">
      <PlatformIcon platform={platform} />
      <strong>{platform}</strong>
      <span className={'ga-status ga-' + tone}>{status}</span>
    </div>
    {entries.length > 1 ? <label className="ga-account-picker"><span className="ga-sr-only">{platform} account</span>
      <select value={account?.id ?? ''} onChange={(event) => select(event.target.value)}>
        {entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
      </select>
    </label> : <p className="ga-account-label" title={account?.label}>{account?.label ?? 'No production account'}</p>}
    <div className="ga-kpi-value">
      <span className="ga-muted">{platform === 'YouTube' ? 'Subscribers' : 'Followers'}</span>
      <strong className={audience == null ? 'ga-missing' : undefined}>{amount(audience)}</strong>
    </div>
    <div className="ga-kpi-trend">
      <div><span className="ga-muted">Net change · {periodLabels[dates.period]}</span>
        <p className={change ? change.net > 0 ? 'ga-positive' : change.net < 0 ? 'ga-negative' : '' : 'ga-muted'}>
          {change ? signed(change.net) + ' · ' + percentage(change.percent) : platform === 'YouTube' && account ? 'Unavailable' : 'Insufficient History'}
        </p>
      </div>
      <Sparkline points={observations(account, dates).slice(-96)} platform={platform} />
    </div>
    <div className="ga-kpi-foot">
      <span title={lastKnown ? 'Last known ' + amount(lastKnown.value) + ' · ' + stamp(lastKnown.observed) : measuredAt ? new Date(measuredAt).toISOString() : undefined}>
        {measurement}
      </span>
      <button type="button" aria-label={'Refresh ' + platform} disabled={disabled || !account} onClick={refresh}>Refresh</button>
    </div>
    {cache && <p className="ga-refresh-note" role="status">Refresh deferred · {cache.reason === 'cache' ? 'cached data' : account?.status === 'throttled' ? 'provider cooldown' : 'retry cooldown'}.
      {' '}Retry after {stamp(cache.until)}.</p>}
    {lastKnown && <p className="ga-refresh-note">Last known {amount(lastKnown.value)} · {stamp(lastKnown.observed)}</p>}
  </article>;
}

function ContentPerformance({ accounts, dates, projects, openProject }: {
  accounts: UnifiedAccount[]; dates: Period; projects: ReadonlyMap<string, string>; openProject: (id: string) => void;
}) {
  const rows = accounts.flatMap((account) => {
    const snapshot = account.snapshot;
    if (!snapshot) return [];
    const platform = account.platform;
    const key = platform === 'YouTube' ? 'views' : platform === 'Facebook' ? 'reactions' : 'likes';
    const matches = snapshot.postBasis === 'period views'
      ? (snapshot.from <= dates.to && snapshot.to >= dates.from ? snapshot.posts : [])
      : snapshot.posts.filter((row) => row.day && row.day >= dates.from && row.day <= dates.to);
    return matches.filter((row) => row[key] != null)
      .sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0)).slice(0, accounts.length > 1 ? 3 : 10)
      .map((row) => ({ platform, row, key, project: platform === 'YouTube' ? projects.get(account.id + ':' + row.id) : undefined, note: snapshot.postBasis === 'period views' ? snapshot.from + ' – ' + snapshot.to : row.day,
        rankedAt: snapshot.rankingObserved === undefined ? undefined : stamp(snapshot.rankingObserved) }));
  });
  return <section className="ga-panel ga-section">
    <div className="ga-section-heading"><div><h2>Content performance</h2><p>Provider rankings use views, reactions, or likes.</p></div></div>
    {!rows.length ? <div className="ga-empty">No ranked content available.<span>Publishable posts and videos appear after an eligible provider report returns data.</span></div> :
      <div className="ga-table-region"><table className="ga-content-table">
        <thead><tr><th scope="col">Content</th><th scope="col">Views</th><th scope="col">Likes / reactions</th><th scope="col">Comments</th><th scope="col">Shares</th></tr></thead>
        <tbody>{rows.map(({ platform, row, note, rankedAt, project }) => <tr key={platform + row.id}>
          <th scope="row"><span className="ga-post-name">
            {platform === 'YouTube' && row.thumbnail && /^[\w-]{11}$/.test(row.id) ? <img
              className="ga-thumbnail" loading="lazy" src={'y4-media://analytics/' + row.id} alt=""
              onError={(event) => { event.currentTarget.hidden = true; }} /> : <PlatformIcon platform={platform} />}<span>
            <strong title={row.label}>{row.label ?? row.id}</strong><small title={rankedAt ? 'Ranking refreshed ' + rankedAt : undefined}>{platform} · {note}</small>
            {project && <button className="secondary" onClick={() => openProject(project)}>Open Y4 project</button>}
          </span></span></th>
          <td>{amount(row.views)}</td><td>{amount(row.likes ?? row.reactions)}</td><td>{amount(row.comments)}</td><td>{amount(row.shares)}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

function Notifications({ accounts, locked }: { accounts: UnifiedAccount[]; locked: LivePlatform[] }) {
  const notices = accounts.flatMap((account) => {
    const items: { tone: string; message: string }[] = [];
    if (account.status !== 'connected' && account.status !== 'refreshing') {
      items.push({ tone: 'warn', message: account.problem ?? stateLabel[account.status] });
    }
    if (account.expires && account.expires > Date.now() && account.expires - Date.now() < 7 * 86_400_000) {
      items.push({ tone: 'warn', message: 'Authorization expires ' + stamp(account.expires) });
    }
    for (const issue of account.snapshot?.issues ?? []) items.push({ tone: 'warn', message: issue.message });
    const previous = account.audience.at(-2);
    const current = account.audience.at(-1);
    if (account.platform !== 'YouTube' && previous && current) {
      const change = netAudience(previous.value, current.value);
      if (change?.net) items.push({ tone: change.net > 0 ? 'positive' : 'negative',
        message: signed(change.net) + ' net followers since ' + stamp(previous.observed) });
    }
    return items.map((item) => ({ ...item, label: account.platform + ' · ' + account.label }));
  });
  for (const platform of locked) notices.push({ label: platform, tone: 'warn', message: 'Secure credential storage is unavailable.' });
  const latest = Math.max(0, ...accounts.map((account) => account.snapshot?.observed ?? 0));
  return <section className="ga-panel ga-section">
    <div className="ga-section-heading"><div><h2>Notifications</h2><p>{latest ? 'Last successful refresh ' + stamp(latest) : 'No successful refresh yet'}</p></div></div>
    {notices.length ? <ul className="ga-notices">{notices.slice(0, 12).map(({ label, tone, message }) =>
      <li key={label + message}><i className={'ga-' + tone} /><div><strong>{label}</strong><p>{message}</p></div></li>)}</ul> :
      <div className="ga-empty">No growth or connection alerts.</div>}
  </section>;
}

function PlatformDetail({ account, dates, exporting }: {
  account: UnifiedAccount; dates: Period; exporting: (format: 'pdf' | 'csv') => void;
}) {
  const [metric, setMetric] = useState('');
  const snapshot = account.snapshot;
  const points = observations(account, dates);
  const growth = audiencePeriods(points, dates.period);
  const rows = (snapshot?.rows ?? []).filter((row) => metricInRange(row, dates.from, dates.to));
  const metrics = [...new Set(rows.map((row) => row.metric))].sort();
  const selected = metrics.includes(metric) ? metric : metrics[0];
  const metricRows = rows.filter((row) => row.metric === selected);
  const interactions = rows.filter((row) => row.metric === 'total_interactions' && row.basis === 'interval' && row.value !== null).at(-1);
  const reach = interactions && rows.find((row) => row.metric === 'reach' && row.basis === 'interval' &&
    row.from === interactions.from && row.day === interactions.day && row.value !== null);
  const engagement = reach?.value && interactions?.value != null ? 100 * interactions.value / reach.value : null;
  return <section className="ga-panel ga-section">
    <div className="ga-section-heading"><div><h2>{account.platform} analytics</h2><p>{account.label} · {stateLabel[account.status]}</p></div>
      <div className="ga-actions">
        <button disabled={!rows.length && !points.length} onClick={() => exporting('csv')}>Export CSV</button>
        <button disabled={!rows.length && !points.length} onClick={() => exporting('pdf')}>Export PDF</button>
      </div>
    </div>
    <p className="ga-muted">{account.expires ? 'Grant expires ' + stamp(account.expires) : 'No grant expiration date reported.'}</p>
    <div className="ga-metrics">{metrics.map((name) => {
      const measurement = rows.filter((row) => row.metric === name).at(-1);
      return <button type="button" className="ga-metric" aria-pressed={name === selected} key={name} onClick={() => setMetric(name)}>
        <span>{metricLabel(name)}</span><strong>{amount(measurement?.value)}</strong><small>{measurement?.from ? measurement.from + ' – ' : ''}{measurement?.day}</small>
      </button>;
    })}</div>
    {!metrics.length && <div className="ga-empty">No provider metrics in the selected date range.</div>}
    {account.platform === 'Instagram' && <p className="ga-muted">Interactions per account reached · {engagement === null || !interactions ?
      'Unavailable' : `${engagement.toFixed(2)}% · ${interactions.from} through ${interactions.day}`}</p>}
    <div className="ga-detail-grid">
      <details><summary>Audience history</summary>
        {growth.length ? <ul className="ga-observations">{growth.map(({ key, first, last, previous, observedDays }) => {
          const baseline = previous ?? (first.observed < last.observed ? first : undefined);
          const change = account.platform !== 'YouTube' && baseline ? netAudience(baseline.value, last.value) : undefined;
          return <li key={key}><span>{key} · {observedDays} observed day(s)</span><strong>{amount(last.value)}</strong>
            {change ? <small>Net {signed(change.net)} · {percentage(change.percent)} since {isoDay(baseline!.observed)}</small> : null}</li>;
        })}</ul> : <p className="ga-empty">Insufficient History</p>}
        <p className="ga-muted">{account.platform === 'YouTube' ? 'YouTube reports subscriber totals and gross gains/losses. Derived rates are unavailable.' :
          'Net change compares measured totals. Gross new followers are unavailable.'}</p>
      </details>
      <details><summary>{selected ? metricLabel(selected) + ' observations' : 'Provider observations'}</summary>
        {metricRows.length ? <ul className="ga-observations">{metricRows.map((row) => <li key={[row.day, row.basis, row.from].join(':')}>
          <span>{row.from ? row.from + ' through ' : ''}{row.day}</span><strong>{amount(row.value)}</strong>
        </li>)}</ul> : <p className="ga-empty">No observations in this range.</p>}
      </details>
    </div>
  </section>;
}

type Props = {
  api: GrowthApi; from: string; to: string; setFrom: (value: string) => void; setTo: (value: string) => void;
  onManage: (platform: SocialPlatform) => void; connectionRevision: number; openProject: (id: string) => void;
};

export default function UnifiedAnalyticsPanel({ api, from, to, setFrom, setTo, onManage, connectionRevision, openProject }: Props) {
  const [state, setState] = useState<UnifiedView>();
  const { state: publishing } = usePublishingQueue();
  const projects = new Map(publishing?.jobs.flatMap((job) => {
    const video = youtubeVideoId(job.result);
    return video ? [[job.channel + ':' + video, job.project] as const] : [];
  }));
  const [tab, setTab] = useState<Tab>('Overview');
  const [period, setPeriod] = useState<GrowthPeriod>('daily');
  const [selection, setSelection] = useState<Partial<Record<SocialPlatform, string>>>({});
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

  useEffect(() => {
    if (!connectionRevision) return;
    let active = true;
    void api.run('unifiedView', {}).then((data) => { if (active) setState(data as UnifiedView); })
      .catch((failure: unknown) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [api, connectionRevision]);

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
  const dates = { from, to, period };
  const latest = Math.max(0, ...(state?.accounts ?? []).map((row) => row.snapshot?.observed ?? 0));
  const accounts = state?.accounts ?? [];
  const selectedAccounts = platforms.map((platform) => {
    const entries = accounts.filter((row) => row.platform === platform);
    return { platform, entries, selected: entries.find((row) => row.id === selection[platform]) ?? entries[0] };
  });
  const visibleAccounts = selectedAccounts.filter(({ platform }) => tab === 'Overview' || platform === tab).flatMap(({ selected }) => selected ? [selected] : []);
  const disabled = busy || state?.busy || !state?.enabled;
  const setPreset = (days: number) => { const now = Date.now(); setFrom(isoDay(now - (days - 1) * 86_400_000)); setTo(isoDay(now)); };

  return <section className="ga-dashboard" aria-label="Unified social analytics">
    <header className="ga-header">
      <div><h1>Growth &amp; Analytics</h1><p>{accounts.filter(({ status }) => status !== 'reauthorize').length} authorized of {accounts.length} configured <span>·</span>{' '}
        {latest ? 'Last updated ' + stamp(latest) : 'No provider refresh yet'}</p></div>
      <button className="ga-primary" disabled={disabled || !accounts.length} onClick={() => refresh()}>Refresh all</button>
    </header>
    {error && <p className="ga-error" role="alert">{error}</p>}
    <div className="ga-toolbar">
      <div className="ga-range">
        <label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>Through<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <button type="button" onClick={() => setPreset(90)}>90 days</button>
      </div>
      <div className="ga-interval" aria-label="Chart period">{(Object.keys(periodLabels) as GrowthPeriod[]).map((choice) =>
        <button type="button" key={choice} aria-pressed={period === choice} onClick={() => setPeriod(choice)}>{periodLabels[choice]}</button>)}</div>
      {state?.enabled ? <div className="ga-auto">
        <label className="ga-toggle"><input type="checkbox" checked={state.automatic} disabled={busy} onChange={(event) =>
          configure({ ...state, automatic: event.target.checked })} /> Auto refresh</label>
        <label className="ga-refresh-interval"><span className="ga-sr-only">Refresh interval</span><select value={state.minutes} disabled={busy} onChange={(event) =>
          configure({ ...state, minutes: Number(event.target.value) })}>
          {intervals.map((minutes) => <option value={minutes} key={minutes}>{minutes} min</option>)}
        </select></label>
      </div> : state && <button disabled={busy} onClick={() => {
        if (window.confirm('Allow Y4 to refresh authorized YouTube, Facebook and Instagram accounts on dashboard open and every 30 minutes while running, and retain observations on this device for up to 28 days?')) {
          configure({ enabled: true, automatic: true, minutes: 30 });
        }
      }}>Enable automatic refresh</button>}
    </div>
    {state?.busy && <p className="ga-muted" role="status">Refreshing available accounts…</p>}
    {from > to && <p className="ga-error" role="alert">Choose a start date before the end date.</p>}
    <div className="ga-tabs" aria-label="Analytics views">
      {tabs.map((item) => <button key={item} type="button" aria-pressed={item === tab} onClick={() => setTab(item)}>{item}</button>)}
    </div>
    <div className="ga-kpis">
      {selectedAccounts.map(({ platform, entries, selected }) => <PlatformKpi key={platform} platform={platform}
        entries={entries} account={selected} dates={dates} disabled={disabled || platform === 'TikTok'}
        locked={platform !== 'TikTok' && !!state?.locked.includes(platform)}
        refresh={() => { if (platform !== 'TikTok') refresh(platform); }}
        select={(id) => setSelection((value) => ({ ...value, [platform]: id }))} />)}
    </div>
    {tab === 'Overview' ? <>
      <div className="ga-split">
        <section className="ga-panel ga-section">
          <div className="ga-section-heading"><div><h2>Audience growth</h2><p>{from} to {to} · {periodLabels[period]} observed totals</p></div></div>
          <AudienceChart period={period} series={selectedAccounts.map(({ platform, selected }) => ({
            platform, label: selected?.label ?? platform, points: observations(selected, dates),
          }))} />
          <p className="ga-muted">Local audience history covers up to {analyticsRetentionDays} days. Monthly and yearly views show partial coverage when observations are limited.</p>
        </section>
        <section className="ga-panel ga-section">
          <div className="ga-section-heading"><div><h2>Platform comparison</h2><p>Selected accounts</p></div></div>
          <ComparisonChart entries={selectedAccounts.map(({ platform, selected }) => ({
            platform, total: (observations(selected, dates).at(-1))?.value, net: changeFor(selected, dates)?.net,
          }))} />
        </section>
      </div>
      <div className="ga-split ga-content-split"><ContentPerformance accounts={visibleAccounts} dates={dates} projects={projects} openProject={openProject} />
        <Notifications accounts={visibleAccounts} locked={state?.locked ?? []} /></div>
      <section className="ga-panel ga-section">
        <div className="ga-section-heading"><div><h2>Platform analytics</h2><p>Explore account metrics, history, and reports.</p></div></div>
        <div className="ga-actions">{platforms.map((platform) => <button type="button" key={platform} onClick={() => setTab(platform)}>
          {platform}
        </button>)}</div>
      </section>
    </> : tab === 'TikTok' ? <section className="ga-panel ga-section"><h2>TikTok production</h2>
      <div className="ga-empty">Production approval pending.<span>Sandbox access is available through connection management.</span></div>
      <button onClick={() => onManage('TikTok')}>Open TikTok connection controls</button>
    </section> : <>
      {visibleAccounts.map((account) => <PlatformDetail key={account.id} account={account} dates={dates}
        exporting={(format) => void run('unifiedExport', { platform: account.platform, id: account.id, from, to, format })} />)}
      {visibleAccounts.length ? <div className="ga-split ga-content-split"><ContentPerformance accounts={visibleAccounts} dates={dates} projects={projects} openProject={openProject} />
        <Notifications accounts={visibleAccounts} locked={[]} /></div> :
        <section className="ga-panel ga-section"><h2>{tab} analytics</h2><div className="ga-empty">Connect an eligible {tab} account to see analytics.</div></section>}
      <div className="ga-actions"><button onClick={() => onManage(tab)}>Manage {tab} connection</button></div>
    </>}
    <details className="ga-panel ga-settings">
      <summary>Refresh and cache settings</summary>
      <p>Automatic refresh checks on open and while Studio runs. Manual refresh respects a five-minute freshness floor and provider cooldowns.</p>
      <p>Cached observations expire after {analyticsRetentionDays} days and are removed on account disconnection.</p>
      {state?.enabled && <button disabled={busy} onClick={() => {
        if (window.confirm('Turn off unified refresh and delete downloaded analytics from this device?')) configure({ ...state, enabled: false });
      }}>Clear cache and disable</button>}
    </details>
  </section>;
}
