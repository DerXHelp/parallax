/** `HostState` of this server and its publication (split from manager.ts in WP-167). */
import type { ErrorPayload } from '@shared/errors';
import {
  DEFAULT_MULTI_HOST_CONFIG,
  DEFAULT_UPDATE_STATE,
  NO_HOST_FEATURES,
  WINDOWS_HOST_CAPABILITIES,
  type HostState,
  type HostWarning,
} from '@shared/model';
import { profileNeedsSetup } from '../../claude/integration';
import type { TimerHandle } from '../lib/timers';
import type { EngineContext } from './context';
import { HOST_STATE_DEBOUNCE_MS } from './options';
import type { ProfileCaches } from './profileCaches';

export interface HostStatePublisher {
  readonly state: () => HostState;
  readonly publish: () => void;
  /** Debounced (HOST_STATE_DEBOUNCE_MS). */
  readonly schedule: () => void;
  /** Sets or (null) clears a warning of the engine; publishes a change at once. */
  readonly setWarning: (id: string, error: ErrorPayload | null) => void;
  /** The planner's part of the host state. */
  readonly schedules: () => Pick<HostState, 'schedules' | 'timeZone'>;
  readonly cancel: () => void;
}

export function createHostStatePublisher(ctx: EngineContext, caches: ProfileCaches): HostStatePublisher {
  const { deps, now, reportError, run, states, stores, timers, toasts } = ctx;
  const warnings = new Map<string, HostWarning>();
  let timer: TimerHandle | null = null;

  /** WP-40's warnings (SystemIntegration); a failing source never breaks the host state. */
  const extraWarnings = (): HostWarning[] => {
    try {
      return deps.extraWarnings?.() ?? [];
    } catch (error) {
      reportError(error, 'extraWarnings');
      return [];
    }
  };

  /** WP-160: the planner's part of the host state; a failing source never breaks the host state. */
  const schedules = (): Pick<HostState, 'schedules' | 'timeZone'> => {
    try {
      return deps.host.schedules?.() ?? { schedules: [], timeZone: null };
    } catch (error) {
      reportError(error, 'host.schedules');
      return { schedules: [], timeZone: null };
    }
  };

  const state = (): HostState => {
    // Entries per profile, archived ones included (delete protection, configDir warning; ADR-102).
    const entryCounts = new Map<string, number>();
    for (const s of states.values()) {
      entryCounts.set(s.entry.profileId, (entryCounts.get(s.entry.profileId) ?? 0) + 1);
    }
    const profiles = deps.claude.profiles.summaries().map((p) => ({
      ...p,
      entryCount: entryCounts.get(p.id) ?? 0,
      ...(deps.loginState === undefined ? {} : { login: deps.loginState(p.id) }),
    }));
    const defaultProfile = deps.claude.profiles.getDefault();
    const defaultSummary = profiles.find((p) => p.id === defaultProfile.id);
    return {
      serverVersion: deps.host.serverVersion,
      sdkVersion: deps.host.sdkVersion,
      sdkClaudeCodeVersion: deps.host.sdkClaudeCodeVersion,
      platform: deps.host.platform,
      capabilities: deps.host.capabilities ?? { ...WINDOWS_HOST_CAPABILITIES },
      dataDirLabel: deps.host.dataDirLabel,
      dev: deps.host.dev,
      backend: deps.backend.kind,
      profiles,
      defaultProfileId: defaultProfile.id,
      settings: stores.settings.get(),
      setupRequired: defaultSummary === undefined ? true : profileNeedsSetup(defaultSummary.claude),
      warnings: [...stores.warnings.list(), ...warnings.values(), ...extraWarnings()],
      accountLimits: Object.fromEntries(caches.limits()),
      nativeNotifications: toasts.available(),
      port: deps.host.port?.() ?? null,
      systemIntegration: deps.host.systemIntegration ?? false,
      terminalAvailable: deps.host.terminalAvailable ?? false,
      homeDir: deps.host.homeDir ?? null,
      features: deps.host.features ?? { ...NO_HOST_FEATURES },
      ...schedules(),
      // WP-64: the default profile's `remoteControlAtStartup`, once a process of it was ready.
      remoteControlDefault: caches.remoteDefault(defaultProfile.id),
      app: deps.host.app?.() ?? null,
      update: deps.host.update?.() ?? DEFAULT_UPDATE_STATE,
      ...(deps.host.multiHost?.() ?? {
        multiHost: DEFAULT_MULTI_HOST_CONFIG,
        remoteHosts: [],
        pendingRemovals: [],
        remoteAccess: null,
      }),
    };
  };

  const publish = (): void => {
    if (run.publisher === null) return;
    run.publisher.publishHostState(state());
  };

  return {
    state,
    publish,
    schedule() {
      if (timer !== null || run.shuttingDown) return;
      timer = timers.setTimeout(() => {
        timer = null;
        publish();
      }, HOST_STATE_DEBOUNCE_MS);
    },
    setWarning(id, error) {
      if (error === null) {
        if (!warnings.delete(id)) return;
      } else {
        const known = warnings.get(id);
        if (known !== undefined && JSON.stringify(known.error) === JSON.stringify(error)) return;
        warnings.set(id, { id, error, at: now().toISOString() });
      }
      publish();
    },
    schedules,
    cancel() {
      timer?.cancel();
      timer = null;
    },
  };
}
