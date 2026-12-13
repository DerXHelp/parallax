import { describe, expect, it } from 'vitest';
import { sampleRateLimitInfo, sampleTime } from '@shared/samples';
import type { ProfileLimitFacts } from '../sessions/manager';
import {
  knownLimit,
  LIMIT_DEFER_MARGIN_MS,
  limitDecision,
  reachedLimit,
  thresholdReached,
  usesApiKey,
} from './limits';

const NOW = new Date(sampleTime());

const rejected = (utilization: number | null, resetsAt = sampleTime(1800)) =>
  sampleRateLimitInfo({
    status: 'rejected',
    resetsAt,
    utilization,
    windows: { five_hour: { utilization, resetsAt } },
  });

const facts = (p: Partial<ProfileLimitFacts> = {}): ProfileLimitFacts => ({
  limit: rejected(1),
  apiKeySource: 'none',
  env: null,
  ...p,
});

describe('knownLimit (WP-160 §4.4 step 4, ADR-316)', () => {
  it('rejected with a future reset and a full or unknown own window', () => {
    expect(knownLimit(rejected(1), NOW)).toBe(sampleTime(1800));
    expect(knownLimit(rejected(1.2), NOW)).toBe(sampleTime(1800));
    expect(knownLimit(rejected(null), NOW)).toBe(sampleTime(1800));
  });

  it('not: allowed, no reset, a past reset, a stale rejected with utilization below 1', () => {
    expect(knownLimit(null, NOW)).toBeNull();
    expect(knownLimit(sampleRateLimitInfo(), NOW)).toBeNull();
    expect(knownLimit(sampleRateLimitInfo({ status: 'rejected', resetsAt: null }), NOW)).toBeNull();
    expect(knownLimit(rejected(1, sampleTime(-1)), NOW)).toBeNull();
    expect(knownLimit(rejected(1, sampleTime()), NOW)).toBeNull();
    // `mergeUsage` took the new window's reset from the usage query; the old `rejected` stayed.
    expect(knownLimit(rejected(0.2), NOW)).toBeNull();
    expect(knownLimit(rejected(0.99), NOW)).toBeNull();
  });

  it('reads the utilization of its own window first, the top level only without one', () => {
    const own = sampleRateLimitInfo({
      status: 'rejected',
      rateLimitType: 'seven_day',
      resetsAt: sampleTime(7200),
      utilization: 0.1,
      windows: {
        five_hour: { utilization: 0.1, resetsAt: sampleTime(600) },
        seven_day: { utilization: 1, resetsAt: sampleTime(7200) },
      },
    });
    expect(knownLimit(own, NOW)).toBe(sampleTime(7200));
    const noWindow = sampleRateLimitInfo({
      status: 'rejected',
      rateLimitType: null,
      resetsAt: sampleTime(60),
      utilization: 1,
      windows: {},
    });
    expect(knownLimit(noWindow, NOW)).toBe(sampleTime(60));
    expect(knownLimit({ ...noWindow, utilization: 0.5 }, NOW)).toBeNull();
  });
});

describe('usesApiKey', () => {
  it('the last session said so, or the profile env sets ANTHROPIC_API_KEY (any case on Windows)', () => {
    expect(usesApiKey({ apiKeySource: 'none', env: null })).toBe(false);
    expect(usesApiKey({ apiKeySource: null, env: {} })).toBe(false);
    expect(usesApiKey({ apiKeySource: 'ANTHROPIC_API_KEY', env: null })).toBe(true);
    expect(usesApiKey({ apiKeySource: null, env: { ANTHROPIC_API_KEY: 'sk-example' } })).toBe(true);
    expect(usesApiKey({ apiKeySource: null, env: { ANTHROPIC_API_KEY: '' } })).toBe(false);
  });
});

describe('limitDecision', () => {
  it('defers to the reset plus the margin when that is before the next due time', () => {
    expect(limitDecision(facts(), sampleTime(86_400), NOW)).toEqual({
      kind: 'defer',
      limitUntil: sampleTime(1800),
      until: sampleTime(1800 + LIMIT_DEFER_MARGIN_MS / 1000),
      limitKind: 'limit',
      limitUtilization: null,
    });
  });

  it('skips when the reset (plus the margin) reaches the next due time, defers without one', () => {
    expect(limitDecision(facts(), sampleTime(1800), NOW)).toEqual({
      kind: 'skip',
      limitUntil: sampleTime(1800),
      limitKind: 'limit',
      limitUtilization: null,
    });
    expect(limitDecision(facts(), sampleTime(1800 + LIMIT_DEFER_MARGIN_MS / 1000), NOW)).toMatchObject({
      kind: 'skip',
    });
    expect(limitDecision(facts(), null, NOW)).toMatchObject({ kind: 'defer' });
  });

  it('never for an API key, a stale or an unknown limit', () => {
    expect(limitDecision(facts({ apiKeySource: 'ANTHROPIC_API_KEY' }), null, NOW)).toEqual({ kind: 'none' });
    expect(limitDecision(facts({ env: { ANTHROPIC_API_KEY: 'sk-example' } }), null, NOW)).toEqual({
      kind: 'none',
    });
    expect(limitDecision(facts({ limit: rejected(0.3) }), null, NOW)).toEqual({ kind: 'none' });
    expect(limitDecision(facts({ limit: null, apiKeySource: null }), null, NOW)).toEqual({ kind: 'none' });
  });
});

