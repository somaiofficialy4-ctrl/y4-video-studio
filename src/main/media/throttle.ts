import { setTimeout as delay } from 'node:timers/promises';
import { HttpRateLimit, retryTime } from '../http-rate-limit.ts';

export async function requestWithCooldown<T>(request: () => Promise<T>, cooldown: {
  read: () => number;
  save: (until: number) => void;
  waiting?: (until: number) => void;
}, now = Date.now, sleep: (ms: number) => Promise<void> = delay): Promise<T> {
  const blocked = (until: number) => new Error(
    `The provider is rate-limiting requests (HTTP 429). Try again after ${new Date(until).toISOString()} (UTC).`);
  const existing = cooldown.read();
  if (existing > now()) throw blocked(existing);
  for (let attempt = 0; ; attempt++) {
    try { return await request(); }
    catch (error) {
      if (!(error instanceof HttpRateLimit)) throw error;
      const current = now();
      const until = retryTime(error.retryAfter, current, attempt === 0 ? 5000 : 60_000);
      cooldown.save(until);
      if (attempt > 0 || until - current > 8000) throw blocked(until);
      cooldown.waiting?.(until);
      await sleep(until - current);
    }
  }
}
