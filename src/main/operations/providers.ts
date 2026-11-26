import type { StudioDatabase } from '../database.ts';
import type { AiService } from '../ai-service.ts';
import type { FlowService } from '../flow/service.ts';
import type { MediaProviderCredentials } from '../media/provider-credentials.ts';
import { providers, type Provider, type ProviderReport, type ProviderSettings } from '../../operations-contracts.ts';

export const defaultProvider: ProviderSettings = {
  plan: '', start: '', expiry: '', renew: '', balance: null, unit: '', daily: null, monthly: null, enabled: true,
};

function windows(time: number) {
  const date = new Date(time);
  return [Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()), Date.UTC(date.getUTCFullYear(), date.getUTCMonth())];
}

export function providerRecord(studio: StudioDatabase, provider: Provider) {
  const row = studio.db.prepare('SELECT value,updated FROM ops_providers WHERE provider=?').get(provider);
  return { settings: row ? { ...defaultProvider, ...JSON.parse(String(row.value)) as ProviderSettings } : defaultProvider,
    updated: row ? Number(row.updated) : undefined };
}

export function countedUsage(studio: StudioDatabase, provider: Provider, now: number): [number, number] {
  const [today, month] = windows(now);
  const aiKind = provider === 'Gemini API' ? "kind NOT IN ('tts-test','tts-narration')" :
    provider === 'Gemini TTS' ? "kind IN ('tts-test','tts-narration')" : '';
  const counts = aiKind ? studio.db.prepare(`SELECT count(*) FILTER (WHERE started>=?) AS daily, count(*) AS monthly
    FROM ai_usage WHERE started>=? AND status!='cached' AND ${aiKind}`).get(today, month) :
    studio.db.prepare('SELECT count(*) FILTER (WHERE at>=?) AS daily,count(*) AS monthly FROM ops_usage WHERE at>=? AND provider=?')
      .get(today, month, provider);
  return [Number(counts?.daily), Number(counts?.monthly)];
}

export function enforceProvider(studio: StudioDatabase, provider: Provider, now: number, recordAttempt = false) {
  const { settings } = providerRecord(studio, provider);
  if (!settings.enabled) throw new Error(`${provider} is disabled in Subscriptions & APIs. Existing local assets remain available.`);
  if (settings.daily !== null || settings.monthly !== null) {
    const [daily, monthly] = countedUsage(studio, provider, now);
    if ((settings.daily !== null && daily >= settings.daily) || (settings.monthly !== null && monthly >= settings.monthly)) {
      throw new Error(`${provider} reached its local request budget.`);
    }
  }
  if (recordAttempt) studio.db.prepare('INSERT INTO ops_usage VALUES (?,?)').run(provider, now);
}

export class ProviderDashboard {
  constructor(private readonly studio: StudioDatabase, private readonly ai: AiService,
    private readonly flow: FlowService, private readonly stock: MediaProviderCredentials) {}

  save(provider: Provider, value: ProviderSettings) {
    if (value.start && value.expiry && value.start > value.expiry) throw new Error('Expiry must follow the start date.');
    this.studio.db.prepare(`INSERT INTO ops_providers VALUES (?,?,?) ON CONFLICT(provider)
      DO UPDATE SET value=excluded.value,updated=excluded.updated`).run(provider, JSON.stringify(value), Date.now());
  }

  gemini(dailyLimit: number, minuteLimit: number) {
    const { confirmedFree, model } = this.ai.status();
    this.ai.configure({ confirmedFree, model, dailyLimit, minuteLimit });
  }

  flowBudget(balance: number | null | undefined, daily: number, monthly: number) { this.flow.configure({ balance, daily, monthly }); }

  limits() {
    const ai = this.ai.status();
    const flow = this.flow.credits();
    return { geminiDaily: ai.dailyLimit, geminiMinute: ai.minuteLimit, flowDaily: flow.daily, flowMonthly: flow.monthly, flowBalance: flow.balance };
  }

