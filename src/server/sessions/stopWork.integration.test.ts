/**
 * WP-123 (WP-76 §B.15.3) – the emergency stop through the real manager with the FakeBackend, memory stores
 * and a virtual clock: running, queued and waiting work ends, processes are killed and never closed, nothing
 * that arrived before starts or sends anything afterwards (starts and prompts in flight, held prompts of a
 * worktree setup, "continue", auto-retry, plan approvals, handoffs), sessions stay usable.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntryId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { PlanDecision, TranscriptItem } from '@shared/model';
import { commandSchema } from '@shared/protocol';
import { sampleProjectSettings, sampleTime } from '@shared/samples';
import type { StartSessionRequest } from '../backend/types';
import { createTestRepo, type TestRepo } from '../git/testRepo';
import { nextMacrotask } from '../lib/async';
import type { TerminalScriptSpec } from '../terminal/ports';
import type { EngineTerminal } from './entryState';
import { createTestConsoleLauncher } from './testing/consoleLauncher';
import {
  createEngineHarness,
  HARNESS_CLIENT_ID,
  type EngineHarness,
  type EngineHarnessOptions,
} from './testing/harness';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const harnesses: EngineHarness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

/** What was asked of the agents of a harness: `kill`, and `close` (which an emergency stop never uses). */
interface Agents {
  readonly closed: EntryId[];
  /** Replaces `kill()` of the agents (null = their own). */
  kill: ((end: () => Promise<void>) => Promise<void>) | null;
}

async function setup(options: EngineHarnessOptions = {}): Promise<{ h: EngineHarness; agents: Agents }> {
  const h = await createEngineHarness(options);
  harnesses.push(h);
  const agents: Agents = { closed: [], kill: null };
  const start = h.backend.start.bind(h.backend);
  h.backend.start = (req: StartSessionRequest) => {
    const agent = start(req);
    const close = agent.close.bind(agent);
    const kill = agent.kill.bind(agent);
    agent.close = () => {
      agents.closed.push(req.entryId);
      return close();
    };
    agent.kill = () => (agents.kill === null ? kill() : agents.kill(kill));
    return agent;
  };
  return { h, agents };
}

/** A cwd check the test holds: every start (and create) waits in it. */
function gate() {
  let waiting: (() => void)[] = [];
  let held = false;
  return {
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const go of waiting) go();
      waiting = [];
    },
    waiting: () => waiting.length,
    check: (): Promise<void> =>
      held
        ? new Promise<void>((resolve) => {
            waiting.push(resolve);
          })
        : Promise.resolve(),
  };
}

const stoppedError = (entryId: EntryId): ErrorPayload =>
  makeError('SESSION_NOT_RUNNING', { entryId, reason: 'stopped' });

async function idleEntry(h: EngineHarness, prompt = 'Reply with exactly: OK'): Promise<EntryId> {
  const entryId = await h.create(prompt);
  await h.waitFor(() => h.facts(entryId).runState === 'idle');
  await h.settle();
  return entryId;
}

/** An entry whose process waits for a permission. */
async function askingEntry(h: EngineHarness): Promise<EntryId> {
  const entryId = await h.create('fake:permission');
  await h.waitFor(() => h.facts(entryId).decisions.permission === 1);
  await h.settle();
  return entryId;
}

async function dormantEntry(h: EngineHarness): Promise<EntryId> {
  const entryId = await idleEntry(h);
  await h.cmd({ name: 'session.close', entryId });
  await h.settle();
  return entryId;
}

async function items(h: EngineHarness, entryId: EntryId): Promise<TranscriptItem[]> {
  return (await h.manager.loadView(entryId))?.items ?? [];
}

async function undelivered(h: EngineHarness, entryId: EntryId): Promise<unknown[]> {
  return (await items(h, entryId)).flatMap((item) =>
    item.kind === 'system' && item.event === 'error' && item.error.code === 'PROMPT_NOT_DELIVERED'
      ? [item.error.params.preview]
      : [],
  );
}

const killed = (h: EngineHarness, entryId: EntryId): boolean =>
  h.session(entryId).controls.some((c) => c.method === 'kill');

