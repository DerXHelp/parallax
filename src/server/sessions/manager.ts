/**
 * `SessionManager` (WP-13 §3.5): implements the port `SessionSource` (sync/ports.ts) on top of an
 * `AgentBackend` (Sdk or Fake). Lifecycle per entry (dormant at server start, resume on
 * interaction, ready after `supportedModels()`), all commands (commands.ts), prompt queue,
 * normalizer + status machine, mirror views for `loadView`, summaries/ops/host state through the
 * `SessionPublisher` (the hub), persistence through the stores, crash/auto-retry, server start
 * (recovery, orphans) and shutdown. Wiring for WP-20: docs/wp/WP-13b.md "Verdrahtung".
 *
 * Phase 2 (WP-31): idle sleep from the settings (ADR-105), git branch refresh for visible entries
 * (ADR-113), persistent model catalogs/account limits (ADR-114), slash-command cache (ADR-108),
 * notification settings (ADR-109), host-command routing (ADR-101) and the Phase-2 host state.
 * WP-34: external console (ADR-104), continue after the rate limit (ADR-112), image attachments
 * (ADR-103), clickable/silent native toasts (ADR-109), profile caches (ADR-102, `onProfileChanged`).
 * Fix round R4: no idle sleep for a process with a planned turn (ADR-121), a silent toast when a
 * window sounds itself (ADR-122), the shutdown waits (bounded) for running lifecycle operations
 * (R4-03).
 * Phase 3 (WP-51): the optional attachment store (ADR-146; absent until WP-60 wires it), the newest
 * plan text after a restart (`broker.loadLastPlan`, ADR-148).
 * WP-77 (ADR-210): the optional draft store (`stores.drafts`) – drafts load at the start, flush at the
 * shutdown and are deleted with their entry.
 * WP-81 (ADR-211): the focus history of this server run (`observeFocus`); where a native toast is
 * due and the user was last at the controlling computer, its watcher gets `notify{delivery:'system'}`
 * instead (notifier.ts `relayTarget`). `notify.clear` reaches the watcher through the hub's broadcast.
 * WP-160 (ADR-315/316): the surface of the planner (`src/server/schedules/`, late bound in compose.ts) –
 * `startScheduledRun` (the core of `session.create`, `Entry.scheduledRun`), the facts of its runs
 * (`scheduledRuns`), limits per profile, the checks of `schedule.save`, `deliverHostNotice` (notices about
 * plans: `routeHostNotice`, window, watcher, native toast, "Do not disturb", event `error`),
 * `HostState.schedules`/`timeZone` (`host.schedules`) and the hook `onStopWork` (before the new stop
 * epoch). A scheduled run that runs into the limit continues by itself (continuePlan.ts).
 *
 * WP-161: the maximum run time of a scheduled run – `attended` when a decision or questions in text open
 * (also an own prompt or command: entryState.ts, commands.ts), `workStartedAt`/`deadlineAt` at its first
 * `working`, `stopScheduledRun` for the planner (`stopEntryWork`, `scheduledRun.stopped`). "Send later"
 * (laterPrompts.ts): restored at the start, its notices (`laterPromptNotice`: kind `error` with
 * `laterPrompt`, window, watcher, native toast), its file removed with the entry and flushed with the stores.
 *
 * WP-167: this file wires the engine – `EngineCore`, `CommandEngine` and the public surface; its parts live
 * in `engine/` (context, host state, profile caches, notifications, idle sleep, git refresh, process
 * snapshots, scheduled runs, start, shutdown).
 */
