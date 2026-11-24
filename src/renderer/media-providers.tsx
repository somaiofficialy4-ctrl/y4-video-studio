import { useEffect, useState } from 'react';
import type { MediaProviderStatus } from '../media-contracts.ts';

const api = window.studioMedia;
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'The media provider operation failed.';

export function MediaProvidersSettings() {
  const [providers, setProviders] = useState<MediaProviderStatus[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void api.providers().then((next) => { if (live) setProviders(next); })
      .catch((failure: unknown) => { if (live) setError(errorText(failure)); });
    return () => { live = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  function update(next: MediaProviderStatus) {
    setProviders((current) => current?.map((status) => status.provider === next.provider ? next : status) ?? null);
  }

  return <section className="card panel form ai-panel" aria-label="Media Providers settings">
    <h2>Media Providers</h2>
    <p className="muted">Use free Pixabay or Pexels API keys for footage fallback. Key entry opens a masked desktop dialog. Connection tests use the same provider quota and cooldown as footage search.</p>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="success">{notice}</p>}
    {!providers && !error && <p className="muted">Loading media providers…</p>}
    {providers?.some(({ secureStorage }) => !secureStorage) &&
      <p className="error">Secure storage is unavailable. Unlock or configure Secret Service or KWallet, then restart the studio to save a key.</p>}
    {providers?.map(({ provider, keySource, secureStorage }) => <section className="research-row" key={provider} aria-label={provider}>
      <h3>{provider}</h3>
      <p className="key-status">{keySource === 'saved' ? 'API key saved ••••••••' :
        keySource === 'environment' ? 'API key supplied at launch' : 'No API key saved'}</p>
      <div className="actions">
        <button className="secondary" disabled={busy || !secureStorage}
          onClick={() => void run(async () => update(await api.saveProviderKey(provider, Boolean(keySource))))}>
          {keySource ? `Replace ${provider} Key` : `Save ${provider} Key`}
        </button>
        <button className="secondary" disabled={busy || !keySource} onClick={() => void run(async () => {
          update(await api.removeProviderKey(provider));
          setNotice(`${provider} key removed from the studio.`);
        })}>Remove {provider} Key</button>
        <button className="secondary" disabled={busy || !keySource || (keySource === 'saved' && !secureStorage)}
          onClick={() => void run(async () => {
            const result = await api.testProvider(provider);
            setNotice(result.cached
              ? `${provider} last accepted this key at ${new Date(result.checkedAt).toLocaleString()}.`
              : `${provider} accepted the API key and returned a video search response.`);
          })}>Test {provider} Connection</button>
      </div>
    </section>)}
  </section>;
}
