import { describe, expect, it } from 'vitest';
import { sampleId, sampleSummary, sampleTime } from '@shared/samples';
import { keySourceKey, keySourcesOf, planLabel, renamedAccounts } from './account-limits';

describe('keySourcesOf (WP-163)', () => {
  it('takes the newest session per computer and profile that reported an apiKeySource', () => {
    const summaries = (entries: Parameters<typeof sampleSummary>[0][]) =>
      Object.fromEntries(entries.map((entry, index) => [sampleId('en', index + 1), sampleSummary(entry)]));
    const sources = keySourcesOf({
      local: {
        summaries: summaries([
          { profileId: 'standard', apiKeySource: 'none', lastActivityAt: sampleTime(-60) },
          { profileId: 'standard', apiKeySource: 'ANTHROPIC_API_KEY', lastActivityAt: sampleTime(-10) },
          // Newer, but without a source (not started yet): does not count.
          { profileId: 'standard', apiKeySource: null, lastActivityAt: sampleTime(0) },
        ]),
      },
      'computer-b': { summaries: summaries([{ profileId: 'standard', apiKeySource: 'none' }]) },
    });
    expect(sources).toEqual({
      [keySourceKey('local', 'standard')]: 'ANTHROPIC_API_KEY',
      [keySourceKey('computer-b', 'standard')]: 'none',
    });
  });
});

describe('renamedAccounts', () => {
  it('sets, trims and removes a name', () => {
    expect(renamedAccounts({ a: 'A' }, 'b', '  B ', 10)).toEqual({ a: 'A', b: 'B' });
    expect(renamedAccounts({ a: 'A', b: 'B' }, 'a', '   ', 10)).toEqual({ b: 'B' });
  });

  it('drops the oldest names beyond the cap', () => {
    expect(renamedAccounts({ a: 'A', b: 'B' }, 'c', 'C', 2)).toEqual({ b: 'B', c: 'C' });
    // A renamed sign-in counts as the newest.
    expect(renamedAccounts({ a: 'A', b: 'B' }, 'a', 'A2', 2)).toEqual({ b: 'B', a: 'A2' });
  });
});

describe('planLabel', () => {
  it('capitalizes the plan of `claude auth status`', () => {
    expect(planLabel('max')).toBe('Max');
    expect(planLabel('enterprise')).toBe('Enterprise');
    expect(planLabel('')).toBe('');
  });
});
