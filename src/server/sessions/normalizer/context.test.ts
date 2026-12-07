/**
 * Context gauge (C.1): recorded `getContextUsage({detail:'summary'})` answers → ContextBreakdown
 * (file snapshots), the in-turn estimate from `context_estimate` signals and the context window
 * from `result.modelUsage`.
 */
import { describe, expect, it } from 'vitest';
import { contextBreakdownSchema, contextGaugeSchema } from '@shared/model';
import { fixtureCallPayloadSchema } from '../../backend/fixture';
import { contextWindowsOf, modelWindowFor } from './context';
import { estimateContextGauge, modelContextWindow, normalizeContextUsage } from './index';
import { loadAllFixtures, replayLive, snapshotJson } from './testing/harness';

const fixtures = await loadAllFixtures();
const AT = new Date('2026-10-15T08:00:00.000Z');

const withUsage = [...fixtures].flatMap(([scenario, fixture]) => {
  const calls = fixture.events.flatMap((e) => {
    if (e.kind !== 'call') return [];
    const call = fixtureCallPayloadSchema.parse(e.payload);
    return call.fn === 'getContextUsage' ? [{ seq: e.seq, args: call.args, result: call.result }] : [];
  });
  return calls.length === 0 ? [] : [[scenario, calls] as const];
});

describe('recorded getContextUsage answers', () => {
  it('exist in several fixtures', () => {
    expect(withUsage.map(([s]) => s)).toEqual(['auth-probe', 'permissions', 'plan-mode', 'subagent']);
  });

  it.each(withUsage)('%s → ContextBreakdown snapshot', async (scenario, calls) => {
    const breakdowns = calls.map((c) => ({
      seq: c.seq,
      breakdown: normalizeContextUsage(c.result, { contextWindow: null }, AT, 'summary'),
    }));
    for (const { breakdown } of breakdowns) {
      expect(breakdown).not.toBeNull();
      expect(contextBreakdownSchema.parse(breakdown)).toStrictEqual(breakdown);
    }
    await expect(snapshotJson(breakdowns)).toMatchFileSnapshot(`./__snapshots__/context/${scenario}.json`);
  });
});

