/** Host state and updates (part of `@shared/model`; import from there). */
import { z } from 'zod';
import { LIMITS, isoDateTimeSchema, profileIdSchema } from '../common';
import { errorPayloadSchema } from '../errors';
import { scheduleSummarySchema } from '../schedules';
import {
  DEFAULT_MULTI_HOST_CONFIG,
  multiHostConfigSchema,
  pendingRemovalSchema,
  remoteAccessStateSchema,
  remoteHostSchema,
} from './computers';
import { profileSummarySchema, rateLimitInfoSchema } from './profiles';
import { settingsSchema } from './settings';

// =====================================================================================
// 5.9 Host state
// =====================================================================================

export const hostWarningSchema = z.object({
  id: z.string(),
  error: errorPayloadSchema,
  at: isoDateTimeSchema,
});
export type HostWarning = z.infer<typeof hostWarningSchema>;

// ---- WP-87: updates in the app (docs/wp/WP-87.md §1.1, ADR-220) ----

/** A release version `X.Y.Z` or `X.Y.Z-rc.N` (tag `v<version>`); launcher/release.ts uses it. */
export const appVersionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/u);
export type AppVersion = z.infer<typeof appVersionSchema>;

/** The running Parallax. */
export const appInfoSchema = z.object({
  /** package.json version (in a package the version of release.json). */
  version: z.string().min(1).max(64),
  buildId: z.string().min(1).max(LIMITS.buildIdChars),
  /** release.json next to dist/ and `--install-root` (an installation); false = checkout, dev. */
  packaged: z.boolean(),
});
export type AppInfo = z.infer<typeof appInfoSchema>;

/**
 * `unsupported` = no installation (checkout, dev: updates via git); `ready` = prepared in the
 * version folder, a restart switches; `restarting` = the orchestrator took over (the server exits).
 */
export const UPDATE_STATUSES = [
  'unsupported',
  'idle',
  'checking',
  'available',
  'downloading',
  'preparing',
  'ready',
  'restarting',
] as const;
export const updateStatusSchema = z.enum(UPDATE_STATUSES);
export type UpdateStatus = z.infer<typeof updateStatusSchema>;

/** A version the user can switch to: offered by the releases or uploaded from a file. */
export const updateReleaseSchema = z.object({
  version: appVersionSchema,
  /** `github` = latest.json of the releases; `file` = "Install from file" (WP-83 §9.6). */
  source: z.enum(['github', 'file']),
  /** Zip bytes (github); null for a file. */
  size: z.number().int().nonnegative().nullable(),
  createdAt: isoDateTimeSchema,
  /** Older than the running version (only from a file). */
  downgrade: z.boolean(),
  /** Older AND other store schema hashes: only with the backup, data since then are lost (WP-83 §9.4). */
  needsRestore: z.boolean(),
  /** createdAt of that backup; null = none. */
  backupAt: isoDateTimeSchema.nullable(),
});
export type UpdateRelease = z.infer<typeof updateReleaseSchema>;

/** `current.json` `previous` with an intact version folder ("Back to <version>"). */
export const updatePreviousSchema = updateReleaseSchema.pick({
  version: true,
  needsRestore: true,
  backupAt: true,
});
export type UpdatePrevious = z.infer<typeof updatePreviousSchema>;

export const updateStateSchema = z.object({
  status: updateStatusSchema.default('unsupported'),
  /** 0…1 while downloading/preparing; null = unknown or idle. */
  progress: z.number().min(0).max(1).nullable().default(null),
  checkedAt: isoDateTimeSchema.nullable().default(null),
  available: updateReleaseSchema.nullable().default(null),
  previous: updatePreviousSchema.nullable().default(null),
  /** After a version change (update, rollback, install.cmd) until update.dismiss or the next start. */
  justUpdated: z
    .object({ from: appVersionSchema.nullable(), to: appVersionSchema, at: isoDateTimeSchema })
    .nullable()
    .default(null),
  /** The last switch failed and the orchestrator went back; `log` = absolute path, local display only. */
  failedUpdate: z
    .object({
      version: appVersionSchema,
      restoredTo: appVersionSchema,
      at: isoDateTimeSchema,
      error: errorPayloadSchema,
      log: z.string().max(LIMITS.pathChars).nullable(),
    })
    .nullable()
    .default(null),
  /** Last failure of check/prepare/upload/apply (an automatic check never shows a hint for it). */
  error: errorPayloadSchema.nullable().default(null),
  /** The header hint for this version was dismissed (update-state.json in the data directory). */
  dismissedVersion: appVersionSchema.nullable().default(null),
});
export type UpdateState = z.infer<typeof updateStateSchema>;
export const DEFAULT_UPDATE_STATE: UpdateState = updateStateSchema.parse({});

