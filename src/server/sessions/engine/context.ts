/**
 * What all parts of the session engine share (split from manager.ts in WP-167): dependencies with their
 * defaults, the entries and the state of this server run.
 */
import type { Logger } from 'pino';
import type { EntryId } from '@shared/common';
import type { Settings } from '@shared/model';
import { newId, newUuid } from '../../lib/ids';
import { logger as rootLogger } from '../../lib/logger';
import type { ClientPresence, SessionPublisher } from '../../sync/ports';
import { createMemoryCatalogStore } from '../catalogStore';
import { createMemoryCommandCatalogStore } from '../commandCatalog';
import type { EngineCore, EngineCoreStores, EntryState, SessionManagerOptions } from '../entryState';
import { realTimers, type Timers } from '../lib/timers';
import { DISABLED_NATIVE_TOASTS, type NativeToasts } from '../nativeToasts';
import { withPlanIndex } from '../planIndex';
import { DEFAULT_SESSION_MANAGER_OPTIONS } from './options';
import type { SessionManagerDeps } from './types';

/** The changing state of one server run. */
export interface EngineRun {
  publisher: SessionPublisher | null;
  shuttingDown: boolean;
  /** WP-123: emergency stops of this run (`EngineCore.stopEpoch`). */
  stopEpoch: number;
  /** R3-06: set once shutdown() flushed the stores – they close right after (compose.ts). */
  storesFlushed: boolean;
}

export interface EngineContext {
  readonly deps: SessionManagerDeps;
  readonly options: SessionManagerOptions;
  readonly log: Logger;
  readonly now: () => Date;
  readonly timers: Timers;
  readonly ids: EngineCore['ids'];
  readonly stores: EngineCoreStores;
  readonly toasts: NativeToasts;
  readonly states: Map<EntryId, EntryState>;
  readonly run: EngineRun;
  /** Throws before `attachPublisher()`. */
  readonly publisher: () => SessionPublisher;
  readonly presence: () => readonly ClientPresence[];
  readonly reportError: (error: unknown, context: string) => void;
}

export function createEngineContext(deps: SessionManagerDeps): EngineContext {
  const options: SessionManagerOptions = { ...DEFAULT_SESSION_MANAGER_OPTIONS, ...deps.options };
  const log = (deps.logger ?? rootLogger).child({ module: 'sessions' });
  const now = deps.now ?? (() => new Date());
  const timers = deps.timers ?? realTimers;
  const stores: EngineCoreStores = {
    ...deps.stores,
    catalogs: deps.stores.catalogs ?? createMemoryCatalogStore(),
    commandCatalogs: deps.stores.commandCatalogs ?? createMemoryCommandCatalogStore(),
    // Phase 3 (ADR-146): without WP-53's store no file attachments and no attachment folder.
    attachments: deps.stores.attachments ?? null,
    // CR3-09: plan.list answers known plan versions without reading their text again.
    decisions: withPlanIndex(deps.stores.decisions),
    // WP-77 (ADR-210): without the draft store drafts live in memory only.
    drafts: deps.stores.drafts ?? null,
  };
  const toasts = deps.toasts ?? DISABLED_NATIVE_TOASTS;
  const run: EngineRun = { publisher: null, shuttingDown: false, stopEpoch: 0, storesFlushed: false };
  return {
    deps,
    options,
    log,
    now,
    timers,
    ids: deps.ids ?? { newId, newUuid },
    stores,
    toasts,
    states: new Map(),
    run,
    publisher: () => {
      if (run.publisher === null)
        throw new Error('SessionManager: attachPublisher() must be called before use');
      return run.publisher;
    },
    presence: () => run.publisher?.presence() ?? [],
    reportError: (error, context) => {
      log.error({ err: error, context }, 'session engine: unexpected error');
      try {
        deps.onInternalError?.(error, context);
      } catch {
        // A failing observer must not break the engine.
      }
    },
  };
}

/** WP-159: the "questions in text" detection runs (store wired, setting on). */
export function textQuestionDetection(ctx: EngineContext, settings: Settings): boolean {
  return ctx.stores.textQuestions !== undefined && settings.textQuestionDetection;
}
