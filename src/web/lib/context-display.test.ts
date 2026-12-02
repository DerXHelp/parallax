import { describe, expect, it } from 'vitest';
import { sampleContextGauge } from '@shared/samples';
import { AUTOCOMPACT_SOON_RATIO, contextDisplay, contextLevel } from './context-display';

const opus = (totalTokens: number, autoCompactThreshold: number | null) =>
  sampleContextGauge({
    totalTokens,
    maxTokens: 1_000_000,
    percentage: Math.round(totalTokens / 10_000),
    autoCompactThreshold,
    isAutoCompactEnabled: autoCompactThreshold === null ? null : true,
  });

describe('context display (WP-63 §1.4, WP-126 §2, ADR-266)', () => {
  it('Opus 1M, autocompact 400k, 260k → neutral, no symbol; the bar runs to the threshold', () => {
    const display = contextDisplay(opus(260_000, 400_000));
    expect(display).toMatchObject({
      level: 'normal',
      compactSoon: false,
      autoCompactAt: 400_000,
      fill: 65,
      windowPercent: 26,
      tokensUntilCompact: 140_000,
    });
  });

  it('Opus 1M, autocompact 400k: 300k → neutral; 340k (85 %) → warning + symbol, far from the window', () => {
    expect(contextDisplay(opus(300_000, 400_000))).toMatchObject({
      level: 'normal',
      compactSoon: false,
      fill: 75,
    });
    expect(contextDisplay(opus(340_000, 400_000))).toMatchObject({
      level: 'warning',
      compactSoon: true,
      fill: 85,
      windowPercent: 34,
      tokensUntilCompact: 60_000,
    });
  });

  it('Opus 1M, default autocompact 967k: neutral, warning from half the window, danger from 90 %', () => {
    expect(contextDisplay(opus(400_000, 967_000))).toMatchObject({ level: 'normal', compactSoon: false });
    expect(contextDisplay(opus(520_000, 967_000))).toMatchObject({ level: 'warning', compactSoon: false });
    // 90 % up to the autocompact is still a warning (87 % of the window) …
    expect(contextDisplay(opus(870_000, 967_000))).toMatchObject({ level: 'warning', compactSoon: true });
    // … 90 % of the window is danger.
    expect(contextDisplay(opus(910_000, 967_000))).toMatchObject({ level: 'danger', compactSoon: true });
  });

  it('Sonnet 200k without early compact, 120k → warning (60 % of the window)', () => {
    const display = contextDisplay(
      sampleContextGauge({ totalTokens: 120_000, maxTokens: 200_000, percentage: 60 }),
    );
    expect(display).toMatchObject({ level: 'warning', compactSoon: false, autoCompactAt: null, fill: 60 });
  });

  it('Opus 1M without autocompact: 850k → warning, 900k → danger; the percent is of the window', () => {
    expect(contextDisplay(opus(850_000, null))).toMatchObject({
      level: 'warning',
      fill: 85,
      compactSoon: false,
    });
    expect(contextDisplay(opus(900_000, null))).toMatchObject({
      level: 'danger',
      fill: 90,
      compactSoon: false,
    });
  });

  it('really full and compact soon at the same time', () => {
    const display = contextDisplay(
      sampleContextGauge({
        totalTokens: 182_000,
        maxTokens: 200_000,
        autoCompactThreshold: 167_000,
        isAutoCompactEnabled: true,
      }),
    );
    expect(display).toMatchObject({ level: 'danger', compactSoon: true });
  });

  it('autocompact off or unknown, or a threshold beyond the window → scaled to the window', () => {
    const base = { totalTokens: 380_000, maxTokens: 1_000_000, autoCompactThreshold: 400_000 };
    for (const isAutoCompactEnabled of [false, null]) {
      expect(contextDisplay(sampleContextGauge({ ...base, isAutoCompactEnabled }))).toMatchObject({
        autoCompactAt: null,
        fill: 38,
        compactSoon: false,
      });
    }
    expect(
      contextDisplay(
        sampleContextGauge({ ...base, maxTokens: 300_000, totalTokens: 100_000, isAutoCompactEnabled: true }),
      ).autoCompactAt,
    ).toBeNull();
  });

  it('the symbol starts exactly at the ratio; over the threshold the fill stays at 100', () => {
    expect(contextDisplay(opus(400_000 * AUTOCOMPACT_SOON_RATIO, 400_000)).compactSoon).toBe(true);
    expect(contextDisplay(opus(400_000 * AUTOCOMPACT_SOON_RATIO - 1, 400_000)).compactSoon).toBe(false);
    expect(contextDisplay(opus(450_000, 400_000))).toMatchObject({ fill: 100, tokensUntilCompact: 0 });
  });

  it('levels: below 50 neutral, from 50 warning, from 90 danger; compact soon is at least a warning', () => {
    expect([49.9, 50, 89.9, 90].map((p) => contextLevel(p))).toEqual([
      'normal',
      'warning',
      'warning',
      'danger',
    ]);
    expect(contextLevel(10, true)).toBe('warning');
    expect(contextLevel(95, true)).toBe('danger');
  });
});
