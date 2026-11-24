export class HttpRateLimit extends Error {
  constructor(readonly retryAfter?: string, readonly resetAt?: number) {
    super('The public server is rate-limiting requests (HTTP 429).');
  }
}

export function retryTime(header: string | undefined, now: number, fallback: number): number {
  const value = header?.trim();
  if (value && /^\d+$/.test(value)) {
    return Math.max(now + 1000, Math.min(8.64e15, now + Number(value) * 1000));
  }
  const date = value && /^[A-Za-z]{3,9}(?:,| [A-Za-z]{3} )/.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? Math.max(now + 1000, date) : now + fallback;
}
