import { setTimeout as delay } from 'node:timers/promises';
import { HttpRateLimit, retryTime } from '../http-rate-limit.ts';

export interface Cooldown { until: number; failures: number }

export class ProviderCooldown extends Error {
  constructor(readonly until: number) {
    super(`HTTP 429. Try again after ${new Date(until).toISOString()} (UTC).`);
  }
}

export async function requestWithCooldown<T>(request: () => Promise<T>, cooldown: {
  read: () => Cooldown;
  save: (state: Cooldown) => void;
  retry?: boolean;
  waiting?: (until: number) => void;
}, now = Date.now, sleep: (ms: number) => Promise<void> = delay): Promise<T> {
  let state = cooldown.read();
  if (state.until > now()) throw new ProviderCooldown(state.until);
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await request();
      if (state.failures) cooldown.save({ until: 0, failures: 0 });
      return result;
    } catch (error) {
      if (!(error instanceof HttpRateLimit)) throw error;
      const current = now();
      const failures = Math.min(10, state.failures + 1);
      const backoff = Math.min(15 * 60_000, 5000 * 2 ** (failures - 1));
      const until = Math.max(current + backoff, retryTime(error.retryAfter, current, 0), error.resetAt ?? 0);
      state = { until, failures };
      cooldown.save(state);
      if (cooldown.retry === false || attempt > 0 || until - current > 8000) throw new ProviderCooldown(until);
      cooldown.waiting?.(until);
      await sleep(until - current);
      while (now() < until) await sleep(until - now());
    }
  }
}