describe('normalizeContextUsage', () => {
  const raw = {
    categories: [
      { name: 'System prompt', tokens: 3000, color: 'x', kind: 'used' },
      { name: 'MCP tools (deferred)', tokens: 2000, color: 'x', isDeferred: true },
      { name: 'Future row', tokens: 5, color: 'x', kind: 'brand-new' },
      { name: 'Free space', tokens: 900_000, color: 'x', kind: 'free' },
    ],
    totalTokens: 26_702,
    maxTokens: 1_000_000,
    rawMaxTokens: 1_000_000,
    percentage: 3,
    model: 'claude-haiku-5-5',
    autoCompactThreshold: 967_000,
    isAutoCompactEnabled: true,
  };

  it('keeps the SDK numbers and classifies rows without id by kind (unknown → deferred/used)', () => {
    expect(normalizeContextUsage(raw, { contextWindow: null }, AT, 'full')).toEqual({
      percentage: 3,
      totalTokens: 26_702,
      maxTokens: 1_000_000,
      source: 'sdk',
      model: 'claude-haiku-5-5',
      at: AT.toISOString(),
      detail: 'full',
      categories: [
        { name: 'System prompt', tokens: 3000, kind: 'used', id: null },
        { name: 'MCP tools (deferred)', tokens: 2000, kind: 'deferred', id: null },
        { name: 'Future row', tokens: 5, kind: 'used', id: null },
        { name: 'Free space', tokens: 900_000, kind: 'free', id: null },
      ],
      autoCompactThreshold: 967_000,
      isAutoCompactEnabled: true,
    });
  });

  it.each([
    // [SDK row, expected kind, expected id] – a known id wins over kind/isDeferred (WP-52).
    [{ id: 'free_space', kind: 'used' }, 'free', 'free_space'],
    [{ id: 'autocompact_buffer' }, 'buffer', 'autocompact_buffer'],
    [{ id: 'compact_buffer', kind: 'free' }, 'buffer', 'compact_buffer'],
    [{ id: 'mcp_tools_deferred' }, 'deferred', 'mcp_tools_deferred'],
    [{ id: 'system_tools_deferred', kind: 'used' }, 'deferred', 'system_tools_deferred'],
    [{ id: 'messages', isDeferred: true }, 'used', 'messages'],
    [{ id: 'memory_files', kind: 'used' }, 'used', 'memory_files'],
    // Unknown id: passed through, classified like a row without id.
    [{ id: 'future_row', kind: 'free' }, 'free', 'future_row'],
    [{ id: 'future_deferred', isDeferred: true }, 'deferred', 'future_deferred'],
    [{ id: 'constructor' }, 'used', 'constructor'],
    // Without (usable) id → null, classification as before.
    [{ kind: 'buffer' }, 'buffer', null],
    [{ id: '', kind: 'free' }, 'free', null],
    [{ id: 42, kind: 'deferred' }, 'deferred', null],
    [{ id: 'x'.repeat(101) }, 'used', null],
  ] as const)('category %j → kind %s, id %s', (row, kind, id) => {
    const breakdown = normalizeContextUsage(
      { categories: [{ name: 'Row', tokens: 1, color: 'x', ...row }], totalTokens: 1, maxTokens: 100 },
      { contextWindow: null },
      AT,
      'summary',
    );
    expect(breakdown?.categories).toEqual([{ name: 'Row', tokens: 1, kind, id }]);
    expect(contextBreakdownSchema.parse(breakdown)).toStrictEqual(breakdown);
  });

  it('applies the profile override of the context window (C.1)', () => {
    const breakdown = normalizeContextUsage(raw, { contextWindow: 200_000 }, AT, 'summary');
    expect(breakdown).toMatchObject({ maxTokens: 200_000, percentage: 13, totalTokens: 26_702 });
  });

  it('prefers rawMaxTokens over maxTokens and tolerates missing optional fields', () => {
    const breakdown = normalizeContextUsage(
      { totalTokens: 150_000, maxTokens: 1_000_000, rawMaxTokens: 200_000 },
      { contextWindow: null },
      AT,
      'summary',
    );
    expect(breakdown).toMatchObject({
      maxTokens: 200_000,
      percentage: 75,
      categories: [],
      model: null,
      autoCompactThreshold: null,
      isAutoCompactEnabled: null,
    });
  });

  it('WP-63: keeps the autocompact threshold as a whole token count (anything else → null)', () => {
    const base = { totalTokens: 260_000, maxTokens: 1_000_000 };
    const of = (extra: Record<string, unknown>) =>
      normalizeContextUsage({ ...base, ...extra }, { contextWindow: null }, AT, 'summary');
    expect(of({ autoCompactThreshold: 400_000, isAutoCompactEnabled: true })).toMatchObject({
      autoCompactThreshold: 400_000,
      isAutoCompactEnabled: true,
    });
    expect(of({ autoCompactThreshold: 399_999.6 })?.autoCompactThreshold).toBe(400_000);
    expect(of({ autoCompactThreshold: -5 })?.autoCompactThreshold).toBeNull();
    expect(of({ autoCompactThreshold: null, isAutoCompactEnabled: false })).toMatchObject({
      autoCompactThreshold: null,
      isAutoCompactEnabled: false,
    });
    const breakdown = of({ autoCompactThreshold: 400_000, isAutoCompactEnabled: true });
    expect(contextBreakdownSchema.parse(breakdown)).toStrictEqual(breakdown);
  });

  describe('model window (autoCompactWindow lowers the CLI window, modelUsage keeps the model one)', () => {
    // CLI 2.1.333 with `autoCompactWindow: 400000` for Opus 5.5 (1M): window and threshold come lowered.
    const capped = {
      totalTokens: 312_700,
      maxTokens: 400_000,
      rawMaxTokens: 400_000,
      model: 'claude-opus-5-5',
      autoCompactThreshold: 367_000,
      isAutoCompactEnabled: true,
    };
    const of = (override: Parameters<typeof normalizeContextUsage>[1], raw: object = capped) =>
      normalizeContextUsage(raw, override, AT, 'summary');

    it('shows the model window of the result, the CLI threshold stays', () => {
      const breakdown = of({ contextWindow: null, modelWindows: { 'claude-opus-5-5': 1_000_000 } });
      expect(breakdown).toMatchObject({
        maxTokens: 1_000_000,
        percentage: 31,
        totalTokens: 312_700,
        autoCompactThreshold: 367_000,
        isAutoCompactEnabled: true,
      });
      expect(contextBreakdownSchema.parse(breakdown)).toStrictEqual(breakdown);
    });

    it('falls back to the CLI window when the model reported none', () => {
      expect(of({ contextWindow: null })?.maxTokens).toBe(400_000);
      expect(of({ contextWindow: null, modelWindows: {} })?.maxTokens).toBe(400_000);
      expect(of({ contextWindow: null, modelWindows: { 'claude-haiku-5-5': 1_000_000 } })?.maxTokens).toBe(
        400_000,
      );
      expect(
        of(
          { contextWindow: null, modelWindows: { 'claude-opus-5-5': 1_000_000 } },
          { ...capped, model: undefined },
        )?.maxTokens,
      ).toBe(400_000);
    });

    it('never goes below the CLI window (another model, an older result)', () => {
      expect(of({ contextWindow: null, modelWindows: { 'claude-opus-5-5': 200_000 } })?.maxTokens).toBe(
        400_000,
      );
    });

    it('keeps the profile override first (C.1)', () => {
      expect(of({ contextWindow: 300_000, modelWindows: { 'claude-opus-5-5': 1_000_000 } })?.maxTokens).toBe(
        300_000,
      );
    });

    it('matches the model loosely (case, [1m] suffix), the exact key first', () => {
      const raw = { ...capped, model: 'claude-opus-5-5[1m]' };
      expect(
        of({ contextWindow: null, modelWindows: { 'claude-opus-5-5': 1_000_000 } }, raw)?.maxTokens,
      ).toBe(1_000_000);
      expect(modelWindowFor({ 'Claude-Opus-5-5': 1_000_000 }, 'claude-opus-5-5')).toBe(1_000_000);
      expect(modelWindowFor({ 'claude-x': 500_000, 'claude-x[1m]': 1_000_000 }, 'claude-x')).toBe(500_000);
      expect(modelWindowFor({ 'claude-x[1m]': 1_000_000, 'CLAUDE-X': 500_000 }, 'claude-x')).toBe(1_000_000);
      expect(modelWindowFor({ 'claude-x': 0 }, 'claude-x')).toBeNull();
      expect(modelWindowFor({ constructor: 5 }, 'toString')).toBeNull();
      expect(modelWindowFor(undefined, 'claude-x')).toBeNull();
      expect(modelWindowFor({ 'claude-x': 500_000 }, null)).toBeNull();
      expect(modelWindowFor({ 'claude-x': 500_000 }, ' ')).toBeNull();
    });
  });

  it('returns null for unusable answers', () => {
    expect(normalizeContextUsage(null, { contextWindow: null }, AT, 'summary')).toBeNull();
    expect(normalizeContextUsage({ totalTokens: 'many' }, { contextWindow: null }, AT, 'summary')).toBeNull();
    expect(normalizeContextUsage({ totalTokens: 5 }, { contextWindow: null }, AT, 'summary')).toBeNull();
    expect(
      normalizeContextUsage({ totalTokens: -1, maxTokens: 10 }, { contextWindow: null }, AT, 'summary'),
    ).toBeNull();
  });
});