describe('running work', () => {
  it('kills every process at once, never closes one, and the sessions can be continued', async () => {
    const { h, agents } = await setup();
    const idle = await idleEntry(h);
    const asking = await askingEntry(h);
    const dormant = await dormantEntry(h);
    agents.closed.length = 0;
    const sessionId = h.summary(idle).sessionId;
    const done = h.manager.stopWork();
    // Synchronously with the call.
    expect([killed(h, idle), killed(h, asking), killed(h, dormant)]).toEqual([true, true, false]);
    await done;
    expect(agents.closed).toEqual([]);
    for (const entryId of [idle, asking]) {
      expect(h.session(entryId).state).toBe('exited');
      expect(h.facts(entryId)).toMatchObject({ runState: 'sleeping', errorCode: null });
      expect(h.manager.inspect(entryId)).toMatchObject({ phase: 'dormant', retryScheduled: false });
    }
    await h.cmd({ name: 'session.sendPrompt', entryId: idle, prompt: { text: 'Reply with exactly: OK' } });
    await h.waitFor(() => h.sessions(idle).length === 2 && h.facts(idle).runState === 'idle');
    expect(h.backend.starts.at(-1)?.resumeSessionId).toBe(sessionId);
  });

  it('what was queued is reported and not sent again', async () => {
    const { h } = await setup();
    const entryId = await askingEntry(h);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'And then delete it all' } });
    expect(h.manager.inspect(entryId)?.queue.length).toBe(1);
    await h.manager.stopWork();
    expect(h.manager.inspect(entryId)?.queue).toEqual([]);
    expect(await undelivered(h, entryId)).toEqual(['And then delete it all']);
    await h.settle();
    expect(h.backend.starts).toHaveLength(1);
  });

  it('an open decision is cancelled without an answer: the CLI waits until it is gone', async () => {
    const { h, agents } = await setup();
    const results: unknown[] = [];
    const start = h.backend.start.bind(h.backend);
    h.backend.start = (req) =>
      start({
        ...req,
        canUseTool: async (request, signal) => {
          const result = await req.canUseTool(request, signal);
          results.push(result);
          return result;
        },
      });
    const entryId = await askingEntry(h);
    const [decision] = await h.decisions(entryId);
    if (decision === undefined) throw new Error('no decision');
    // The tree needs a moment to die.
    const gone = Promise.withResolvers<undefined>();
    agents.kill = async (end) => {
      await gone.promise;
      await end();
    };
    const done = h.manager.stopWork();
    expect(h.facts(entryId).decisions.permission).toBe(0);
    for (let i = 0; i < 5; i += 1) await nextMacrotask();
    expect(results).toEqual([]);
    // Nobody can answer it any more.
    expect(
      (
        await h.cmdError({
          name: 'decision.respond',
          entryId,
          decisionId: decision.id,
          response: {
            kind: 'permission',
            response: { behavior: 'allow', remember: null, acceptEdits: false },
          },
        })
      ).code,
    ).toBe('DECISION_ALREADY_RESOLVED');
    gone.resolve(undefined);
    await done;
    expect(results).toEqual([]);
    const ops = h.publisher.opsOf(entryId).filter((op) => op.op === 'decision.resolved');
    expect(ops).toMatchObject([{ outcome: { type: 'cancelled', reason: 'process_exit' } }]);
  });

  it('a command during the stop waits for the end of the process, then starts a new one', async () => {
    const { h, agents } = await setup();
    const entryId = await idleEntry(h);
    const gone = Promise.withResolvers<undefined>();
    agents.kill = async (end) => {
      await gone.promise;
      await end();
    };
    const done = h.manager.stopWork();
    agents.kill = null;
    const sent = h.cmd({
      name: 'session.sendPrompt',
      entryId,
      prompt: { text: 'Reply with exactly: OK' },
    });
    for (let i = 0; i < 5; i += 1) await nextMacrotask();
    expect(h.backend.starts).toHaveLength(1);
    gone.resolve(undefined);
    await done;
    await sent;
    await h.waitFor(() => h.facts(entryId).runState === 'idle');
    expect(h.backend.starts).toHaveLength(2);
    expect(h.sessions(entryId).map((s) => s.state === 'exited')).toEqual([true, false]);
  });

  it('is done only once every process has ended', async () => {
    const { h, agents } = await setup();
    await idleEntry(h);
    const gone = Promise.withResolvers<undefined>();
    agents.kill = async (end) => {
      await gone.promise;
      await end();
    };
    let settled = false;
    const done = h.manager.stopWork().then(() => {
      settled = true;
    });
    for (let i = 0; i < 5; i += 1) await nextMacrotask();
    expect(settled).toBe(false);
    gone.resolve(undefined);
    await done;
    expect(settled).toBe(true);
  });

  it('a failure in one session spares no other one', async () => {
    const { h, agents } = await setup();
    const broken = await idleEntry(h);
    const refusing = await idleEntry(h);
    const good = await idleEntry(h);
    let calls = 0;
    agents.kill = (end) => {
      calls += 1;
      if (calls === 1) throw new Error('no kill');
      return calls === 2 ? Promise.reject(new Error('kill refused')) : end();
    };
    const done = h.manager.stopWork();
    expect(killed(h, good)).toBe(true);
    expect(h.errors.map((e) => e.context)).toEqual([`emergency stop: process (${broken})`]);
    h.errors.length = 0;
    // The others end on their own here (a process that cannot be killed).
    h.session(broken).crash(1);
    h.session(refusing).crash(1);
    await done;
    await h.settle();
    expect(h.timers.pending()).toEqual([]);
    expect(h.facts(refusing)).toMatchObject({ runState: 'sleeping', errorCode: null });
  });

  it('during a shutdown: does not wait for a soft end', async () => {
    const { h } = await setup();
    const entryId = await idleEntry(h);
    const start = h.backend.sessions.at(-1);
    if (start === undefined) throw new Error('no session');
    // A CLI that does not end after close().
    const gone = Promise.withResolvers<undefined>();
    Object.assign(start, { close: () => gone.promise });
    const shutdown = h.manager.shutdown();
    for (let i = 0; i < 5; i += 1) await nextMacrotask();
    expect(h.session(entryId).state).not.toBe('exited');
    await h.manager.stopWork();
    expect(h.session(entryId).state).toBe('exited');
    gone.resolve(undefined);
    await shutdown;
  });
});

