/** §3.5.13: the server start (split from manager.ts in WP-167) – recovery of the entries, orphans, handoffs. */
import type { EntryId } from '@shared/common';
import { currentConversation } from '@shared/model';
import { restoreContinue } from '../continuePlan';
import { EntryState, type EngineCore, type EngineStores } from '../entryState';
import { restoreExternal } from '../external';
import { restoreLaterPrompts } from '../laterPrompts';
import type { ProcessRecord, ProcessStore } from '../processStore';
import {
  cleanupOrphans,
  interruptedToolCalls,
  keepsOrphanRecord,
  registryFacts,
  splitOrphanRecords,
  wasActive,
  withoutTextQuestions,
  type OrphanResult,
} from '../recovery';
import { restoreHeldStart } from '../worktrees';
import { textQuestionDetection, type EngineContext } from './context';
import { RECOVERY_TAIL_ITEMS } from './options';

export interface EngineStartup {
  readonly start: () => Promise<void>;
  /** Settles when the orphan cleanup of the start is done. */
  readonly orphansDone: () => Promise<void>;
  /** ADR-104: settles when the console checks of the start are done. */
  readonly externalChecksDone: () => Promise<void>;
}

export function createEngineStartup(ctx: EngineContext, core: EngineCore): EngineStartup {
  const { log, run, states, stores } = ctx;
  const { proc } = core;
  let orphans: Promise<void> = Promise.resolve();
  let externalChecks: Promise<void> = Promise.resolve();

  /**
   * §3.5.13 Nr. 4 with R2-02: dead PIDs (instant pre-filter) are removed without any PowerShell;
   * the live ones go into ONE background query. Only entries with a live record wait for it
   * (`orphanPending` → the start shows `starting`); `unknown`/`failed` keep their record.
   */
  const startOrphanCleanup = (records: readonly ProcessRecord[]): void => {
    const { alive, dead } = splitOrphanRecords(records, (pid) => proc.isProcessAlive(pid));
    for (const record of dead) {
      log.info({ entryId: record.entryId, pid: record.pid, result: 'gone' }, 'orphan check');
      stores.processes.remove(record.entryId, record.pid);
    }
    const results = cleanupOrphans(alive, { ...proc, log });
    const byEntry = new Map<EntryId, Promise<void>[]>();
    alive.forEach((record, index) => {
      const result = results[index] ?? Promise.resolve<OrphanResult>('unknown');
      // R3-06: never rejects. A result after the shutdown flushed the stores is ignored (the store
      // is closing; the record stays and the next start checks it again).
      const done = result
        .then((outcome) => {
          if (run.storesFlushed) {
            log.info(
              { entryId: record.entryId, pid: record.pid, result: outcome },
              'orphan check after shutdown ignored',
            );
            return;
          }
          log.info({ entryId: record.entryId, pid: record.pid, result: outcome }, 'orphan check');
          if (!keepsOrphanRecord(outcome)) stores.processes.remove(record.entryId, record.pid);
        })
        .catch((error: unknown) => {
          log.warn({ err: error, entryId: record.entryId, pid: record.pid }, 'orphan check failed');
        });
      byEntry.set(record.entryId, [...(byEntry.get(record.entryId) ?? []), done]);
    });
    const all: Promise<void>[] = [];
    for (const [entryId, list] of byEntry) {
      const cleanup = Promise.all(list).then(() => undefined);
      all.push(cleanup);
      const s = states.get(entryId);
      if (s === undefined) continue;
      s.orphanPending = true;
      s.orphanCleanup = cleanup.finally(() => {
        s.orphanPending = false;
      });
    }
    orphans = Promise.all(all).then(() => undefined);
  };

  /** §3.5.13 for one entry: decisions → facts → interrupted tool calls. */
  const recoverEntry = async (s: EntryState): Promise<void> => {
    const entry = s.entry;
    let records: Awaited<ReturnType<EngineStores['decisions']['load']>> = [];
    try {
      records = await stores.decisions.load(entry.id);
    } catch (error) {
      log.error({ err: error, entryId: entry.id }, 'decisions could not be loaded');
    }
    // WP-77: the stored draft (summary.hasDraft, detail.draft); unreadable = tried again later (WP-167).
    try {
      await s.loadDraft();
    } catch (error) {
      log.warn({ err: error, entryId: entry.id }, 'draft could not be loaded');
    }
    const { hadOpen } = s.broker.restore(records);
    // §4.12: previousVersionPlan of the next plan decision comes from plans/v<N>.md after a restart.
    await s.broker.loadLastPlan();
    s.reduce({ type: 'server_restart', hadOpenDecisions: hadOpen });
    s.reduce({ type: 'decisions_changed', decisions: s.broker.counts() });
    if (wasActive(entry) || hadOpen) {
      try {
        const tail = await stores.transcripts.readTail(
          entry.id,
          currentConversation(entry).id,
          RECOVERY_TAIL_ITEMS,
        );
        const fixed = interruptedToolCalls(tail.items);
        if (fixed.length > 0) s.emit(fixed.map((item) => ({ op: 'item.upsert', item })));
      } catch (error) {
        log.error({ err: error, entryId: entry.id }, 'transcript tail could not be read at the restart');
      }
    }
    // WP-151: a start prompt held by an interrupted worktree setup waits again ("Start anyway").
    await restoreHeldStart(core, s);
    // WP-161: messages scheduled for later (loaded only when the registry cache says there are some).
    await restoreLaterPrompts(core, s);
    s.touch();
  };

  return {
    async start() {
      let records: Awaited<ReturnType<ProcessStore['load']>> = [];
      try {
        records = await stores.processes.load();
      } catch (error) {
        log.error({ err: error }, 'processes.json could not be loaded – no orphan cleanup');
      }
      // WP-159: without detection the registry cache of "questions in text" counts no more.
      const detection = textQuestionDetection(ctx, stores.settings.get());
      for (const stored of stores.registry.list()) {
        const entry = detection ? stored : withoutTextQuestions(stored);
        states.set(entry.id, new EntryState(core, entry, registryFacts(entry)));
      }
      startOrphanCleanup(records);
      await Promise.all([...states.values()].map((s) => recoverEntry(s)));
      for (const s of states.values()) s.flush();
      // ADR-112: scheduled "continue" plans; ADR-104: open handoffs are checked in the background
      // (running/unknown → watched, ended → return with import).
      for (const s of states.values()) restoreContinue(core, s);
      externalChecks = Promise.all([...states.values()].map((s) => restoreExternal(core, s))).then(
        () => undefined,
      );
    },
    orphansDone: () => orphans,
    externalChecksDone: () => externalChecks,
  };
}