/**
 * What the host's desktop can do (WP-102, WP-100 §3.3): the UI shows desktop actions only where
 * the host has them – a Linux server without a desktop has none of these. Session features
 * (transcript, files, terminal) are not listed here (`terminalAvailable`, `fileOpenAvailable`, …).
 */
export const hostCapabilitiesSchema = z.object({
  /** A local desktop session (Chrome window, notifications, programs). False in server mode. */
  desktop: z.boolean(),
  /** "Open in external console" (`session.openExternal`). */
  externalConsole: z.boolean(),
  /** "Open shell in folder" as a window (`session.openShell`, WP-97). */
  shellWindow: z.boolean(),
  /** Open files in an editor / the default program (`file.open`). */
  editor: z.boolean(),
  /** "Show in folder" (Explorer, file manager). */
  fileManager: z.boolean(),
  /** Start with the user's login (Windows shortcut, XDG autostart or the systemd user service). */
  autostart: z.boolean(),
  /** `parallax:` links. */
  protocolHandler: z.boolean(),
});
export type HostCapabilities = z.infer<typeof hostCapabilitiesSchema>;
/** Default for servers that do not send capabilities: every one of them runs on Windows with a desktop. */
export const WINDOWS_HOST_CAPABILITIES = {
  desktop: true,
  externalConsole: true,
  shellWindow: true,
  editor: true,
  fileManager: true,
  autostart: true,
  protocolHandler: true,
} as const satisfies HostCapabilities;

/**
 * WP-110: features of "Ausbau 1" the host's server handles (its commands are routed). A controlling
 * computer and the web show git, worktrees, review, search and the overview additions only for a
 * host that names them – an older host (absent) gets none of the new commands.
 */
export const hostFeaturesSchema = z.object({
  /** `git.*`, `worktree.*`, `review.*`, `session.create.worktree` (WP-111). */
  git: z.boolean().default(false),
  /** `search.query`, `transcript.loadAround` (WP-112). */
  search: z.boolean().default(false),
  /** `session.setUnread`, `notifications.mutedProjects`, elicitation decisions (WP-112). */
  overview: z.boolean().default(false),
  /** `settings.favorites` (WP-119): an older host would drop the field without a word. */
  favorites: z.boolean().default(false),
  /** `favorite.image` and `settings.folderIcons` (WP-128): an older host would drop both. */
  folderIcons: z.boolean().default(false),
  /**
   * Plan annotations of kind `replace` (WP-140 §4, ADR-293): an older host would refuse them
   * (unknown enum value), so the web offers "Replace…" and takes them over only with this flag.
   */
  planReplace: z.boolean().default(false),
  /**
   * `decision.reviewPlan`, `decision.cancelPlanReview`, `decision.resolvePlanFinding` (WP-141,
   * ADR-294): the web offers "Review plan" only for a host with this flag.
   */
  planReview: z.boolean().default(false),
  /**
   * `SessionDetail.textQuestions`, `textQuestions.*`, `session.sendPrompt.textQuestionIds` (WP-159,
   * ADR-311): the web shows "Questions in text" only for a host with this flag.
   */
  textQuestions: z.boolean().default(false),
  /**
   * `HostState.schedules`, `schedule.*`, `profile.models`, `notify.schedule` (WP-160, ADR-315): the web
   * shows scheduled sessions only for a host with this flag.
   */
  schedules: z.boolean().default(false),
  /**
   * WP-161 (ADR-319/320): stage 2 – one-off plans, maximum run time, threshold (`Schedule.once` …),
   * `session.schedulePrompt`/`session.laterPrompt`, `git.branches {cwd}`. An older host would drop the
   * plan fields without a word (a one-off plan would turn weekly), so the web offers them only with this.
   */
  schedulesV2: z.boolean().default(false),
});
export type HostFeatures = z.infer<typeof hostFeaturesSchema>;
export const NO_HOST_FEATURES = {
  git: false,
  search: false,
  overview: false,
  favorites: false,
  folderIcons: false,
  planReplace: false,
  planReview: false,
  textQuestions: false,
  schedules: false,
  schedulesV2: false,
} as const satisfies HostFeatures;