describe('in-turn estimate', () => {
  const estimate = {
    type: 'context_estimate',
    totalTokens: 50_000,
    model: 'claude-haiku-5-5',
    contextWindow: null,
  } as const;

  it('falls back to the window carried by the signal (R1-07)', () => {
    const withWindow = { ...estimate, contextWindow: 200_000 };
    expect(estimateContextGauge(withWindow, { override: null, lastSdkMaxTokens: null }, AT)?.maxTokens).toBe(
      200_000,
    );
    expect(
      estimateContextGauge(
        withWindow,
        { override: null, lastSdkMaxTokens: null, modelContextWindow: null },
        AT,
      )?.maxTokens,
    ).toBe(200_000);
    expect(
      estimateContextGauge(withWindow, { override: 100_000, lastSdkMaxTokens: null }, AT)?.maxTokens,
    ).toBe(100_000);
  });

  it('uses override, then the last SDK maxTokens, then modelUsage.contextWindow', () => {
    expect(
      estimateContextGauge(
        estimate,
        { override: 100_000, lastSdkMaxTokens: 1_000_000, modelContextWindow: 1_000_000 },
        AT,
      ),
    ).toMatchObject({
      maxTokens: 100_000,
      percentage: 50,
      source: 'estimate',
    });
    expect(
      estimateContextGauge(
        estimate,
        { override: null, lastSdkMaxTokens: 200_000, modelContextWindow: 1_000_000 },
        AT,
      )?.maxTokens,
    ).toBe(200_000);
    expect(
      estimateContextGauge(
        estimate,
        { override: null, lastSdkMaxTokens: null, modelContextWindow: 1_000_000 },
        AT,
      )?.percentage,
    ).toBe(5);
    expect(
      estimateContextGauge(
        estimate,
        { override: null, lastSdkMaxTokens: null, modelContextWindow: null },
        AT,
      ),
    ).toBeNull();
  });

  it('prefers the model window of the estimate model over the last SDK maxTokens', () => {
    const windows = { 'claude-haiku-5-5': 1_000_000 };
    expect(
      estimateContextGauge(estimate, { override: null, lastSdkMaxTokens: 400_000, modelWindows: windows }, AT)
        ?.maxTokens,
    ).toBe(1_000_000);
    expect(
      estimateContextGauge(
        estimate,
        { override: 300_000, lastSdkMaxTokens: 400_000, modelWindows: windows },
        AT,
      )?.maxTokens,
    ).toBe(300_000);
    // Unknown model: as before.
    expect(
      estimateContextGauge(
        { ...estimate, model: 'claude-opus-5-5' },
        { override: null, lastSdkMaxTokens: 400_000, modelWindows: windows },
        AT,
      )?.maxTokens,
    ).toBe(400_000);
  });

  it('WP-63: carries the autocompact fields of the last measurement (unknown without one)', () => {
    const sources = { override: null, lastSdkMaxTokens: 1_000_000 };
    expect(estimateContextGauge(estimate, sources, AT)).toMatchObject({
      autoCompactThreshold: null,
      isAutoCompactEnabled: null,
    });
    const gauge = estimateContextGauge(
      estimate,
      { ...sources, autoCompact: { autoCompactThreshold: 400_000, isAutoCompactEnabled: true } },
      AT,
    );
    expect(gauge).toMatchObject({
      source: 'estimate',
      totalTokens: 50_000,
      autoCompactThreshold: 400_000,
      isAutoCompactEnabled: true,
    });
    expect(contextGaugeSchema.parse(gauge)).toStrictEqual(gauge);
    expect(
      estimateContextGauge(estimate, { ...sources, autoCompact: null }, AT)?.autoCompactThreshold,
    ).toBeNull();
  });

  it('matches the SDK value after the turn in a recorded session (auth-probe)', () => {
    const fixture = fixtures.get('auth-probe');
    if (fixture === undefined) throw new Error('auth-probe missing');
    const replay = replayLive(fixture);
    const estimates = replay.steps.flatMap((s) => s.signals).filter((s) => s.type === 'context_estimate');
    const last = estimates.at(-1);
    if (last === undefined) throw new Error('no estimate');
    const resultEvent = fixture.events.find(
      (e) => e.kind === 'message' && JSON.stringify(e.payload).startsWith('{"duration_api_ms"'),
    );
    const window = modelContextWindow(resultEvent?.payload, last.model);
    expect(window).toBe(1_000_000);
    // auth-probe has one turn: its estimates come before the first result, so they carry no window.
    expect(estimates.map((s) => s.contextWindow)).toEqual(estimates.map(() => null));
    const gauge = estimateContextGauge(
      last,
      { override: null, lastSdkMaxTokens: null, modelContextWindow: window },
      AT,
    );
    expect(contextGaugeSchema.parse(gauge)).toStrictEqual(gauge);
    // The turn_result signal carries the model windows of the same result.
    const turn = replay.steps.flatMap((s) => s.signals).find((s) => s.type === 'turn_result');
    expect(turn?.contextWindows).toEqual({ [last.model ?? '']: 1_000_000 });
    // CLI 2.1.337 (SDK-0.3.335.md): getContextUsage reports a lowered window (rawMaxTokens 400 000,
    // autocompactSource 'experiment'); like the engine, the gauge takes the model window of the results.
    const sdk = normalizeContextUsage(
      fixtureCallPayloadSchema.parse(fixture.events.find((e) => e.kind === 'call')?.payload).result,
      { contextWindow: null, modelWindows: turn?.type === 'turn_result' ? turn.contextWindows : {} },
      AT,
      'summary',
    );
    expect(sdk?.maxTokens).toBe(1_000_000);
    expect(gauge?.percentage).toBe(sdk?.percentage);
    expect(Math.abs((gauge?.totalTokens ?? 0) - (sdk?.totalTokens ?? 0))).toBeLessThan(1000);
  });

  it('contextWindowsOf: every valid window by model, {} without', () => {
    const result = {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        a: { contextWindow: 200_000 },
        b: { contextWindow: 1_000_000.4 },
        c: { contextWindow: 0 },
        d: {},
        ' ': { contextWindow: 5 },
      },
    };
    expect(contextWindowsOf(result)).toEqual({ a: 200_000, b: 1_000_000 });
    expect(contextWindowsOf({ type: 'result', subtype: 'success' })).toEqual({});
    expect(contextWindowsOf({ type: 'assistant' })).toEqual({});
    expect(contextWindowsOf(null)).toEqual({});
  });

  it('modelContextWindow: exact model, else the largest window, null without result', () => {
    const result = {
      type: 'result',
      subtype: 'success',
      modelUsage: { a: { contextWindow: 200_000 }, b: { contextWindow: 1_000_000 } },
    };
    expect(modelContextWindow(result, 'a')).toBe(200_000);
    expect(modelContextWindow(result, 'unknown')).toBe(1_000_000);
    expect(modelContextWindow(result, null)).toBe(1_000_000);
    expect(modelContextWindow({ type: 'assistant' }, 'a')).toBeNull();
    expect(modelContextWindow({ type: 'result', modelUsage: {} }, 'a')).toBeNull();
  });
});
