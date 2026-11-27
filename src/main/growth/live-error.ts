export class AnalyticsReadError extends Error {
  constructor(message: string, readonly kind: 'authorization' | 'throttled' | 'unavailable', readonly retryAt?: number) { super(message); }
}
