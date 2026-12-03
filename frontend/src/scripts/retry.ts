// Retry policy for signups. The API host sleeps when idle and answers 503 while it wakes, often
// without CORS headers, which a browser reports as a network error. The API is idempotent per
// email, so those failures are retried within one overall budget that is not reset per attempt.

export const REQUEST_BUDGET_MS = 20_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
const MIN_RETRY_DELAY_MS = 500;
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([502, 503]);

/** `status` is null for a network error. */
export function isRetryable(status: number | null): boolean {
  return status === null || RETRYABLE_STATUSES.has(status);
}

/** Milliseconds to wait from a Retry-After header (seconds or HTTP date), or null if absent/invalid. */
export function parseRetryAfter(header: string | null, now: number): number | null {
  const value = header?.trim() ?? '';
  if (/^\d+$/.test(value)) {
    return Number(value) * 1_000;
  }
  // Date.parse also accepts bare numbers such as "-1", which are not HTTP dates.
  const date = /[a-z]/i.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * Delay before retrying after failed attempt number `attempt` (0-based), or null when waiting
 * would reach the deadline, so the caller gives up at once instead of waiting pointlessly.
 */
export function nextRetryDelay(attempt: number, retryAfter: number | null, now: number, deadline: number): number | null {
  const fallback = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? MIN_RETRY_DELAY_MS;
  const delay = Math.max(retryAfter ?? fallback, MIN_RETRY_DELAY_MS);
  return now + delay >= deadline ? null : delay;
}