import { jsonValueSchema } from '@shared/common';
import { makeError } from '@shared/errors';
import type { Entry } from '@shared/model';
import { INITIAL_STATUS_FACTS } from '@shared/status';
import type { SessionViewState } from '@shared/sync';
import { checkCwd as realCheckCwd } from '../lib/paths';
import { isProcessAlive, killProcessTree, listProcesses, queryProcesses } from '../lib/process';
import { CommandError, type ClientPresence, type CommandContext } from '../sync/ports';
import { checkScheduleTarget, handleCommand, type CommandEngine } from './commands';
import { autoContinueOnLimit } from './continuePlan';
import { createEngineContext, textQuestionDetection } from './engine/context';
import { createGitRefresh } from './engine/gitRefresh';
import { createHostStatePublisher } from './engine/hostState';
import { createIdleSleep } from './engine/idleSleep';
import { createNotifications } from './engine/notifications';
import { createProcessSnapshots } from './engine/processSnapshots';
import { createProfileCaches } from './engine/profileCaches';
import { createScheduledRuns } from './engine/scheduledRuns';
import { shutdownEngine } from './engine/shutdown';
import { createEngineStartup } from './engine/startup';
import type { SessionManager, SessionManagerDeps } from './engine/types';
import {
  EntryState,
  settingsSleepPolicy,
  type EngineCore,
  type EngineStores,
  type ProcDeps,
} from './entryState';
import { createHostToolsFactory } from './hostTools';
import { readGitBranch } from './lib/gitBranch';
import { NOTICE_HOLD_MS } from './lib/noticeHold';
import {
  capInput as normalizerCapInput,
  capText as normalizerCapText,
  createHistoryAccumulator,
  createLiveNormalizer,
  estimateContextGauge,
  normalizeContextUsage,
  normalizeHistory,
} from './normalizer';
import { isViewedByVisibleClient } from './notifier';
import { mergeUsage } from './overview';
import { retryRemoteAfterLogin } from './remoteControl';
import { reduceStatus as realReduceStatus } from './status/machine';
import { stopAllWork } from './stopWork';
import { reopenedSinceMark } from './unread';
import { createUsagePoller } from './usagePoll';
import { scriptArrival } from './worktrees';

export type { SessionManagerOptions, SleepPolicy } from './entryState';
export {
  DEFAULT_SESSION_MANAGER_OPTIONS,
  HOST_STATE_DEBOUNCE_MS,
  RECOVERY_TAIL_ITEMS,
  SHUTDOWN_INTERRUPT_MS,
  SHUTDOWN_SWEEP_GRACE_MS,
  shutdownCanEndTurn,
} from './engine/options';
export { profileCacheKey } from './engine/profileCaches';
export type {
  EngineEntryInfo,
  HostNotice,
  ScheduledRunInput,
  ScheduledRunStart,
  ScheduledRunState,
  SessionManager,
  SessionManagerDeps,
} from './engine/types';

/** Real `capInput` (WP-12 limits) for broker decision cards: JSON value + blob of the full input. */
function defaultCapInput(stores: Pick<EngineStores, 'blobs'>): EngineCore['capInput'] {
  return (input) => {
    const json = jsonValueSchema.safeParse(input);
    const value = json.success ? json.data : jsonValueSchema.parse(JSON.parse(JSON.stringify(input)));
    const capped = normalizerCapInput(value, '', { storeBlob: (d, m, n) => stores.blobs.put(d, m, n) });
    return { input: capped.input, truncated: capped.inputTruncated };
  };
}