describe('nothing that arrived before starts after it', () => {
  it.each([
    ['session.resume', (entryId: EntryId) => ({ name: 'session.resume' as const, entryId })],
    [
      'session.sendPrompt',
      (entryId: EntryId) => ({ name: 'session.sendPrompt' as const, entryId, prompt: { text: 'late' } }),
    ],
    [
      'session.regenerateTitle',
      (entryId: EntryId) => ({ name: 'session.regenerateTitle' as const, entryId }),
    ],
    [
      'session.askSideQuestion',
      (entryId: EntryId) => ({
        name: 'session.askSideQuestion' as const,
        entryId,
        question: 'late?',
        threadId: null,
      }),
    ],
    [
      'session.setOutputStyle',
      (entryId: EntryId) => ({ name: 'session.setOutputStyle' as const, entryId, style: 'default' }),
    ],
  ])('%s that waits in its start', async (_name, command) => {
    const door = gate();
    const { h } = await setup({ checkCwd: door.check });
    const entryId = await dormantEntry(h);
    door.hold();
    const error = h.cmdError(command(entryId));
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    expect(await error).toEqual(stoppedError(entryId));
    expect(h.backend.starts).toHaveLength(1);
    expect(h.manager.inspect(entryId)).toMatchObject({ phase: 'dormant', queue: [] });
    // The next one starts as usual.
    await h.cmd({ name: 'session.resume', entryId });
    expect(h.backend.starts).toHaveLength(2);
  });

  it('a prompt that waits for the lifecycle lock – it changes nothing, not even the plan or the title', async () => {
    const door = gate();
    const { h } = await setup({ checkCwd: door.check });
    const entryId = await h.create(null);
    door.hold();
    const first = h.cmdError({ name: 'session.resume', entryId });
    await h.waitFor(() => door.waiting() === 1);
    const second = h.cmdError({ name: 'session.sendPrompt', entryId, prompt: { text: 'late title' } });
    await h.manager.stopWork();
    const after = h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Reply with exactly: OK' } });
    door.release();
    expect(await first).toEqual(stoppedError(entryId));
    expect(await second).toEqual(stoppedError(entryId));
    await after;
    await h.waitFor(() => h.facts(entryId).runState === 'idle');
    expect(h.backend.starts).toHaveLength(1);
    expect(h.session(entryId).sent.map((p) => p.content)).toEqual([
      [{ type: 'text', text: 'Reply with exactly: OK' }],
    ]);
    expect(h.summary(entryId).title).not.toContain('late');
  });

  it('a session.create that has no entry yet: the session exists, its prompt is reported', async () => {
    const door = gate();
    const { h } = await setup({ checkCwd: door.check });
    door.hold();
    const creating = h.create('Delete everything');
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    const entryId = await creating;
    await h.settle();
    expect(h.backend.starts).toEqual([]);
    expect(await undelivered(h, entryId)).toEqual(['Delete everything']);
  });

  it('a scheduled "continue" – also after a restart', async () => {
    const { h } = await setup();
    const entryId = await h.create('fake:ratelimit');
    await h.waitFor(() => h.facts(entryId).runState === 'idle' && h.facts(entryId).rateLimitedUntil !== null);
    await h.settle();
    const flush = vi.spyOn(h.stores.registry, 'flush');
    await h.cmd({ name: 'session.continueAfterLimit', entryId, enabled: true });
    expect(h.stores.registry.get(entryId)?.continueAt).toBe(sampleTime(60));
    await h.manager.stopWork();
    expect(h.stores.registry.get(entryId)?.continueAt).toBeNull();
    expect(h.summary(entryId).status.wakeupAt).toBeNull();
    // Written at once: a crash must not bring the plan back.
    expect(flush).toHaveBeenCalled();
    h.timers.advance(3_600_000);
    await h.settle();
    expect(h.backend.starts).toHaveLength(1);
    const again = await h.restart();
    harnesses.push(again);
    again.timers.advance(3_600_000);
    await again.settle();
    expect(again.backend.starts).toEqual([]);
  });

  it('a "continue" that is due and waits in its start', async () => {
    const door = gate();
    const { h } = await setup({ checkCwd: door.check });
    const entryId = await h.create('fake:ratelimit');
    await h.waitFor(() => h.facts(entryId).rateLimitedUntil !== null && h.facts(entryId).runState === 'idle');
    await h.settle();
    await h.cmd({ name: 'session.continueAfterLimit', entryId, enabled: true });
    await h.cmd({ name: 'session.close', entryId });
    door.hold();
    h.timers.advance(3_600_000);
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    await h.settle();
    expect(h.backend.starts).toHaveLength(1);
  });

  it('an automatic restart, scheduled or waiting in its start', async () => {
    const door = gate();
    const { h } = await setup({ checkCwd: door.check });
    const entryId = await idleEntry(h);
    h.session(entryId).crash(3);
    await h.waitFor(() => h.manager.inspect(entryId)?.retryScheduled === true);
    await h.manager.stopWork();
    expect(h.manager.inspect(entryId)?.retryScheduled).toBe(false);
    h.timers.advance(60_000);
    await h.settle();
    expect(h.backend.starts).toHaveLength(1);

    const other = await idleEntry(h);
    h.session(other).crash(3);
    await h.waitFor(() => h.manager.inspect(other)?.retryScheduled === true);
    door.hold();
    h.timers.advance(2_000);
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    await h.settle();
    expect(h.backend.starts).toHaveLength(2);
  });

  it('a process that crashed right before the stop is not restarted', async () => {
    const { h } = await setup();
    const entryId = await idleEntry(h);
    // The exit event is on its way: the engine still counts the process as running.
    h.session(entryId).crash(3);
    expect(h.manager.inspect(entryId)?.pid).not.toBeNull();
    await h.manager.stopWork();
    await h.settle();
    expect(h.timers.pending()).toEqual([]);
    expect(h.facts(entryId)).toMatchObject({ runState: 'sleeping', errorCode: null });
  });

  it('a plan approval that resumes the session', async () => {
    const door = gate();
    const first = await setup({ checkCwd: door.check });
    const entryId = await first.h.create('fake:plan');
    await first.h.waitFor(() => first.h.facts(entryId).decisions.plan === 1);
    await first.h.settle();
    const h = await first.h.restart();
    harnesses.push(h);
    const [plan] = (await h.decisions(entryId)).filter((d): d is PlanDecision => d.kind === 'plan');
    if (plan === undefined) throw new Error('no plan');
    door.hold();
    const error = h.cmdError({
      name: 'decision.respond',
      entryId,
      decisionId: plan.id,
      response: { kind: 'plan', response: { behavior: 'approve', mode: 'default', editedPlan: null } },
    });
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    expect(await error).toEqual(stoppedError(entryId));
    expect(h.backend.starts).toEqual([]);
  });

  it('"implement with a fresh context" between the old and the new process', async () => {
    const door = gate();
    const { h } = await setup({ checkCwd: door.check });
    const entryId = await h.create('fake:plan');
    await h.waitFor(() => h.facts(entryId).decisions.plan === 1);
    await h.settle();
    const [plan] = (await h.decisions(entryId)).filter((d): d is PlanDecision => d.kind === 'plan');
    if (plan === undefined) throw new Error('no plan');
    door.hold();
    const error = h.cmdError({
      name: 'decision.respond',
      entryId,
      decisionId: plan.id,
      response: {
        kind: 'plan',
        response: { behavior: 'approve_fresh_context', mode: 'default', editedPlan: null },
      },
    });
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    expect(await error).toEqual(stoppedError(entryId));
    expect(h.backend.starts).toHaveLength(1);
  });

  it('a handoff to a console or a terminal', async () => {
    const door = gate();
    let opened = 0;
    const terminal: EngineTerminal = {
      openClaude: () => {
        opened += 1;
        return Promise.resolve({ kind: 'failed', error: makeError('NOT_IMPLEMENTED') });
      },
      claudeState: () => 'ended',
      remoteEpoch: () => 0,
    };
    const launcher = createTestConsoleLauncher({ now: () => new Date() });
    const { h } = await setup({ checkCwd: door.check, terminal, consoleLauncher: launcher });
    const entryId = await dormantEntry(h);
    for (const name of ['session.openExternal', 'session.openInTerminal'] as const) {
      door.hold();
      const error = h.cmdError({ name, entryId });
      await h.waitFor(() => door.waiting() === 1);
      await h.manager.stopWork();
      door.release();
      expect(await error).toEqual(stoppedError(entryId));
    }
    expect(launcher.opened).toEqual([]);
    expect(opened).toBe(0);
    expect(h.summary(entryId).external).toBeNull();
  });
});

