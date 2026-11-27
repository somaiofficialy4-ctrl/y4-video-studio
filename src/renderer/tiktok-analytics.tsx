import { useEffect, useState } from 'react';
import type { GrowthAction, GrowthApi } from '../growth-contracts.ts';
import { tiktokRegisteredRedirect, type TikTokReport, type TikTokState } from '../tiktok-contracts.ts';

const display = (value: number | null) => value?.toLocaleString() ?? 'Unavailable';
const environmentName = (environment: string) => environment === 'sandbox' ? 'Sandbox' : 'Production';

export default function TikTokAnalyticsPanel({ api }: { api: GrowthApi }) {
  const [state, setState] = useState<TikTokState>();
  const [account, setAccount] = useState('');
  const [report, setReport] = useState<TikTokReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    void api.run('tiktokState', {}).then((result) => {
      if (active) {
        const next = result as TikTokState;
        setState(next);
        setAccount(next.channels[0]?.id ?? '');
      }
    }).catch((error: unknown) => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [api]);

  const selected = state?.channels.find(({ id }) => account === id);

  async function run(action: Extract<GrowthAction, 'tiktokState' | 'tiktokConnect' | 'tiktokSync' | 'tiktokDisconnect'>, message?: string, revoke = false) {
    if (busy || (message && !window.confirm(message))) return;
    setBusy(true);
    setError('');
    setStatus(action === 'tiktokConnect' ? 'Complete TikTok authorization in your system browser.' : '');
    if (action !== 'tiktokState') setReport(undefined);
    try {
      const result = await api.run(action, { id: account, revoke, confirmed: true });
      if (action === 'tiktokSync') setReport(result as TikTokReport);
      else {
        const next = result as TikTokState;
        setState(next);
        setAccount(next.channels.find(({ id }) => id === account)?.id ?? next.channels[0]?.id ?? '');
      }
      setStatus(action === 'tiktokConnect' ? 'TikTok account connected.' : action === 'tiktokDisconnect' ?
        (revoke ? 'TikTok access revoked and local grant removed.' : 'Local TikTok grant removed.') : '');
    } catch (error) {
      setError(String(error).replace(/^Error: Error invoking remote method '[^']+': Error: /, ''));
      setStatus('');
    } finally { setBusy(false); }
  }

  return <section className="card panel form">
    <h2>TikTok Login Kit &amp; Display API</h2>
    <p>Authorize your TikTok account in the system browser. Use Sandbox credentials and a registered target user for App Review testing.</p>
    {state && !state.secure && <p>Unlock Secret Service or KWallet to store a TikTok grant.</p>}
    {state?.secure && <p>Token broker {state.broker ? environmentName(state.broker) + ' is ready' : 'is unavailable'}.</p>}
    <details><summary>Sandbox setup</summary><p>Enable Desktop Login Kit and Display API with the three read-only scopes. Register <code>{tiktokRegisteredRedirect}</code> and add your account under Sandbox target users. Start the Sandbox broker, then check its status here.</p></details>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <div className="actions">
      <button disabled={busy} onClick={() => void run('tiktokState')}>Check broker</button>
      <button disabled={busy || !state?.secure || !state.broker} onClick={() => void run('tiktokConnect',
        'Open TikTok in your browser and authorize read-only account and video access?')}>Connect with TikTok</button>
      <label>TikTok account <select value={account} disabled={busy} onChange={(event) => {
        setAccount(event.target.value);
        setReport(undefined);
        setError('');
        setStatus('');
      }}>
        <option value="">Choose account</option>
        {state?.channels.map((item) => <option key={item.id} value={item.id}>{item.label} · {environmentName(item.environment)}</option>)}
      </select></label>
    </div>
    {selected && selected.missingScopes.length > 0 && <p>Permissions unavailable for this grant: {selected.missingScopes.join(', ')}. Reconnect to review access.</p>}
    <div className="actions">
      <button disabled={busy || !selected} onClick={() => void run('tiktokSync', 'Fetch this account’s available profile and video metrics from TikTok?')}>Fetch TikTok analytics</button>
      <button disabled={busy || !selected || state?.broker !== selected.environment} onClick={() => void run('tiktokDisconnect',
        'Revoke this app’s TikTok authorization and remove the local grant?', true)}>Revoke and disconnect</button>
      <button disabled={busy || !selected} onClick={() => void run('tiktokDisconnect',
        'Remove the local grant? To revoke the provider grant, use TikTok account settings.')}>Disconnect locally</button>
    </div>
    {report && <>
      <h3>{report.profile.label}</h3>
      <p>Provider-reported · {environmentName(report.environment)} · {new Date(report.observed).toLocaleString()}</p>
      <dl className="actions">
        <div><dt>Followers</dt><dd>{display(report.profile.followers)}</dd></div>
        <div><dt>Following</dt><dd>{display(report.profile.following)}</dd></div>
        <div><dt>Likes received</dt><dd>{display(report.profile.likes)}</dd></div>
        <div><dt>Public videos</dt><dd>{display(report.profile.videos)}</dd></div>
      </dl>
      <h3>Recent public videos</h3>
      <p>Cumulative metrics from TikTok Display API. Live results are kept in this view.</p>
      {report.videos.length ? <div style={{ overflow: 'auto', maxHeight: 340 }}><table>
        <thead><tr><th>Video</th><th>Published</th><th>Views</th><th>Likes</th><th>Comments</th><th>Shares</th></tr></thead>
        <tbody>{report.videos.map((video) => <tr key={video.id}>
          <th scope="row">{video.title || video.id}</th>
          <td>{video.published ? new Date(video.published).toLocaleDateString() : 'Unavailable'}</td>
          <td>{display(video.views)}</td><td>{display(video.likes)}</td><td>{display(video.comments)}</td><td>{display(video.shares)}</td>
        </tr>)}</tbody>
      </table></div> : <p>{report.videoStatus === 'scopeRequired' ? 'Grant video.list to see public videos.' :
        report.videoStatus === 'unavailable' ? 'TikTok did not return video observations.' : 'TikTok returned no recent public videos.'}</p>}
      {report.hasMore && <p>Showing the latest available page of up to 20 videos.</p>}
    </>}
  </section>;
}