export function createSessionManager(deps: SessionManagerDeps): SessionManager {
  const ctx = createEngineContext(deps);
  const { log, now, options, presence, reportError, run, states, stores, timers } = ctx;
  const caches = createProfileCaches(ctx);
  const hostState = createHostStatePublisher(ctx, caches);
  const notifications = createNotifications(ctx);
  const gitRefresh = createGitRefresh(ctx);
  let shutdownPromise: Promise<void> | null = null;

  // WP22-06 (R2-03 follow-up): the heartbeat snapshots the process trees; the next start ends only
  // the verified claude.exe root and exactly matching processes of its last snapshot.
  const proc: ProcDeps = {
    isProcessAlive: deps.proc?.isProcessAlive ?? isProcessAlive,
    queryProcesses: deps.proc?.queryProcesses ?? ((filter) => queryProcesses(filter)),
    listProcesses: deps.proc?.listProcesses ?? (() => listProcesses()),
    killProcessTree: deps.proc?.killProcessTree ?? killProcessTree,
  };
  const snapshots = createProcessSnapshots(ctx, proc);

  /** WP-65: plan limits of the usage query, merged into the profile's account limits (ADR-114). */
  const usagePoller = createUsagePoller({
    options,
    timers,
    states: () => states.values(),
    merge: (profileId, usage) => {
      core.setAccountLimit(profileId, mergeUsage(caches.limits().get(profileId), usage, now().toISOString()));
    },
    shuttingDown: () => run.shuttingDown,
    log,
  });

  const core: EngineCore = {
    backend: deps.backend,
    claude: deps.claude,
    consoleLauncher: deps.consoleLauncher ?? null,
    terminal: deps.terminal ?? null,
    stores,
    normalizer: {
      createLiveNormalizer: deps.normalizer?.createLiveNormalizer ?? createLiveNormalizer,
      normalizeHistory: deps.normalizer?.normalizeHistory ?? normalizeHistory,
      normalizeContextUsage: deps.normalizer?.normalizeContextUsage ?? normalizeContextUsage,
      estimateContextGauge: deps.normalizer?.estimateContextGauge ?? estimateContextGauge,
      createHistoryAccumulator: deps.normalizer?.createHistoryAccumulator ?? createHistoryAccumulator,
    },
    reduceStatus: deps.reduceStatus ?? realReduceStatus,
    ids: ctx.ids,
    checkCwd: deps.checkCwd ?? realCheckCwd,
    proc,
    capText:
      deps.capText ??
      ((text) => normalizerCapText(text, { storeBlob: (d, m, n) => stores.blobs.put(d, m, n) })),
    capInput: deps.capInput ?? defaultCapInput(stores),
    gitBranch: deps.gitBranch ?? ((cwd, env) => readGitBranch(cwd, env)),
    sleepPolicy: deps.sleepPolicy ?? settingsSleepPolicy(() => stores.settings.get()),
    now,
    timers,
    options,
    log,
    publisher: () => ctx.publisher(),
    shuttingDown: () => run.shuttingDown,
    assertRunning: () => {
      if (run.shuttingDown) throw new CommandError(makeError('SERVER_SHUTTING_DOWN'));
    },
    stopEpoch: () => run.stopEpoch,
    reportError,
    publishHostState: hostState.publish,
    scheduleHostState: hostState.schedule,
    setEngineWarning: hostState.setWarning,
    setAccountLimit: (profileId, info) => {
      caches.setLimit(profileId, info);
      hostState.schedule();
    },
    accountLimit: (profileId) => caches.limits().get(profileId) ?? null,
    hostTools: (s) => hostToolsFor(s),
    laterPromptNotice: notifications.laterPromptNotice,
    models: caches.models,
    setModels: caches.setModels,
    allowsBypass: (profileId) =>
      deps.claude.profiles.summaries().find((p) => p.id === profileId)?.allowsBypass ?? false,
    profile: (profileId) => deps.claude.profiles.get(profileId),
    clearNotifications: notifications.clear,
    considerSleep: (s) => {
      planSleep(s, presence());
    },
    factsChanged: (s, prev, next) => {
      // WP22-05: the interrupt at shutdown ends turns – no "done" notification for that.
      if (run.shuttingDown) return;
      const at = now();
      notifications.factsChanged(s, prev, next, at);
      // WP-161 (§2 D): the maximum run time of a scheduled run.
      scheduledRuns.track(s, next, at);
      planSleep(s, presence());
      // WP-160 (§4.7): a scheduled run that ran into the limit continues by itself (at most 3 times).
      autoContinueOnLimit(core, s, prev, next);
    },
    claudeMessage: notifications.claudeMessage,
    processSpawned: () => {
      snapshots.spawned();
      usagePoller.spawned();
    },
    processEnded: () => {
      if (!snapshots.anyRunning()) {
        snapshots.cancel();
        usagePoller.stop();
      }
    },
    setRemoteControlDefault: (profileId, value) => {
      // Once per profile and server run (a change is rare): at once, no debounce timer.
      if (caches.setRemoteDefault(profileId, value)) hostState.publish();
    },
    remoteControlDefault: caches.remoteDefault,
  };

  const engine: CommandEngine = {
    core,
    state: (entryId) => states.get(entryId),
    createEntry: (entry: Entry, promptTitle: string | null) => {
      const s = new EntryState(core, entry, { ...INITIAL_STATUS_FACTS }, { promptTitle });
      s.viewedByVisibleClient = isViewedByVisibleClient(ctx.publisher().presence(), entry.id);
      states.set(entry.id, s);
      s.touch(true);
      s.flush();
      // HostState.profiles[].entryCount changed.
      hostState.publish();
      return s;
    },
    removeEntry: (s) => {
      // WP-63: Parallax forgets the entry – list, memory, open views. Files on disk stay (claude
      // transcript, entries/<id>/ with transcript cache, decisions, plan versions, attachments).
      s.removed = true;
      s.cancelTimers();
      states.delete(s.id);
      notifications.forget(s.id);
      s.textQuestions.dispose();
      try {
        stores.registry.remove(s.id);
      } catch (error) {
        reportError(error, 'registry.remove');
      }
      core.setEngineWarning(`mcp:${s.id}`, null);
      notifications.clear(s.id);
      ctx.publisher().removeSummary(s.id);
      // WP-77: the draft goes with the entry (the only file that is deleted).
      stores.drafts?.remove(s.id).catch((error: unknown) => {
        log.warn({ err: error, entryId: s.id }, 'draft of a removed entry could not be deleted');
      });
      // WP-159: so do its "questions in text" (Parallax's own, like the draft).
      stores.textQuestions?.remove(s.id).catch((error: unknown) => {
        log.warn({ err: error, entryId: s.id }, 'text questions of a removed entry could not be deleted');
      });
      // WP-161: and its messages scheduled for later (discarded with the entry).
      s.laterPrompts = [];
      stores.laterPrompts?.remove(s.id).catch((error: unknown) => {
        log.warn(
          { err: error, entryId: s.id },
          'messages scheduled for later of a removed entry could not be deleted',
        );
      });
      // HostState.profiles[].entryCount changed.
      hostState.publish();
      log.info({ entryId: s.id }, 'entry removed from Parallax (files kept)');
    },
    runningCount: () => [...states.values()].filter((s) => s.runtime !== null).length,
    requestShutdown: () => {
      run.shuttingDown = true;
      gitRefresh.cancel();
      for (const s of states.values()) s.cancelTimers();
      setImmediate(() => {
        try {
          deps.onShutdownRequested?.();
        } catch (error) {
          reportError(error, 'onShutdownRequested');
        }
      });
    },
    hostCommands: deps.hostCommands ?? [],
    settingsChanged: (prev, next) => {
      try {
        deps.onSettingsChanged?.(prev, next);
      } catch (error) {
        reportError(error, 'onSettingsChanged');
      }
      hostState.publish();
      // ADR-105: idle sleep on/off and its minutes apply at once.
      for (const s of states.values()) planSleep(s, presence());
      // WP-159 (§3.8): off → every list, file and cache is cleared; on → detected anew at the next load
      // (at once for entries that are open or run – never all entries).
      const detection = textQuestionDetection(ctx, next);
      if (detection !== textQuestionDetection(ctx, prev)) {
        for (const s of states.values()) {
          s.textQuestions.setEnabled(detection, s.runtime !== null || s.mirror !== null);
        }
      }
    },
  };
  /** WP-165: one start limit for all sessions of this server. */
  const hostToolsFor = createHostToolsFactory(engine);

  const planSleep = createIdleSleep(ctx, core);
  const scheduledRuns = createScheduledRuns(ctx, engine, hostState);
  const startup = createEngineStartup(ctx, core);

  return {
    attachPublisher(next) {
      run.publisher = next;
    },

    async start() {
      ctx.publisher();
      notifications.holdUntil(now().getTime() + NOTICE_HOLD_MS);
      await startup.start();
    },

    shutdown() {
      shutdownPromise ??= (async () => {
        run.shuttingDown = true;
        hostState.cancel();
        notifications.dispose();
        gitRefresh.cancel();
        snapshots.cancel();
        usagePoller.stop();
        await shutdownEngine(ctx, core, startup.orphansDone);
      })();
      return shutdownPromise;
    },

    async stopWork() {
      // WP-160 (§4.12): the planner first – synchronously, before the new epoch (no start slips through).
      let planner: Promise<void> | void = undefined;
      try {
        planner = deps.onStopWork?.();
      } catch (error) {
        reportError(error, 'onStopWork');
      }
      run.stopEpoch += 1;
      log.warn({ stopEpoch: run.stopEpoch }, 'emergency stop: ending all Claude work');
      await stopAllWork(core, [...states.values()]);
      log.info({ stopEpoch: run.stopEpoch }, 'emergency stop: done');
      await Promise.resolve(planner).catch((error: unknown) => {
        log.error({ err: error }, 'emergency stop: the plans were not written');
      });
      // The dropped plans ("continue") must not come back after a crash – nor held messages unheld.
      if (run.storesFlushed) return;
      await Promise.all([stores.registry.flush(), stores.laterPrompts?.flush()]).catch((error: unknown) => {
        log.error({ err: error }, 'emergency stop: registry not flushed');
      });
    },

    publishHostState: hostState.publish,
    hostState: hostState.state,

    listSummaries: () => [...states.values()].map((s) => s.summary()),

    async loadView(entryId): Promise<SessionViewState | null> {
      const s = states.get(entryId);
      return s === undefined ? null : s.loadView();
    },

    async handleCommand(cmd, context: CommandContext) {
      const result = await handleCommand(engine, cmd, context);
      if (cmd.name === 'session.setPinned') {
        // WP-112: a pinned session never falls asleep – re-plan its idle sleep.
        const s = states.get(cmd.entryId);
        if (s !== undefined) planSleep(s, presence());
      }
      return result;
    },

    onPresenceChanged(all: readonly ClientPresence[]) {
      notifications.observe(all);
      for (const s of states.values()) {
        const visible = isViewedByVisibleClient(all, s.id);
        // WP-65 (§1.2): the moment a session stops being visible is its `lastSeenAt`.
        if (s.viewedByVisibleClient && !visible && !run.shuttingDown) s.markSeen(now().toISOString());
        s.viewedByVisibleClient = visible;
        // WP-112: an unread mark ends only when a window opens the session anew (unread.ts).
        if (reopenedSinceMark(s, all) && s.facts.unread) {
          s.reduce({ type: 'viewed' });
          notifications.clear(s.id);
        }
        // ADR-105: a focused viewer keeps the session awake; leaving it starts the idle time.
        planSleep(s, all);
      }
      gitRefresh.presenceChanged(all);
    },

    onSubscribersChanged(entryId, count) {
      const s = states.get(entryId);
      if (s === undefined) return;
      s.subscribers = count;
      if (count === 0) s.dropMirrorIfUnused();
    },

    inspect(entryId) {
      const s = states.get(entryId);
      if (s === undefined) return null;
      return {
        entryId: s.id,
        phase: s.phase,
        pid: s.runtime?.pid ?? null,
        facts: s.facts,
        queue: s.queue.list(),
        conversationId: s.conversationId(),
        sessionStateSeen: s.runtime?.sessionStateSeen ?? false,
        pendingRename: s.pendingRename,
        retryAttempts: s.retry.attempts,
        retryScheduled: s.retryTimer !== null,
        mirrorItems: s.mirror?.items.length ?? null,
        subscribers: s.subscribers,
        gitBranch: s.entry.gitBranch,
        continueScheduled: s.continueTimer !== null,
        externalWatched: s.externalTimer !== null,
        scheduledTurn: s.runtime?.scheduled ?? false,
      };
    },

    onProfileChanged(profileId) {
      caches.profileChanged(profileId);
      hostState.publish();
    },

    onProfileLoggedIn(profileId) {
      for (const s of states.values()) {
        if (s.entry.profileId !== profileId) continue;
        retryRemoteAfterLogin(core, s).catch((error: unknown) => {
          core.reportError(error, 'remote control after the login');
        });
      }
    },

    orphansDone: startup.orphansDone,
    externalChecksDone: startup.externalChecksDone,

    stopEpoch: () => run.stopEpoch,

    scriptArrival: (access) => scriptArrival(core, access === undefined ? {} : { access }),
    startScheduledRun: (input, arrival) => scheduledRuns.startScheduledRun(input, arrival),
    scheduledRuns: () => scheduledRuns.scheduledRuns(),
    stopScheduledRun: (entryId, minutes, due) => scheduledRuns.stopScheduledRun(entryId, minutes, due),

    profileLimit: caches.limitFacts,

    checkScheduleTarget: (target) => checkScheduleTarget(core, target),

    deliverHostNotice: notifications.hostNotice,

    noticeAudience: () => presence().length > 0,

    settings: () => stores.settings.get(),
  };
}