// ---- worktrees ----

interface ScriptRun {
  readonly entryId: EntryId;
  readonly spec: TerminalScriptSpec;
  readonly origin: string | undefined;
  readonly since: number | undefined;
  readonly finish: (code: number | null) => void;
}

function scriptTerminal() {
  const runs: ScriptRun[] = [];
  const state = { epoch: 0, stops: 0 };
  let next = 1;
  const terminal: EngineTerminal = {
    openClaude: () => Promise.resolve({ kind: 'failed', error: makeError('NOT_IMPLEMENTED') }),
    claudeState: () => 'ended',
    remoteEpoch: () => state.epoch,
    stopWork: () => {
      state.stops += 1;
      // Like the service: a closed terminal has no exit code.
      for (const run of runs) run.finish(null);
    },
    runScript: (entryId, spec, origin, since) => {
      const exit = Promise.withResolvers<number | null>();
      runs.push({ entryId, spec, origin, since, finish: exit.resolve });
      if (since !== undefined && since !== state.epoch) {
        return Promise.resolve({ kind: 'failed', error: makeError('HOST_REVOKED') });
      }
      const terminalId = `tm_${(next++).toString(16).padStart(32, '0')}`;
      return Promise.resolve({ kind: 'started', terminalId, exit: exit.promise });
    },
  };
  return { terminal, runs, state };
}

