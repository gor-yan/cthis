import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { REQUEST_BUDGET_MS, isRetryable, nextRetryDelay, parseRetryAfter } from '../../src/scripts/retry.ts';

describe('isRetryable', () => {
  it('retries network errors, 502 and 503 only', () => {
    assert.equal(isRetryable(null), true);
    assert.equal(isRetryable(502), true);
    assert.equal(isRetryable(503), true);
    for (const status of [200, 400, 404, 413, 422, 429, 500, 504]) {
      assert.equal(isRetryable(status), false, String(status));
    }
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');

  it('reads seconds and HTTP dates', () => {
    assert.equal(parseRetryAfter('3', now), 3_000);
    assert.equal(parseRetryAfter('0', now), 0);
    assert.equal(parseRetryAfter('Thu, 03 Dec 2026 12:00:05 GMT', now), 5_000);
    assert.equal(parseRetryAfter('Thu, 03 Dec 2026 11:59:00 GMT', now), 0);
  });

  it('ignores a missing or invalid header', () => {
    assert.equal(parseRetryAfter(null, now), null);
    assert.equal(parseRetryAfter('', now), null);
    assert.equal(parseRetryAfter('soon', now), null);
    assert.equal(parseRetryAfter('-1', now), null);
  });
});

describe('nextRetryDelay', () => {
  const deadline = REQUEST_BUDGET_MS;

  it('backs off 1 s, 2 s, then 4 s', () => {
    assert.deepEqual([0, 1, 2, 3, 4].map((attempt) => nextRetryDelay(attempt, null, 0, deadline)), [1_000, 2_000, 4_000, 4_000, 4_000]);
  });

  it('uses Retry-After instead of the backoff, but never less than 500 ms', () => {
    assert.equal(nextRetryDelay(0, 3_000, 0, deadline), 3_000);
    assert.equal(nextRetryDelay(0, 0, 0, deadline), 500);
  });

  it('gives up when the wait would reach the deadline', () => {
    assert.equal(nextRetryDelay(3, null, 15_999, deadline), 4_000);
    assert.equal(nextRetryDelay(3, null, 16_000, deadline), null);
    assert.equal(nextRetryDelay(0, 60_000, 0, deadline), null);
  });

  it('fits seven attempts into the 20 s budget when failures persist', () => {
    const attemptsAt = [0];
    for (let attempt = 0; ; attempt++) {
      const now = attemptsAt[attemptsAt.length - 1] ?? 0;
      const delay = nextRetryDelay(attempt, null, now, deadline);
      if (delay === null) {
        break;
      }
      attemptsAt.push(now + delay);
    }
    assert.deepEqual(attemptsAt, [0, 1_000, 3_000, 7_000, 11_000, 15_000, 19_000]);
  });
});