const allowed = (windows: Record<string, { utilization: number | null; resetsAt: string | null }>) =>
  sampleRateLimitInfo({
    status: 'allowed',
    rateLimitType: 'five_hour',
    resetsAt: null,
    utilization: 0.1,
    windows,
  });

describe('reachedLimit (WP-161 §2 B: never into extra usage)', () => {
  it('every window at 100 % with a future reset is a limit until the latest reset', () => {
    const info = allowed({
      five_hour: { utilization: 1, resetsAt: sampleTime(600) },
      seven_day: { utilization: 1.04, resetsAt: sampleTime(7200) },
    });
    expect(reachedLimit(info, NOW)).toEqual({ until: sampleTime(7200), kind: 'limit' });
  });

  it('a window `overage` makes it `overage`; windows below 100 %, without or with a past reset do not count', () => {
    const info = allowed({
      five_hour: { utilization: 1, resetsAt: sampleTime(600) },
      seven_day: { utilization: 0.99, resetsAt: sampleTime(7200) },
      overage: { utilization: 0.2, resetsAt: null },
    });
    expect(reachedLimit(info, NOW)).toEqual({ until: sampleTime(600), kind: 'overage' });
    expect(
      reachedLimit(allowed({ five_hour: { utilization: 1, resetsAt: sampleTime(-1) } }), NOW),
    ).toBeNull();
    expect(reachedLimit(allowed({ five_hour: { utilization: 1, resetsAt: null } }), NOW)).toBeNull();
    expect(
      reachedLimit(allowed({ five_hour: { utilization: null, resetsAt: sampleTime(600) } }), NOW),
    ).toBeNull();
    expect(reachedLimit(null, NOW)).toBeNull();
  });

  it('includes the known limit of the last event', () => {
    expect(reachedLimit(rejected(1), NOW)).toEqual({ until: sampleTime(1800), kind: 'limit' });
  });
});

describe('thresholdReached (WP-161 §2 B)', () => {
  it('the 5-hour window at or above the threshold with a future reset', () => {
    const info = allowed({ five_hour: { utilization: 0.86, resetsAt: sampleTime(900) } });
    expect(thresholdReached(info, 80, NOW)).toEqual({ until: sampleTime(900), utilization: 0.86 });
    expect(thresholdReached(info, 85, NOW)).not.toBeNull();
    expect(thresholdReached(info, 90, NOW)).toBeNull();
    expect(thresholdReached(info, null, NOW)).toBeNull();
  });

  it('an unknown or expired value never holds back; without a window the top level of a 5-hour event', () => {
    expect(
      thresholdReached(allowed({ five_hour: { utilization: 0.9, resetsAt: sampleTime(0) } }), 80, NOW),
    ).toBeNull();
    expect(
      thresholdReached(allowed({ five_hour: { utilization: null, resetsAt: sampleTime(900) } }), 80, NOW),
    ).toBeNull();
    expect(thresholdReached(allowed({}), 80, NOW)).toBeNull();
    const event = sampleRateLimitInfo({
      status: 'allowed_warning',
      rateLimitType: 'five_hour',
      resetsAt: sampleTime(300),
      utilization: 0.95,
      windows: {},
    });
    expect(thresholdReached(event, 90, NOW)).toEqual({ until: sampleTime(300), utilization: 0.95 });
  });
});

describe('limitDecision with extra usage and threshold (WP-161)', () => {
  it('a full window while the CLI is allowed (extra usage): deferred, kind overage', () => {
    const limit = allowed({
      five_hour: { utilization: 1, resetsAt: sampleTime(600) },
      overage: { utilization: 0.1, resetsAt: null },
    });
    expect(limitDecision(facts({ limit }), sampleTime(86_400), NOW)).toEqual({
      kind: 'defer',
      limitUntil: sampleTime(600),
      until: sampleTime(600 + LIMIT_DEFER_MARGIN_MS / 1000),
      limitKind: 'overage',
      limitUtilization: null,
    });
  });

  it('the threshold defers before the next due time, skips after it, defers always without one', () => {
    const limit = allowed({ five_hour: { utilization: 0.86, resetsAt: sampleTime(900) } });
    expect(limitDecision(facts({ limit }), sampleTime(86_400), NOW, 80)).toEqual({
      kind: 'defer',
      limitUntil: sampleTime(900),
      until: sampleTime(900 + LIMIT_DEFER_MARGIN_MS / 1000),
      limitKind: 'threshold',
      limitUtilization: 0.86,
    });
    expect(limitDecision(facts({ limit }), sampleTime(600), NOW, 80)).toMatchObject({
      kind: 'skip',
      limitKind: 'threshold',
    });
    expect(limitDecision(facts({ limit }), null, NOW, 80)).toMatchObject({ kind: 'defer' });
    expect(limitDecision(facts({ limit }), null, NOW, 90)).toEqual({ kind: 'none' });
    expect(limitDecision(facts({ limit }), null, NOW)).toEqual({ kind: 'none' });
  });
});