export const hostStateSchema = z.object({
  /** package.json version. */
  serverVersion: z.string(),
  /** 0.3.296 */
  sdkVersion: z.string(),
  /** Minimum CLI according to the SDK manifest. */
  sdkClaudeCodeVersion: z.string(),
  /** `process.platform` of the host ('win32', 'linux'); picks the path rules (`pathFlavorOf`, WP-102). */
  platform: z.string(),
  /** WP-102: desktop actions of this host; absent (older servers, all Windows) → everything available. */
  capabilities: hostCapabilitiesSchema.default(WINDOWS_HOST_CAPABILITIES),
  /** Display only, e.g. '%LOCALAPPDATA%\\Parallax' or 'dev'. */
  dataDirLabel: z.string(),
  dev: z.boolean(),
  backend: z.enum(['sdk', 'fake']),
  profiles: z.array(profileSummarySchema).min(1),
  defaultProfileId: profileIdSchema,
  settings: settingsSchema,
  /** True when the default profile cannot run sessions (claude missing / not logged in) → setup screen. */
  setupRequired: z.boolean(),
  /** E.g. STORE_CORRUPT_QUARANTINED. */
  warnings: z.array(hostWarningSchema).default([]),
  /** Last rate-limit info per profile (subscription display, Phase 2). */
  accountLimits: z.record(z.string(), rateLimitInfoSchema).default({}),
  /**
   * WP22-03/-15 (additive, default false): the server shows native Windows toasts (PowerShell
   * helper, Plan A.9) when no window is open or the target window cannot show Web Notifications –
   * the client then needs no "Enable notifications" hint.
   */
  nativeNotifications: z.boolean().default(false),
  /** Phase 2: actual listening port (null before listen); `settings.port` takes effect after a restart. */
  port: z.number().int().min(0).max(65535).nullable().default(null),
  /**
   * Phase 2 (ADR-110): autostart and the protocol handler are available – only the productive
   * server (default data directory, SDK backend, not --dev; `--system-integration=on` forces it).
   * The UI disables both otherwise.
   */
  systemIntegration: z.boolean().default(false),
  /**
   * WP-64: `remoteControlAtStartup` of the default profile's Claude settings as the CLI reported it
   * (`getSettings`, read after a session's `init`); null = not read yet / not available. Shown next
   * to the setting `remoteControl.newSessions: follow_claude`.
   */
  remoteControlDefault: z.boolean().nullable().default(null),
  /** WP-87: the running Parallax; null = an older host. */
  app: appInfoSchema.nullable().default(null),
  /** WP-87: update check, preparation and the outcome of the last switch. */
  update: updateStateSchema.default(DEFAULT_UPDATE_STATE),
  /** WP-76: role and listener settings of "Several computers" (multi-host.json). */
  multiHost: multiHostConfigSchema.default(DEFAULT_MULTI_HOST_CONFIG),
  /** WP-76: the computers this one controls (role `control`), in display order; [] otherwise. */
  remoteHosts: z.array(remoteHostSchema).max(LIMITS.hostsMax).default([]),
  /** WP-120: removed computers that could not be told yet (role `control`). */
  pendingRemovals: z.array(pendingRemovalSchema).max(LIMITS.hostsMax).default([]),
  /** WP-76: remote access of a sharing computer (role `share`); null otherwise. */
  remoteAccess: remoteAccessStateSchema.nullable().default(null),
  /**
   * WP-99 (ADR-239): the embedded terminal works on this computer (ConPTY through `node:ffi` on
   * Windows, a POSIX pty on Linux). The panel tab "Terminal" appears only when true – for sessions of
   * this computer and, through the relay, of a paired one (ADR-244).
   */
  terminalAvailable: z.boolean().default(false),
  /**
   * 102e: home folder of the host's user (`os.homedir()`, only if safe by the host's path rules), so
   * the web resolves `~/…` in the transcript outside the `cwd`; null = unknown (older hosts).
   */
  homeDir: z.string().min(1).max(LIMITS.pathChars).nullable().default(null),
  /** WP-110: features of Ausbau 1 on this host (absent = an older host: none). */
  features: hostFeaturesSchema.default(NO_HOST_FEATURES),
  /** WP-160 (ADR-315): the plans of this computer, without their prompts (`schedule.get` has them). */
  schedules: z.array(scheduleSummarySchema).max(LIMITS.schedulesMax).default([]),
  /** WP-160: the IANA zone the plans run in (the server's local zone); null = unknown or an older host. */
  timeZone: z.string().min(1).max(100).nullable().default(null),
});
export type HostState = z.infer<typeof hostStateSchema>;
