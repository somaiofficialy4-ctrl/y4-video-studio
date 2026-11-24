import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { stockProviders, type MediaProviderStatus, type StockProvider } from '../../media-contracts.ts';
import { CredentialStore, type KeyBackend } from '../credentials.ts';

function validKey(value: string): boolean { return /^[\x21-\x7e]{1,256}$/.test(value); }

function launchKey(variable: string): string | undefined {
  const key = process.env[variable]?.trim();
  delete process.env[variable];
  return key && validKey(key) ? key : undefined;
}

// Consume legacy launch environment before creating any renderer or child tool.
const launchKeys = {
  Pexels: launchKey('Y4_PEXELS_API_KEY'),
  Pixabay: launchKey('Y4_PIXABAY_API_KEY'),
};

export class MediaProviderCredentials {
  private readonly stores: Record<StockProvider, CredentialStore>;
  private readonly launchId = randomUUID();
  constructor(path: string, backend: KeyBackend,
    private readonly environment: Partial<Record<StockProvider, string>> = { ...launchKeys }) {
    const store = (provider: StockProvider) => new CredentialStore(join(path, provider.toLowerCase() + '.credential'),
      backend, provider, (raw) => {
        const key = raw.trim();
        if (!validKey(key)) throw new Error(`Enter a valid ${provider} API key without spaces or control characters.`);
        return key;
      });
    this.stores = { Pixabay: store('Pixabay'), Pexels: store('Pexels') };
  }
  statuses() { return stockProviders.map((provider) => this.status(provider)); }
  status(provider: StockProvider): MediaProviderStatus {
    const store = this.stores[provider];
    return { provider, keySource: store.exists() ? 'saved' : this.environment[provider] ? 'environment' : null,
      secureStorage: store.secure() };
  }
  testVersion(provider: StockProvider): string {
    return this.stores[provider].revision() ?? this.launchId;
  }
  enabled(provider: StockProvider): boolean {
    const { keySource, secureStorage } = this.status(provider);
    return keySource === 'environment' || (keySource === 'saved' && secureStorage);
  }
  read(provider: StockProvider): string {
    const store = this.stores[provider];
    if (store.exists()) return store.read();
    const key = this.environment[provider];
    if (key) return key;
    throw new Error(`Save a ${provider} API key in Settings.`);
  }
  save(provider: StockProvider, value: string): MediaProviderStatus {
    this.stores[provider].replace(value);
    delete this.environment[provider];
    return this.status(provider);
  }
  remove(provider: StockProvider): MediaProviderStatus {
    this.stores[provider].remove();
    delete this.environment[provider];
    return this.status(provider);
  }
}
