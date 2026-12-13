/**
 * WP-160 (§4.7, ADR-316) – the automatic "continue" of a scheduled run through the real engine
 * (FakeBackend `fake:ratelimit`: rejected, resets 60 s after SAMPLE_TIME): planned by itself, sent when
 * due, counted in `Entry.scheduledRun`; an own prompt of the user ends it for the run; a normal session
 * never gets one. The timer waits in pieces of at most `CONTINUE_CHUNK_MS`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_PROFILE_ID, type EntryId } from '@shared/common';
import { SAMPLE_IDS, sampleTime } from '@shared/samples';
import { CONTINUE_CHUNK_MS, CONTINUE_PROMPT } from './continuePlan';
import { createEngineHarness, HARNESS_CWD, type EngineHarness } from './testing/harness';

vi.setConfig({ testTimeout: 30_000 });

const harnesses: EngineHarness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

async function setup(): Promise<EngineHarness> {
  const h = await createEngineHarness();
  harnesses.push(h);
  return h;
}

function sentTexts(h: EngineHarness, entryId: EntryId): string[] {
  return h
    .sessions(entryId)
    .flatMap((s) => s.sent)
    .map((p) => p.content.map((c) => (c.type === 'text' ? c.text : `<${c.type}>`)).join('|'));
}

/** A run of a plan with `prompt`, started like the planner does. */
async function scheduledRun(h: EngineHarness, prompt: string): Promise<EntryId> {
  const { entryId, error } = await h.manager.startScheduledRun(
    {
      cwd: HARNESS_CWD,
      profileId: STANDARD_PROFILE_ID,
      title: 'Check dependencies',
      model: null,
      permissionMode: null,
      prompt,
      worktree: null,
      scheduledRun: {
        scheduleId: SAMPLE_IDS.schedule,
        runId: SAMPLE_IDS.scheduleRun,
        dueAt: sampleTime(),
        autoContinues: 0,
        autoContinueEnded: false,
        attended: false,
        workStartedAt: null,
        deadlineAt: null,
        stopped: null,
      },
    },
    h.manager.scriptArrival(),
  );
  expect(error).toBeNull();
  return entryId;
}

async function limited(h: EngineHarness, entryId: EntryId): Promise<void> {
  await h.waitFor(() => h.facts(entryId).runState === 'idle' && h.facts(entryId).rateLimitedUntil !== null);
  await h.settle();
}

describe('automatic continue of a scheduled run (WP-160 §4.7)', () => {
  it('planned at the reset by itself, sent when due and counted; a normal session gets none', async () => {
    const h = await setup();
    const normal = await h.create('fake:ratelimit');
    const entryId = await scheduledRun(h, 'fake:ratelimit');
    await limited(h, normal);
    await limited(h, entryId);
    expect(h.stores.registry.get(normal)?.continueAt).toBeNull();
    expect(h.stores.registry.get(entryId)?.continueAt).toBe(sampleTime(60));
    expect(h.summary(entryId).status.wakeupAt).toBe(sampleTime(60));
    const pending = h.timers.pending().map((t) => t.ms);
    expect(pending.every((ms) => ms <= CONTINUE_CHUNK_MS)).toBe(true);
    h.timers.advance(60_000);
    await h.waitFor(() => sentTexts(h, entryId).includes(CONTINUE_PROMPT));
    await h.settle();
    expect(h.session(entryId).sent.at(-1)).toMatchObject({ priority: 'next' });
    expect(h.stores.registry.get(entryId)?.scheduledRun).toMatchObject({
      autoContinues: 1,
      autoContinueEnded: false,
      attended: false,
      workStartedAt: sampleTime(),
      deadlineAt: null,
      stopped: null,
    });
    expect(h.stores.registry.get(entryId)?.continueAt).toBeNull();
    expect(sentTexts(h, normal)).not.toContain(CONTINUE_PROMPT);
  });

  it('an own prompt of the user ends it for the run: the plan goes, the next limit plans none', async () => {
    const h = await setup();
    const entryId = await scheduledRun(h, 'fake:ratelimit');
    await limited(h, entryId);
    expect(h.stores.registry.get(entryId)?.continueAt).toBe(sampleTime(60));
    // A new limit (10 s later) would move the plan – after the own prompt it plans none.
    h.timers.advance(10_000);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'fake:ratelimit' } });
    expect(h.stores.registry.get(entryId)?.continueAt).toBeNull();
    expect(h.stores.registry.get(entryId)?.scheduledRun).toMatchObject({
      autoContinueEnded: true,
      // WP-161: an own prompt – never stopped for the plan's maximum run time.
      attended: true,
      workStartedAt: sampleTime(),
      deadlineAt: null,
      stopped: null,
      autoContinues: 0,
    });
    await h.waitFor(
      () => h.facts(entryId).rateLimitedUntil === sampleTime(70) && h.facts(entryId).runState === 'idle',
    );
    await h.settle();
    expect(h.stores.registry.get(entryId)?.continueAt).toBeNull();
    h.timers.advance(3_600_000);
    await h.settle();
    expect(sentTexts(h, entryId)).not.toContain(CONTINUE_PROMPT);
  });
});
