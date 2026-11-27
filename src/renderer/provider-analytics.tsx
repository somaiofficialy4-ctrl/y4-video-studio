import type { AnalyticsIssue } from '../unified-analytics.ts';
import { useEffect, useState } from 'react';
import type { GrowthAction, GrowthApi, SocialPlatform } from '../growth-contracts.ts';

type Connection = { secure: boolean; channels: { id: string; label: string }[]; retryAt: number };
type Report = { channel: { label: string; subscribers: number | null }; columns: string[]; rows: (string | number | null)[][]; observed: string; issues?: AnalyticsIssue[] };

type OwnerReport = { channel: { label: string; followers: number | null }; observed: string; issues?: AnalyticsIssue[];
  observations: { scope: string; metric: string; value: number | null; periodEnd?: string }[] };

export default function ProviderAnalytics({ api, from, to, platform, onUpdate }: { api: GrowthApi; from: string; to: string; platform: SocialPlatform; onUpdate?: () => void }) {
  const youtube = platform === 'YouTube';
  const [state, setState] = useState<Connection>();
  const [channel, setChannel] = useState('');
  const [report, setReport] = useState<Report | OwnerReport>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api.run(youtube ? 'youtubeState' : 'ownerState', { platform }).then((value) => {
      if (live) {
        const connection = value as Connection;
        setState(connection);
        setChannel(connection.channels[0]?.id ?? '');
      }
    })
      .catch((failure: unknown) => { if (live) setError(String(failure)); });
    return () => { live = false; };
  }, [api, platform, youtube]);

  async function run(action: GrowthAction, message: string) {
    if (!window.confirm(message)) return;
    setBusy(true);
    setError('');
    if (action !== 'youtubeSync' && action !== 'ownerSync') setReport(undefined);
    try {
      const result = await api.run(action, { id: channel, from, to, platform, confirmed: true });
      if (action === 'youtubeSync' || action === 'ownerSync') setReport(result as Report | OwnerReport);
      else {
        const connection = result as Connection;
        setState(connection);
        setChannel(connection.channels.some(({ id }) => id === channel) ? channel : connection.channels[0]?.id ?? '');
      }
    } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); onUpdate?.(); }
  }

  return <section className="card panel form">
    <h2>{platform} owner analytics</h2>
    <p>{youtube ? 'Enable YouTube Data API and YouTube Analytics API for an authorized Google Desktop OAuth client.' :
      platform === 'TikTok' ? 'Use an access token from your approved TikTok Login Kit and Display API app. The app needs user.info.basic, user.info.stats and video.list for full coverage.' :
      platform === 'Facebook' ? 'Use an authorized Page access token from your Meta app with Page analysis access, read_insights and pages_read_engagement.' :
        'Use an authorized Meta Page access token for a linked Business or Creator account, with Instagram insights and Page read permissions.'}</p>
    {state && !state.secure && <p>Unlock Secret Service or KWallet to connect a channel.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="actions">
      <button disabled={busy || !state?.secure} onClick={() => void run(youtube ? 'youtubeConnect' : 'ownerConnect',
        youtube ? 'Open the system browser for read-only YouTube authorization?' : 'Verify this provider-issued access token with ' + platform + '?')}>
        {youtube ? 'Connect YouTube channel' : 'Connect with approved access token'}</button>
      <label>Authorized channel <select disabled={busy} value={channel} onChange={(event) => { setChannel(event.target.value); setReport(undefined); }}>
        <option value="">Choose channel</option>{state?.channels.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <button disabled={busy || !channel} onClick={() => void run(youtube ? 'youtubeSync' : 'ownerSync', 'Fetch owner analytics from ' + platform + '?')}>Fetch owner analytics</button>
      <button disabled={busy || !channel} onClick={() => void run(youtube ? 'youtubeDisconnect' : 'ownerDisconnect', 'Remove this account’s local grant? You can revoke remote access in your provider account.')}>Disconnect locally</button>
    </div>
    {report && 'rows' in report && <>
      <p>{report.channel.label} · Subscribers {report.channel.subscribers?.toLocaleString() ?? 'unavailable'} · Observed {report.observed}</p>
      <p>Provider-reported YouTube series. Rows may lag or be suppressed. YouTube report days use Pacific Time. This data stays in the current view.</p>
      {report.issues?.map((issue) => <p role="status" key={issue.stage}>{issue.message}</p>)}
      {report.rows.length ? <div style={{ overflow: 'auto', maxHeight: 340 }}><table><thead><tr>
        {report.columns.map((name) => <th key={name}>{name}</th>)}</tr></thead><tbody>
        {report.rows.map(([day, ...values]) => <tr key={day}><th scope="row">{day}</th>{values.map((value, index) => <td key={report.columns[index + 1]}>{value ?? 'Unavailable'}</td>)}</tr>)}
      </tbody></table></div> : <p>YouTube returned no observed rows for this report.</p>}
    </>}
    {report && 'observations' in report && <>
      <p>{report.channel.label} · Followers {report.channel.followers?.toLocaleString() ?? 'unavailable'} · Observed {report.observed}</p>
      <p>{platform === 'TikTok' ? 'Recent public videos and cumulative counts from Display API.' : 'Recent provider periods supported by this account and endpoint.'} {platform === 'TikTok' ? 'Provider data stays in this view.' : 'Connected Meta observations appear in the unified cache when storage is enabled.'}</p>
      {report.issues?.map((issue) => <p role="status" key={issue.stage}>{issue.message}</p>)}
      {report.observations.length ? <div style={{ maxHeight: 320, overflow: 'auto' }}>
        <table><thead><tr><th>Scope</th><th>Metric</th><th>Period end</th><th>Value</th></tr></thead><tbody>
          {report.observations.map((row, index) => <tr key={index}><td>{row.scope}</td><td>{row.metric}</td><td>{row.periodEnd ?? 'Snapshot'}</td><td>{row.value ?? 'Unavailable'}</td></tr>)}
        </tbody></table>
      </div> : <p>The provider returned no supported observations.</p>}
    </>}

  </section>;
}
