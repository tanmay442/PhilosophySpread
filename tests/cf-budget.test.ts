import assert from 'node:assert/strict';
import test from 'node:test';
import { createBudgetBlockedResponse, createBudgetGuard } from '../src/utils/cf-budget.ts';

test('manual shutoff switch immediately blocks D1 traffic with 503', () => {
  const guard = createBudgetGuard();
  const check = guard.checkD1Budget({ FREE_TIER_GUARD_SHUTOFF: 'true' });
  assert.equal(check.allowed, false);
  assert.equal(check.status, 503);
});

test('row-read cap trips circuit breaker and resets on UTC day rollover', () => {
  const guard = createBudgetGuard();
  const day1 = Date.parse('2026-06-01T12:00:00Z');
  const day2 = Date.parse('2026-06-02T00:01:00Z');
  const env = { D1_ISOLATE_ROW_READ_CAP: '100' };

  guard.recordD1RowsRead(60, day1);
  assert.equal(guard.checkD1Budget(env, day1).allowed, true);

  guard.recordD1RowsRead(40, day1);
  const blocked = guard.checkD1Budget(env, day1);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.status, 503);
  assert.equal(guard.getSnapshot().rowsRead, 100);

  // Next UTC day resets budget automatically
  assert.equal(guard.checkD1Budget(env, day2).allowed, true);
  assert.equal(guard.getSnapshot().rowsRead, 0);
});

test('quota-related D1 error auto-trips circuit breaker for cooldown window', () => {
  const guard = createBudgetGuard();
  const now = Date.parse('2026-06-01T12:00:00Z');

  assert.equal(guard.tripOnQuotaError(new Error('SQL syntax error'), now), false);
  assert.equal(guard.tripOnQuotaError(new Error('D1 quota limit exceeded'), now), true);

  const blocked = guard.checkD1Budget({}, now + 60_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.status, 503);

  // Recovers after 15-minute cooldown
  assert.equal(guard.checkD1Budget({}, now + 16 * 60_000).allowed, true);
});

test('search rate limiter enforces per-IP requests per minute and resets after window', () => {
  const guard = createBudgetGuard();
  const env = { SEARCH_RATE_LIMIT_PER_MIN: '2' };
  const t0 = Date.parse('2026-06-01T12:00:00Z');

  assert.equal(guard.checkSearchRateLimit('1.2.3.4', env, t0).allowed, true);
  assert.equal(guard.checkSearchRateLimit('1.2.3.4', env, t0 + 1000).allowed, true);
  const third = guard.checkSearchRateLimit('1.2.3.4', env, t0 + 2000);
  assert.equal(third.allowed, false);
  assert.equal(third.status, 429);

  // Different IP is unaffected
  assert.equal(guard.checkSearchRateLimit('5.6.7.8', env, t0 + 2000).allowed, true);

  // Same IP recovers after 60s window
  assert.equal(guard.checkSearchRateLimit('1.2.3.4', env, t0 + 61_000).allowed, true);
});

test('search rate limiter bounds tracked IPs cleanly under high active cardinality', () => {
  const guard = createBudgetGuard();
  const env = { SEARCH_RATE_LIMIT_PER_MIN: '5' };
  const t0 = Date.parse('2026-06-01T12:00:00Z');

  for (let i = 0; i < 2_500; i++) {
    assert.equal(guard.checkSearchRateLimit(`10.0.${Math.floor(i / 256)}.${i % 256}`, env, t0).allowed, true);
  }
});

test('createBudgetBlockedResponse returns proper no-store headers for JSON and plain text', async () => {
  const jsonRes = createBudgetBlockedResponse(
    { allowed: false, status: 429, reason: 'Slow down', retryAfterSeconds: 30 },
    true,
  );
  assert.equal(jsonRes.status, 429);
  assert.equal(jsonRes.headers.get('cache-control'), 'no-store');
  assert.equal(jsonRes.headers.get('retry-after'), '30');
  assert.equal(jsonRes.headers.get('x-free-tier-guard'), 'rate-limited');
  assert.deepEqual(await jsonRes.json(), { error: 'Slow down' });

  const textRes = createBudgetBlockedResponse(
    { allowed: false, status: 503, reason: 'Paused', retryAfterSeconds: 600 },
    false,
  );
  assert.equal(textRes.status, 503);
  assert.equal(textRes.headers.get('x-free-tier-guard'), 'circuit-open');
  assert.equal(await textRes.text(), 'Paused');
});