describe('worktrees', () => {
  async function project(h: EngineHarness, repo: TestRepo, setupCommand: string): Promise<void> {
    await h.cmd({
      name: 'settings.update',
      patch: { projects: { [repo.root]: sampleProjectSettings({ setup: setupCommand, ports: false }) } },
    });
  }

  const createIn = (repo: TestRepo, branch: string) => ({
    name: 'session.create' as const,
    cwd: repo.root,
    prompt: { text: 'After setup' },
    worktree: { mode: 'new' as const, branch },
  });

  it('a running setup ends, the held prompt is reported and never sent', async () => {
    const repo = await createTestRepo();
    const { terminal, runs, state } = scriptTerminal();
    const { h } = await setup({ terminal });
    await project(h, repo, 'pnpm install');
    const { entryId } = await h.cmd(createIn(repo, 'one'));
    await h.waitFor(() => runs.length === 1);
    await h.manager.stopWork();
    expect(state.stops).toBe(1);
    await h.waitFor(() => h.summary(entryId).worktreeSetup?.state === 'failed');
    expect(await undelivered(h, entryId)).toEqual(['After setup']);
    // WP-151: not kept for a restart either.
    expect(h.stores.registry.get(entryId)?.pendingStart).toBeNull();
    // "Start anyway" starts an empty session.
    await h.cmd({ name: 'session.resume', entryId });
    await h.settle();
    expect(h.session(entryId).sent).toEqual([]);
  });

  it('a setup that was still being prepared does not run', async () => {
    const repo = await createTestRepo();
    const { terminal, runs } = scriptTerminal();
    const { h } = await setup({ terminal });
    await project(h, repo, 'pnpm install');
    const { entryId } = await h.cmd(createIn(repo, 'two'));
    expect(h.summary(entryId).worktreeSetup?.state).toBe('creating');
    await h.manager.stopWork();
    await h.waitFor(() => h.summary(entryId).worktreeSetup?.state === 'failed');
    expect(runs).toEqual([]);
    expect(h.backend.starts).toEqual([]);
    expect(await undelivered(h, entryId)).toEqual(['After setup']);
  });

  it('before the entry exists, and without a setup command: the prompt is not sent', async () => {
    const repo = await createTestRepo();
    const { h } = await setup();
    const creating = h.cmd(createIn(repo, 'three'));
    await nextMacrotask();
    expect(h.manager.listSummaries()).toEqual([]);
    await h.manager.stopWork();
    const { entryId } = await creating;
    await h.waitFor(() => h.summary(entryId).worktreeSetup === null);
    await h.settle();
    expect(h.backend.starts).toEqual([]);
    expect(await undelivered(h, entryId)).toEqual(['After setup']);
  });

  it('a held prompt on its way to the start', async () => {
    const repo = await createTestRepo();
    const { terminal, runs } = scriptTerminal();
    const door = gate();
    const { h } = await setup({ terminal, checkCwd: door.check });
    await project(h, repo, 'pnpm install');
    await h.cmd(createIn(repo, 'four'));
    await h.waitFor(() => runs.length === 1);
    door.hold();
    runs[0]?.finish(0);
    await h.waitFor(() => door.waiting() === 1);
    await h.manager.stopWork();
    door.release();
    await h.settle();
    expect(h.backend.starts).toEqual([]);
  });

  it('a setup of a paired computer does not outlive its coupling, whenever it was revoked', async () => {
    const repo = await createTestRepo();
    const { terminal, runs, state } = scriptTerminal();
    const { h } = await setup({ terminal });
    await project(h, repo, 'pnpm install');
    const run = (access: 'control' | undefined, branch: string) =>
      h.manager.handleCommand(commandSchema.parse(createIn(repo, branch)), {
        clientId: HARNESS_CLIENT_ID,
        cmdId: randomUUID(),
        ...(access === undefined ? {} : { access }),
      });
    // Unpaired while git still adds the worktree: the epoch of the command counts, not the one of the start.
    const creating = run('control', 'remote');
    await nextMacrotask();
    state.epoch = 1;
    await creating;
    await h.waitFor(() => h.manager.listSummaries()[0]?.worktreeSetup?.state === 'failed');
    expect(runs).toMatchObject([{ origin: 'remote', since: 0 }]);
    // One of this computer does not care.
    await run(undefined, 'local');
    await h.waitFor(() => runs.length === 2);
    expect(runs[1]).toMatchObject({ origin: 'local', since: undefined });
    expect(h.manager.listSummaries().at(-1)?.worktreeSetup?.state).toBe('setup');
  });

  it('a teardown: the command that waited for it does not run it any more', async () => {
    const repo = await createTestRepo();
    const { terminal, runs } = scriptTerminal();
    const { h } = await setup({ terminal });
    await project(h, repo, '');
    const { entryId } = await h.cmd({ ...createIn(repo, 'five'), prompt: undefined });
    await h.waitFor(() => h.summary(entryId).worktreeSetup === null);
    await h.cmd({
      name: 'settings.update',
      patch: {
        projects: {
          [repo.root]: sampleProjectSettings({ setup: '', teardown: 'docker compose down', ports: false }),
        },
      },
    });
    const error = h.cmdError({ name: 'worktree.remove', entryId, deleteBranch: false, force: true });
    await nextMacrotask();
    await h.manager.stopWork();
    expect(await error).toEqual(stoppedError(entryId));
    expect(runs).toEqual([]);
  });
});
