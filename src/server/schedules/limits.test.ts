import { describe, expect, it } from 'vitest';
import { sampleRateLimitInfo, sampleTime } from '@shared/samples';
import type { ProfileLimitFacts } from '../sessions/manager';
import { knownLimit, LIMIT_DEFER_MARGIN_MS, limitDecision, usesApiKey } from './limits';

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
    });
  });

  it('skips when the reset (plus the margin) reaches the next due time, defers without one', () => {
    expect(limitDecision(facts(), sampleTime(1800), NOW)).toEqual({
      kind: 'skip',
      limitUntil: sampleTime(1800),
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