  state(): ProviderReport[] {
    const now = Date.now();
    const flow = this.flow.credits();
    const ai = this.ai.status();
    return providers.map((provider) => {
      const { settings, updated } = providerRecord(this.studio, provider);
      const counted = !['Google AI Plus', 'Google Flow'].includes(provider);
      const [day, month] = counted ? countedUsage(this.studio, provider, now) : [null, null];
      const daily = provider === 'Google Flow' ? flow.dayUsed : day;
      const monthly = provider === 'Google Flow' ? flow.monthUsed : month;
      let detail = '';
      if (provider === 'Google AI Plus') {
        const start = Date.parse(settings.start + 'T00:00:00Z');
        const end = Date.parse(settings.expiry + 'T23:59:59Z');
        const status = end < now ? 'recorded period expired' : start > now ? 'recorded period has not begun' :
          Number.isFinite(start) && Number.isFinite(end) ? 'within the recorded period' : 'subscription status unknown';
        detail = `${settings.plan || 'Plan unrecorded'} · ${status}. Dates and balance are user-entered.`;
      }
      else if (provider === 'Google Drive') detail = 'Refresh storage in Drive & Backups. Storage is provider-reported after refresh. Request counts track local upload and restore attempts.';
      else if (provider === 'Google Flow') detail = `Local credit ledger · ${flow.balance === null ? 'balance unknown' : `remaining estimate ${flow.balance}`}
        · budgets ${flow.daily}/day and ${flow.monthly}/month${flow.updatedAt ? ' · balance last entered ' + flow.updatedAt : ''}`;
      else if (provider === 'Gemini API' || provider === 'Gemini TTS') detail =
        `${ai.keyStored ? 'Key saved' : 'Key unavailable'} · ${ai.confirmedFree ? 'Free-only project confirmed by user' : 'Free-only confirmation required'}
          · shared caps ${ai.dailyLimit}/day and ${ai.minuteLimit}/minute. Google project quota is unknown.`;
      else if (provider === 'Pexels' || provider === 'Pixabay') {
        const status = this.stock.status(provider);
        const quota = this.studio.db.prepare('SELECT payload,created FROM research_cache WHERE key=?').get('media-quota:' + provider);
        const cached = quota ? JSON.parse(String(quota.payload)) as { exhausted?: boolean; resetAt?: number; remaining?: number; limit?: number } : undefined;
        const known = cached?.resetAt && cached.resetAt > now;
        const balance = known && cached.remaining !== undefined ?
          `Provider reported ${cached.remaining}${cached.limit === undefined ? '' : '/' + cached.limit} requests remaining at ${new Date(Number(quota?.created)).toISOString()}. The window resets at ${new Date(cached.resetAt!).toISOString()}.` :
          known && cached.exhausted ? `Provider reported quota exhaustion until ${new Date(cached.resetAt!).toISOString()}.` : 'Provider balance unknown.';
        detail = `${status.keySource ? 'Credential ' + status.keySource : 'Key unavailable'}. ${balance}`;
      } else detail = 'Local attempt counts begin with Phase 10. Existing downloads remain usable offline. Choose this voice explicitly in Voice Studio.';
      const expiry = settings.expiry ? Date.parse(settings.expiry + 'T23:59:59Z') : NaN;
      const warnings: string[] = [];
      if (expiry < now) warnings.push('The manually recorded expiry date has passed.');
      else if (expiry - now < 14 * 86_400_000) warnings.push('The manually recorded expiry is within 14 days.');
      if (settings.balance === 0) warnings.push('The manually entered balance is zero.');
      if (daily !== null && settings.daily !== null && daily >= settings.daily) warnings.push('Local daily request budget reached.');
      if (monthly !== null && settings.monthly !== null && monthly >= settings.monthly) warnings.push('Local monthly request budget reached.');
      return { provider, settings, updated, daily, monthly, usageUnit: provider === 'Google Flow' ? 'locally reserved/used credits' : 'local requests', detail, warnings };
    });
  }
}
