/**
 * Data model shared by server and web: profiles, settings, registry entries, transcript items,
 * decisions, context/rate limits, host state, session summary and detail.
 * Design (normative): docs/wp/WP-02.md §5. Persisted schemas: new fields always with a default
 * (old files load without migration); otherwise bump the schema version (§13).
 */
import { z } from 'zod';
import {
  LIMITS,
  LOCAL_HOST_ID,
  blobIdSchema,
  claudeSessionIdSchema,
  clientIdSchema,
  conversationIdSchema,
  decisionIdSchema,
  decisionKindSchema,
  effortLevelSchema,
  entryIdSchema,
  gitRefNameSchema,
  hostIdSchema,
  isoDateTimeSchema,
  paramsSchema,
  itemIdSchema,
  jsonValueSchema,
  languageSchema,
  laterPromptIdSchema,
  messageUuidSchema,
  modelNameSchema,
  permissionModeSchema,
  profileIdSchema,
  promptPrioritySchema,
  reviewCommentIdSchema,
  ruleDestinationSchema,
  terminalIdSchema,
  themeSchema,
} from './common';
import { COUPLING_VALIDITIES } from './coupling';
import { errorCodeSchema, errorInfoSchema, errorPayloadSchema } from './errors';
import {
  WIN32_PATHS,
  isSafeWindowsPath,
  pathFlavorOfShape,
  pathRules,
  type PathFlavor,
  type PathRules,
} from './paths';
import { runStateSchema, statusFactsSchema, turnOutcomeSchema, type NotificationKind } from './status';
import { scheduledRunSchema, scheduledRunSummarySchema, scheduleSummarySchema } from './schedules';
import { textQuestionsSchema } from './text-questions';

export { turnInfoSchema, type TurnInfo } from './status';

// =====================================================================================
// 5.1 Profile colors / executable
// =====================================================================================

/** CSS token `--profile-<color>` (WP-14). */
export const PROFILE_COLORS = ['slate', 'blue', 'green', 'amber', 'red', 'violet', 'pink', 'teal'] as const;
export const profileColorSchema = z.enum(PROFILE_COLORS);
export type ProfileColor = z.infer<typeof profileColorSchema>;

export const profileExecutableSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('auto') }),
  z.object({ kind: z.literal('path'), path: z.string().min(1) }),
]);
export type ProfileExecutable = z.infer<typeof profileExecutableSchema>;

// =====================================================================================
// 5.8 Context and rate limits (C.1, C.5, F.12, F.13)
// =====================================================================================

export const contextGaugeSchema = z.object({
  /** 0–100+, rounded. */
  percentage: z.number().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  /**
   * Model window: the profile's contextWindow, else `modelUsage[model].contextWindow` of the results,
   * else getContextUsage's rawMaxTokens (which an `autoCompactWindow` setting lowers; ADR-270).
   */
  maxTokens: z.number().int().positive(),
  /** 'sdk' = getContextUsage after the turn; 'estimate' = during the turn from usage (C.1). */
  source: z.enum(['sdk', 'estimate']),
  model: z.string().nullable(),
  at: isoDateTimeSchema,
  /**
   * WP-63: token count (not a percentage) at which the CLI compacts automatically (fixtures:
   * 967 000) – from `getContextUsage('summary')` after each turn; an estimate during the turn keeps
   * the last known value. null = unknown (older gauges, no measurement yet).
   */
  autoCompactThreshold: z.number().int().nonnegative().nullable().default(null),
  /** WP-63: the CLI compacts automatically (null = unknown). */
  isAutoCompactEnabled: z.boolean().nullable().default(null),
});
export type ContextGauge = z.infer<typeof contextGaugeSchema>;

/** Click on the gauge (getContextUsage); the autocompact fields come from the gauge (WP-63). */
export const contextBreakdownSchema = contextGaugeSchema.extend({
  detail: z.enum(['summary', 'full']),
  categories: z.array(
    z.object({
      name: z.string(),
      tokens: z.number(),
      kind: z.enum(['used', 'free', 'buffer', 'deferred']),
      /**
       * Phase 3 (SDK 0.3.322): stable category id – 'system_prompt', 'system_tools', 'mcp_tools',
       * 'memory_files', 'skills', 'messages' … (open set); null from older CLIs.
       */
      id: z.string().nullable().default(null),
    }),
  ),
});
export type ContextBreakdown = z.infer<typeof contextBreakdownSchema>;

export const rateLimitInfoSchema = z.object({
  status: z.enum(['allowed', 'allowed_warning', 'rejected']),
  /** five_hour, seven_day … (open set). */
  rateLimitType: z.string().nullable(),
  /** The SDK sends seconds → ISO. */
  resetsAt: isoDateTimeSchema.nullable(),
  /**
   * Share of the window used as a FRACTION 0–1 – here and in `windows` (WP-65: one unit; the usage
   * query reports 0–100 and the server divides by 100 before it stores anything).
   */
  utilization: z.number().nullable(),
  /**
   * Untyped `unifiedWindows` (F.13) for the subscription limit display (Phase 2); since WP-65 also
   * the windows of the usage query (`five_hour`, `seven_day`, …), merged into the last info.
   */
  windows: z
    .record(
      z.string(),
      z.object({ utilization: z.number().nullable(), resetsAt: isoDateTimeSchema.nullable() }),
    )
    .default({}),
  at: isoDateTimeSchema,
});
export type RateLimitInfo = z.infer<typeof rateLimitInfoSchema>;

// =====================================================================================
// 5.9 Claude install status (setup screen C.5 / B "First-Run", version rule C.7)
// =====================================================================================

export const claudeInstallStatusSchema = z.object({
  state: z.enum(['checking', 'ok', 'not_found', 'error']),
  path: z.string().nullable(),
  /** `claude --version`. */
  version: z.string().nullable(),
  /** C.7: 'too_old' (red) if the CLI is older than the SDK's package.json#claudeCodeVersion. */
  versionStatus: z.enum(['ok', 'too_old', 'unknown']),
  /**
   * WP-62: the claude version last checked with Parallax (`pnpm cli-check --accept`, CLI profile in
   * the repo); null = unknown. The UI hints (no error) when `version` is newer.
   */
  testedVersion: z.string().nullable().default(null),
  auth: z.object({
    state: z.enum(['unknown', 'logged_in', 'logged_out', 'error']),
    /** auth status: authMethod ('claude.ai' …). */
    method: z.string().nullable(),
    /** 'firstParty' … */
    apiProvider: z.string().nullable(),
    /** 'max' …; never e-mail/org (F.17). */
    subscriptionType: z.string().nullable(),
    /**
     * WP-163 (ADR-324): fingerprint of the sign-in – the first 16 hex digits of a SHA-256 over e-mail and
     * organization, computed where `claude auth status` runs; neither leaves that module. The same sign-in
     * gives the same value on every profile and computer (limit display: one line per sign-in). Null
     * without an e-mail (API key, third-party provider, logged out) and from older servers.
     */
    accountId: z.string().max(64).nullable().default(null),
  }),
  error: errorPayloadSchema.nullable(),
  checkedAt: isoDateTimeSchema.nullable(),
});
export type ClaudeInstallStatus = z.infer<typeof claudeInstallStatusSchema>;

// =====================================================================================
// 5.1 Profiles (Plan "Claude-Profile", C.3, C.12; Phase 1 only "Standard")
// =====================================================================================

export const profileSchema = z.object({
  id: profileIdSchema,
  name: z.string().min(1).max(60),
  color: profileColorSchema.default('slate'),
  isDefault: z.boolean().default(false),
  /** 'standard': cannot be deleted. */
  builtin: z.boolean().default(false),
  executable: profileExecutableSchema.default({ kind: 'auto' }),
  /** → CLAUDE_CONFIG_DIR. */
  configDir: z.string().min(1).nullable().default(null),
  /** Plain text, `${env:NAME}` allowed. */
  env: z.record(z.string().min(1), z.string()).default({}),
  /** C.1 override of the context window (100k–1M). */
  contextWindow: z.number().int().min(100_000).max(1_000_000).nullable().default(null),
  /** One argument per entry, unquoted. Bypass flags are mapped by WP-11 parseProfileArgs (C.3). */
  args: z.array(z.string()).default([]),
  /** C.12 "roh durchreichen". */
  passRawArgs: z.boolean().default(false),
  defaults: z
    .object({
      model: z.string().min(1).nullable().default(null),
      /** null = omit (C.3). */
      permissionMode: permissionModeSchema.nullable().default(null),
      effort: effortLevelSchema.nullable().default(null),
    })
    .default({ model: null, permissionMode: null, effort: null }),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type Profile = z.infer<typeof profileSchema>;

export const PROFILES_SCHEMA_VERSION = 1;
/**
 * `profiles.json` (Phase 2, ADR-102): all profiles incl. "Standard"; a missing file means only the
 * built-in profile from code (written on the first save).
 */
export const profilesFileSchema = z.object({
  schemaVersion: z.literal(PROFILES_SCHEMA_VERSION),
  profiles: z.array(profileSchema),
});
export type ProfilesFile = z.infer<typeof profilesFileSchema>;

/** Strict form of `profileSchema.defaults` (profile input, summaries; Phase 2). */
export const profileDefaultsSchema = z.object({
  model: modelNameSchema.nullable(),
  permissionMode: permissionModeSchema.nullable(),
  effort: effortLevelSchema.nullable(),
});
export type ProfileDefaults = z.infer<typeof profileDefaultsSchema>;

/**
 * `profile.save` / `profile.validate` (Phase 2, ADR-102). `id` absent = new profile (the server
 * assigns `pf_…`); `standard` = the built-in profile (editable, never deletable). `isDefault` is
 * set only through `profile.setDefault`; `createdAt`/`updatedAt`/`builtin` come from the server.
 */
export const profileInputSchema = z.object({
  id: profileIdSchema.optional(),
  name: z.string().trim().min(1).max(60),
  color: profileColorSchema,
  /** `path`: absolute `.exe`, checked by the server (PROFILE_INVALID {field:'executable', reason}). */
  executable: profileExecutableSchema,
  configDir: z.string().min(1).max(LIMITS.pathChars).nullable(),
  env: z
    .record(
      z
        .string()
        .min(1)
        .max(LIMITS.profileEnvKeyChars)
        .regex(/^[^=\s][^=]*$/),
      z.string().max(LIMITS.profileEnvValueChars),
    )
    .refine((env) => Object.keys(env).length <= LIMITS.profileEnvMax, { error: 'too many variables' }),
  contextWindow: z.number().int().min(100_000).max(1_000_000).nullable(),
  args: z.array(z.string().max(LIMITS.profileArgChars)).max(LIMITS.profileArgsMax),
  passRawArgs: z.boolean(),
  defaults: profileDefaultsSchema,
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

/**
 * One finding of the profile check (Phase 2, ADR-102). The server decides `level`: 'error' blocks
 * save, start and becoming default (args blocked/not allowed/invalid, PROFILE_INVALID {field,
 * reason} for executable/configDir); 'warning' (broad allowedTools, bypass, resume-no-effect,
 * PROFILE_ENV_REF_UNRESOLVED); 'info' (PROFILE_ARG_PASSED_RAW). Arg findings carry
 * ProfileArgIssueParams (`index` = line in the editor).
 */
export const profileIssueSchema = z.object({
  level: z.enum(['error', 'warning', 'info']),
  issue: errorPayloadSchema,
});
export type ProfileIssue = z.infer<typeof profileIssueSchema>;

/**
 * WP-70: the login of a profile from Parallax (the CLI's OAuth flow in a short-lived `claude` of the
 * profile; writer: the login service). `idle` = none since the server start; `starting` = process
 * and flow are being set up; `waiting` = the link is open in the browser, the CLI waits for the
 * redirect or the pasted code; `verifying` = a pasted code is being checked; `done` = signed in
 * (`subscriptionType`, e.g. `max`); `failed` = `error` (LOGIN_UNAVAILABLE/LOGIN_FAILED/LOGIN_BLOCKED).
 * Never the account's e-mail or organization. Runtime only, not persisted.
 */
export const PROFILE_LOGIN_STATES = ['idle', 'starting', 'waiting', 'verifying', 'done', 'failed'] as const;
export const profileLoginStateSchema = z.enum(PROFILE_LOGIN_STATES);
export type ProfileLoginState = z.infer<typeof profileLoginStateSchema>;

export const profileLoginSchema = z.object({
  state: profileLoginStateSchema,
  /** The link opened in the browser (`automaticUrl`, else `manualUrl`); set while waiting/verifying. */
  url: z.string().refine(isHttpUrl, { error: 'not an http(s) link' }).nullable(),
  /** The link whose page shows a code to paste (works on any device); set while waiting/verifying. */
  manualUrl: z.string().refine(isHttpUrl, { error: 'not an http(s) link' }).nullable(),
  /** `done`: the plan the CLI reported (`max`, `pro`, …; null = not reported). */
  subscriptionType: z.string().max(40).nullable(),
  error: errorPayloadSchema.nullable(),
  /** Last change of the state (null while idle). */
  at: isoDateTimeSchema.nullable(),
});
export type ProfileLogin = z.infer<typeof profileLoginSchema>;

export const IDLE_PROFILE_LOGIN: ProfileLogin = {
  state: 'idle',
  url: null,
  manualUrl: null,
  subscriptionType: null,
  error: null,
  at: null,
};

/** What the UI sees (never env values, never args): HostState.profiles. */
export const profileSummarySchema = z.object({
  id: profileIdSchema,
  name: z.string(),
  color: profileColorSchema,
  isDefault: z.boolean(),
  builtin: z.boolean(),
  /** Derived from args (WP-11 parseProfileArgs), C.3. */
  allowsBypass: z.boolean(),
  claude: claudeInstallStatusSchema,
  /** Phase 2: pre-selection shown in the "New session" dialog (no secrets). */
  defaults: profileDefaultsSchema.default({ model: null, permissionMode: null, effort: null }),
  /** Phase 2: → CLAUDE_CONFIG_DIR (display; configDir warning). Not secret. */
  configDir: z.string().nullable().default(null),
  /** Phase 2: findings of the profile check (ADR-102). */
  issues: z.array(profileIssueSchema).default([]),
  /** Phase 2: entries bound to the profile, archived ones included (delete protection, configDir warning). */
  entryCount: z.number().int().nonnegative().default(0),
  /** WP-70: the login from Parallax (runtime only; default idle). */
  login: profileLoginSchema.default(IDLE_PROFILE_LOGIN),
});
export type ProfileSummary = z.infer<typeof profileSummarySchema>;

// =====================================================================================
// 5.2 Settings (`settings.json`)
// =====================================================================================

export const SETTINGS_SCHEMA_VERSION = 1;

// ---- Phase 2: notifications (ADR-109), idle sleep (ADR-105), port (ADR-111), autostart (ADR-110) ----

/** Sounds the client synthesizes with Web Audio (no files, nothing from the network). */
export const SOUND_IDS = ['chime', 'ping', 'pop', 'bell', 'alert'] as const;
export const soundIdSchema = z.enum(SOUND_IDS);
export type SoundId = z.infer<typeof soundIdSchema>;

export const notificationEventSchema = z.object({
  /** OS notification (Web Notification or native toast). false = in-app hint only. */
  toast: z.boolean(),
  /** Client sound (Web Audio). */
  sound: z.boolean(),
  soundId: soundIdSchema,
});
export type NotificationEventSettings = z.infer<typeof notificationEventSchema>;

/** Defaults per event (Plan "Benachrichtigungen"). */
export const DEFAULT_NOTIFICATION_EVENTS = {
  permission: { toast: true, sound: true, soundId: 'chime' },
  question: { toast: true, sound: true, soundId: 'chime' },
  plan: { toast: true, sound: true, soundId: 'bell' },
  done: { toast: true, sound: true, soundId: 'pop' },
  error: { toast: true, sound: true, soundId: 'alert' },
  rate_limit: { toast: true, sound: false, soundId: 'alert' },
  message: { toast: true, sound: true, soundId: 'ping' },
} as const satisfies Record<NotificationKind, NotificationEventSettings>;

/** Strict form (settings.update replaces `notifications` as a whole – no partial nested patch). */
const notificationSettingsFields = {
  events: z.object({
    permission: notificationEventSchema,
    question: notificationEventSchema,
    plan: notificationEventSchema,
    done: notificationEventSchema,
    error: notificationEventSchema,
    rate_limit: notificationEventSchema,
    /** WP-130: with a default – a window of an older version sends `events` without it. */
    message: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.message),
  }),
  /** 0–1, gain of the client sounds. */
  volume: z.number().min(0).max(1),
  /** No OS notifications (web or native) and no sounds; in-app hints and "(n)" in the title stay. */
  doNotDisturb: z.boolean(),
  /** A focused, visible window shows ANOTHER session: 'in_app' hint there (A.9 default) or 'system'. */
  focusedElsewhere: z.enum(['in_app', 'system']),
  /** "Done" for a focused window only after turns of at least this many seconds (B: 20–30 s). */
  doneMinSeconds: z.number().int().min(0).max(600),
  /** HKCU protocol handler `parallax:` – a click on a native toast opens the session (A.9, opt-in). */
  openOnClick: z.boolean(),
  /**
   * WP-110 (F6): muted projects – no toasts and no sounds for their sessions (status, counters and
   * in-app hints stay). A project is the sidebar group: `worktree?.repoRoot ?? cwd` of an entry, as an
   * exact string. A patch replaces the whole `notifications` object – send the list (missing = []).
   */
  mutedProjects: z
    .array(z.string().min(1).max(LIMITS.pathChars))
    .max(LIMITS.projectsMax)
    .readonly()
    .default([]),
};
export const notificationSettingsPatchSchema = z.object(notificationSettingsFields);

export const DEFAULT_NOTIFICATION_SETTINGS = {
  events: DEFAULT_NOTIFICATION_EVENTS,
  volume: 0.6,
  doNotDisturb: false,
  focusedElsewhere: 'in_app',
  doneMinSeconds: 20,
  openOnClick: false,
  mutedProjects: [],
} as const satisfies z.infer<typeof notificationSettingsPatchSchema>;

/** Persisted form: every field with a default (a missing field loads without migration). */
export const notificationSettingsSchema = z.object({
  events: z
    .object({
      permission: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.permission),
      question: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.question),
      plan: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.plan),
      done: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.done),
      error: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.error),
      rate_limit: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.rate_limit),
      message: notificationEventSchema.default(DEFAULT_NOTIFICATION_EVENTS.message),
    })
    .default(DEFAULT_NOTIFICATION_EVENTS),
  volume: notificationSettingsFields.volume.default(DEFAULT_NOTIFICATION_SETTINGS.volume),
  doNotDisturb: z.boolean().default(false),
  focusedElsewhere: notificationSettingsFields.focusedElsewhere.default('in_app'),
  doneMinSeconds: notificationSettingsFields.doneMinSeconds.default(
    DEFAULT_NOTIFICATION_SETTINGS.doneMinSeconds,
  ),
  openOnClick: z.boolean().default(false),
  mutedProjects: notificationSettingsFields.mutedProjects,
});
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

/** Leerlauf-Schlaf (ADR-105): the engine closes an idle process after `minutes` (canSleep rules). */
export const idleSleepSchema = z.object({
  enabled: z.boolean(),
  minutes: z.number().int().min(5).max(1440),
});
export const DEFAULT_IDLE_SLEEP = { enabled: true, minutes: 30 } as const satisfies z.infer<
  typeof idleSleepSchema
>;

/** Autostart shortcut (ADR-110; only on the productive server, HostState.systemIntegration). */
export const autostartSchema = z.object({
  enabled: z.boolean(),
  /** At logon also open an app window (else only the server; native toasts still work). */
  openWindow: z.boolean(),
});
export const DEFAULT_AUTOSTART = { enabled: false, openWindow: true } as const satisfies z.infer<
  typeof autostartSchema
>;

/** Port of the productive server without flag, env or setting (ADR-111; server and settings page). */
export const DEFAULT_PORT = 4711;

/** null = `DEFAULT_PORT`; takes effect after a server restart (ADR-111). */
export const portSettingSchema = z.number().int().min(1024).max(65535).nullable();

// ---- Editor for "Open in editor" (Phase 3, ADR-144; WP-30 F1) ----

/**
 * Editor presets. Windows: Notepad++, VS Code; Linux (102e, WP-100 §5.6): VS Code, VSCodium, Zed,
 * Sublime Text, Kate, GNOME Text Editor, gedit – each found on `PATH` (`files/editors.ts`). `custom`
 * and `system` (the default program) on both. Which ones a host offers: `editorPresetsFor`.
 */
export const EDITOR_PRESETS = [
  'notepadpp',
  'vscode',
  'custom',
  'system',
  'vscodium',
  'zed',
  'sublime',
  'kate',
  'gnome_text_editor',
  'gedit',
] as const;
export const editorPresetSchema = z.enum(EDITOR_PRESETS);
export type EditorPreset = z.infer<typeof editorPresetSchema>;

/** Presets with a detected program and fixed arguments (everything but `custom` and `system`). */
export type EditorProgramPreset = Exclude<EditorPreset, 'custom' | 'system'>;

/** Argument templates of the presets; placeholders {file} {line} {col} (a missing line/col is 1). */
export const EDITOR_PRESET_ARGS = {
  notepadpp: ['-n{line}', '-c{col}', '{file}'],
  vscode: ['--goto', '{file}:{line}:{col}'],
  vscodium: ['--goto', '{file}:{line}:{col}'],
  zed: ['{file}:{line}:{col}'],
  sublime: ['{file}:{line}:{col}'],
  kate: ['--line', '{line}', '--column', '{col}', '{file}'],
  // GNOME Text Editor documents no line argument: the file only.
  gnome_text_editor: ['{file}'],
  gedit: ['+{line}:{col}', '{file}'],
} as const satisfies Record<EditorProgramPreset, readonly string[]>;

const WINDOWS_EDITOR_PRESETS = ['notepadpp', 'vscode', 'custom', 'system'] as const;
const POSIX_EDITOR_PRESETS = [
  'vscode',
  'vscodium',
  'zed',
  'sublime',
  'kate',
  'gnome_text_editor',
  'gedit',
  'custom',
  'system',
] as const;

/** 102e: the presets a host of this path flavor offers, in display order. */
export function editorPresetsFor(flavor: PathFlavor): readonly EditorPreset[] {
  return flavor === 'win32' ? WINDOWS_EDITOR_PRESETS : POSIX_EDITOR_PRESETS;
}

/**
 * Never accepted as editor executable (base name, case-insensitive): shells, script hosts, LOLBins –
 * and GUI programs that execute or import the file they are given (R5-03: help files with script,
 * installers, snap-ins, `.reg` imports, control panel items, diagnostics packages, ISE).
 */
export const EDITOR_BLOCKED_EXECUTABLES = [
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'wscript.exe',
  'cscript.exe',
  'mshta.exe',
  'rundll32.exe',
  'regsvr32.exe',
  'conhost.exe',
  'wsl.exe',
  'bash.exe',
  'explorer.exe',
  'hh.exe',
  'msiexec.exe',
  'mmc.exe',
  'regedit.exe',
  'control.exe',
  'msdt.exe',
  'powershell_ise.exe',
] as const;

/**
 * "Open with default program" (`explorer.exe <file>`) only for these extensions (C.10, ADR-144);
 * `html`/`htm` since WP-130 (ADR-273, decision of the user): the page opens in the default browser.
 */
export const DEFAULT_PROGRAM_EXTENSIONS = [
  'txt',
  'md',
  'markdown',
  'json',
  'log',
  'csv',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'pdf',
  'html',
  'htm',
] as const;

/**
 * Linux counterpart of `EDITOR_BLOCKED_EXECUTABLES` (WP-102, base name, case-insensitive, a trailing
 * version like `python3.12` ignored, and – security review WP-109 – the part before the first `-`, `.`
 * or digit, like `perl5.38-x86_64-linux-gnu`): shells, interpreters, wrappers that run another program,
 * terminal emulators and openers that hand the file to whatever program the desktop picks. The server
 * also checks the target of a link (`spawnGui`).
 */
export const EDITOR_BLOCKED_POSIX_EXECUTABLES = [
  // shells
  'sh',
  'bash',
  'dash',
  'zsh',
  'fish',
  'ksh',
  'mksh',
  'csh',
  'tcsh',
  'pwsh',
  'busybox',
  'rbash',
  // interpreters
  'python',
  'pypy',
  'java',
  'gjs',
  'cjs',
  'perl',
  'ruby',
  'node',
  'nodejs',
  'deno',
  'bun',
  'php',
  'lua',
  'tclsh',
  'wish',
  'awk',
  'gawk',
  'mawk',
  'nawk',
  // wrappers that run another program
  'env',
  'sudo',
  'su',
  'doas',
  'pkexec',
  'runuser',
  'setsid',
  'nohup',
  'nice',
  'timeout',
  'xargs',
  'script',
  'ssh',
  'systemd-run',
  'flatpak',
  'snap',
  'unshare',
  'flock',
  'stdbuf',
  'chroot',
  'firejail',
  'bwrap',
  'dbus-launch',
  'dbus-run-session',
  'gtk-launch',
  // terminal emulators
  'x-terminal-emulator',
  'gnome-terminal',
  'kgx',
  'ptyxis',
  'konsole',
  'xterm',
  'xfce4-terminal',
  'mate-terminal',
  'lxterminal',
  'tilix',
  'terminator',
  'kitty',
  'alacritty',
  'wezterm',
  'foot',
  'urxvt',
  'rxvt',
  'xdg-terminal-exec',
  // openers
  'xdg-open',
  'gio',
  'gnome-open',
  'kde-open',
  'kde-open5',
  'exo-open',
] as const;

/** The server checks the requested AND the resolved path (ADR-144); `rules` = those of the host. */
export function isDefaultProgramAllowed(path: string, rules: PathRules = WIN32_PATHS): boolean {
  return (DEFAULT_PROGRAM_EXTENSIONS as readonly string[]).includes(rules.extension(path));
}

export type EditorExecutableIssue = 'path' | 'not_exe' | 'blocked';

/**
 * Why an editor executable is not acceptable, or null. Windows: absolute `.exe`, not on the block list.
 * POSIX (WP-102): absolute and safe, not on the POSIX block list. `rules` = those of the host.
 */
export function editorExecutableIssue(
  executable: string,
  rules: PathRules = WIN32_PATHS,
): EditorExecutableIssue | null {
  if (!rules.isSafe(executable)) return 'path';
  const base = rules.baseName(executable).toLowerCase();
  if (rules.flavor === 'win32') {
    if (!/\.exe$/i.test(executable)) return 'not_exe';
    return (EDITOR_BLOCKED_EXECUTABLES as readonly string[]).includes(base) ? 'blocked' : null;
  }
  const unversioned = base.replace(/[\d.]+$/, '');
  const stem = base.replace(/[-.\d].*$/, '');
  const blocked = EDITOR_BLOCKED_POSIX_EXECUTABLES as readonly string[];
  return [base, unversioned, stem].some((name) => blocked.includes(name)) ? 'blocked' : null;
}

export const editorSettingsSchema = z
  .object({
    preset: editorPresetSchema,
    /** notepadpp/vscode: optional override of the detected exe; custom: required; system: ignored. */
    executable: z.string().min(1).max(LIMITS.pathChars).nullable(),
    /** custom only: one argument per element; at least one contains {file}. */
    args: z.array(z.string().min(1).max(LIMITS.profileArgChars)).max(LIMITS.editorArgsMax),
  })
  .superRefine((editor, ctx) => {
    if (editor.executable !== null) {
      // Shared by both kinds of host: the rules of the path's own shape; the host checks again with its
      // rules when saving (`settings.update`) and the UI with the rules of the host it edits (WP-102).
      const rules = pathRules(pathFlavorOfShape(editor.executable));
      const issue = editorExecutableIssue(editor.executable, rules);
      if (issue !== null) ctx.addIssue({ code: 'custom', path: ['executable'], message: issue });
    }
    if (editor.preset === 'custom') {
      if (editor.executable === null) {
        ctx.addIssue({ code: 'custom', path: ['executable'], message: 'required' });
      }
      if (!editor.args.some((arg) => arg.includes('{file}'))) {
        ctx.addIssue({ code: 'custom', path: ['args'], message: 'file_placeholder' });
      }
    }
  });
export type EditorSettings = z.infer<typeof editorSettingsSchema>;

/** Notepad++ (Plan "Dateien", WP-30 F1), detected exe, no custom arguments. */
export function defaultEditorSettings(): EditorSettings {
  return { preset: 'notepadpp', executable: null, args: [] };
}

// ---- Shell in the project folder (WP-97, ADR-238) ----

/** Shells on Windows (WP-97): cmd, Windows PowerShell 5.1, Git Bash. */
export const WINDOWS_SHELL_KINDS = ['cmd', 'powershell', 'gitbash'] as const;
/**
 * Shells on Linux (WP-102, WP-100 §5.4): `login` = the user's login shell (`$SHELL`, else the
 * passwd entry), plus bash, zsh, fish and PowerShell 7 (`pwsh`) where installed (`shell.detect`).
 */
export const POSIX_SHELL_KINDS = ['login', 'bash', 'zsh', 'fish', 'pwsh'] as const;
/** Every shell kind on the wire ("Open shell in folder", WP-97; embedded terminal, WP-99). */
export const SHELL_KINDS = [...WINDOWS_SHELL_KINDS, ...POSIX_SHELL_KINDS] as const;
export const shellKindSchema = z.enum(SHELL_KINDS);
export type ShellKind = z.infer<typeof shellKindSchema>;

/** The shell kinds a host of this flavor can offer (the installed ones come from `shell.detect`). */
export function shellKindsFor(flavor: PathFlavor): readonly ShellKind[] {
  return flavor === 'win32' ? WINDOWS_SHELL_KINDS : POSIX_SHELL_KINDS;
}

/** Default shell of a fresh host of this flavor (the settings default `cmd` is replaced on Linux). */
export function defaultShellFor(flavor: PathFlavor): ShellKind {
  return flavor === 'win32' ? 'cmd' : 'login';
}

/**
 * Window of Git Bash: `mintty` = `git-bash.exe` (like the Start menu shortcut "Git Bash"),
 * `terminal` = `bin\bash.exe` in the default terminal of Windows (Windows Terminal or the console host).
 */
export const GIT_BASH_WINDOWS = ['mintty', 'terminal'] as const;
export const gitBashWindowSchema = z.enum(GIT_BASH_WINDOWS);
export type GitBashWindow = z.infer<typeof gitBashWindowSchema>;

/** Settings "Console" (WP-97): a patch replaces the whole object – send every field. */
export const consoleSettingsSchema = z.object({
  defaultShell: shellKindSchema,
  gitBashWindow: gitBashWindowSchema,
  /**
   * Folder of Git for Windows (holds `git-bash.exe`); null = detected (shell.detect). Windows only:
   * stays Windows-strict, a Linux host keeps it null (WP-102).
   */
  gitDir: z
    .string()
    .min(1)
    .max(LIMITS.pathChars)
    .refine((value) => isSafeWindowsPath(value), 'path')
    .nullable(),
  /**
   * 102e: terminal emulator for the shell window and the external console on Linux (absolute path,
   * e.g. `/usr/bin/kitty`); null = detected (`xdg-terminal-exec`, `x-terminal-emulator`, known ones).
   * Checked by the rules of its own shape like the editor, but without the block list (terminal
   * emulators are exactly what is meant); the host checks again with its rules. Windows ignores it.
   */
  terminalEmulator: z
    .string()
    .min(1)
    .max(LIMITS.pathChars)
    .refine((value) => pathRules(pathFlavorOfShape(value)).isSafe(value), 'path')
    .nullable()
    .default(null),
});
export type ConsoleSettings = z.infer<typeof consoleSettingsSchema>;
export const DEFAULT_CONSOLE_SETTINGS = {
  defaultShell: 'cmd',
  gitBashWindow: 'mintty',
  gitDir: null,
  terminalEmulator: null,
} as const satisfies ConsoleSettings;

// ---- Remote Control (WP-64) ----

/**
 * Remote Control for NEW sessions: `follow_claude` = like `remoteControlAtStartup` in the user's
 * Claude settings (read after the first `init`, `HostState.remoteControlDefault`), `on`, `off`.
 * Existing sessions keep their own wish (`Entry.remoteControlWanted`).
 */
export const REMOTE_CONTROL_NEW_SESSIONS = ['follow_claude', 'on', 'off'] as const;
export const remoteControlNewSessionsSchema = z.enum(REMOTE_CONTROL_NEW_SESSIONS);
export type RemoteControlNewSessions = z.infer<typeof remoteControlNewSessionsSchema>;

export const remoteControlSettingsSchema = z.object({ newSessions: remoteControlNewSessionsSchema });
export type RemoteControlSettings = z.infer<typeof remoteControlSettingsSchema>;
export const DEFAULT_REMOTE_CONTROL_SETTINGS = { newSessions: 'follow_claude' } as const satisfies z.infer<
  typeof remoteControlSettingsSchema
>;

/**
 * A session link of the bridge (`session_url`): only `https://claude.ai/…` (or a subdomain) – the
 * UI opens nothing else, the server drops anything else (WP-64).
 */
export function isClaudeSessionUrl(value: string): boolean {
  return value.length <= 2000 && /^https:\/\/(?:[a-z0-9-]+\.)*claude\.ai(?:[/?#]\S*)?$/i.test(value);
}

export const claudeSessionUrlSchema = z
  .string()
  .refine(isClaudeSessionUrl, { error: 'not a claude.ai link' });

/**
 * WP-65 (1.6b): an absolute `http:`/`https:` URL (with a host) – the only links Parallax opens in the
 * default browser (`link.open`). Checked again by the server before anything starts.
 */
export function isHttpUrl(value: string): boolean {
  return value.length <= HTTP_URL_CHARS && HTTP_URL.test(value);
}

const HTTP_URL_CHARS = 4000;
/** Scheme, a host (no user info, no backslash), then path/query/fragment – no whitespace anywhere. */
const HTTP_URL = /^https?:\/\/[^\s/\\?#@]+(?:[/?#]\S*)?$/i;

export const httpUrlSchema = z.string().refine(isHttpUrl, { error: 'not an http(s) link' });

/** WP-65 (1.6): transcript view – `compact` groups the work steps (WP-63), `all` shows every step. */
export const TRANSCRIPT_VIEWS = ['compact', 'all'] as const;
export const transcriptViewSchema = z.enum(TRANSCRIPT_VIEWS);
export type TranscriptView = z.infer<typeof transcriptViewSchema>;

/**
 * WP-69 (1.3): which hook runs the transcript shows – `all` (every run; successful ones are work
 * steps), `failed` (default: only runs that did not succeed, blocking ones included) or `off` (none;
 * failed SessionStart/Setup hooks stay visible – start problems are never hidden).
 */
export const HOOK_DISPLAYS = ['all', 'failed', 'off'] as const;
export const hookDisplaySchema = z.enum(HOOK_DISPLAYS);
export type HookDisplay = z.infer<typeof hookDisplaySchema>;

/**
 * WP-92 (ADR-233): zoom of every window in percent – the root font size of the web UI (rem), the
 * steps Chrome offers between 50 and 200 %. Ctrl+wheel and Ctrl+Plus/Minus move one step, Ctrl+0
 * goes back to 100. Values between two steps are allowed (they snap to a step on the next move).
 */
export const ZOOM_LEVELS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;
export const DEFAULT_ZOOM = 100;
export const MIN_ZOOM = 50;
export const MAX_ZOOM = 200;
export const zoomSchema = z.number().int().min(MIN_ZOOM).max(MAX_ZOOM);

/**
 * WP-87: npm registry for the Agent SDK of an update (e.g. a company mirror): https only (http only on
 * 127.0.0.1/localhost, a local test registry), no credentials in the URL – they stay in `~/.npmrc`
 * (auth for exactly that host, install/npmrc.ts), never in settings.json.
 */
const NPM_REGISTRY_URL =
  /^(?:https:\/\/[^/?#@\s]+|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?)(?:[/?#]\S*)?$/iu;
export const npmRegistryUrlSchema = z
  .string()
  .trim()
  .pipe(
    z
      .url()
      .max(2048)
      .refine((value) => NPM_REGISTRY_URL.test(value), 'https URL without credentials'),
  );

/**
 * WP-87: `check` – look for new releases (start + every 12 h, only in a package; "Check now" works
 * anyway); `registry` – where updates fetch the Agent SDK, null = the npm configuration (`~/.npmrc`,
 * `NPM_CONFIG_REGISTRY`). Send both fields on every update (a missing `registry` means null).
 */
export const updateSettingsSchema = z.object({
  check: z.boolean(),
  registry: npmRegistryUrlSchema.nullable().default(null),
});
export const DEFAULT_UPDATE_SETTINGS = { check: true, registry: null } as const satisfies z.infer<
  typeof updateSettingsSchema
>;

// ---- Projects (WP-110, F2/F3; ADR-250, ADR-251) ----

/**
 * Settings of one project (a git repository) on this host – optional: empty commands and both
 * switches off change nothing. The commands come only from the user (never from the repository);
 * they run visibly in a terminal tab of the session (ADR-251). Every field has a default, so a
 * project written by an older build loads; send every field anyway (an entry is replaced whole).
 */
export const projectSettingsSchema = z.object({
  /** Runs after a new worktree was created (`<shell> … <setup>`); '' = nothing. */
  setup: z.string().max(LIMITS.projectCommandChars).default(''),
  /** Runs before a worktree is deleted; '' = nothing. */
  teardown: z.string().max(LIMITS.projectCommandChars).default(''),
  /** Shell for both commands; null = `settings.console.defaultShell`. */
  shell: shellKindSchema.nullable().default(null),
  /** Give every new worktree a block of 10 ports (`PARALLAX_WORKTREE_PORT`, ADR-251). */
  ports: z.boolean().default(false),
  /** "In its own worktree" is preselected in "New session" for this project. */
  worktreeDefault: z.boolean().default(false),
});
export type ProjectSettings = z.infer<typeof projectSettingsSchema>;
export const DEFAULT_PROJECT_SETTINGS = {
  setup: '',
  teardown: '',
  shell: null,
  ports: false,
  worktreeDefault: false,
} as const satisfies ProjectSettings;

/**
 * Key = the repository root as the git service reports it (`GitStatus.root`, `worktree.list`
 * `repoRoot`; the host's spelling), compared as an exact string – like `cwd` (never normalized).
 */
export const projectSettingsMapSchema = z
  .record(z.string().min(1).max(LIMITS.pathChars), projectSettingsSchema)
  .refine((projects) => Object.keys(projects).length <= LIMITS.projectsMax, 'too many projects');
export type ProjectSettingsMap = z.infer<typeof projectSettingsMapSchema>;

// ---- Favorites (WP-119, ADR-258) ----

/** Slug of a favorite's symbol; unknown ones (written by another version) show as the folder symbol. */
export const favoriteSymbolSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(40);
/** Symbol of a favorite without a choice, and of one this build does not know. */
export const DEFAULT_FAVORITE_SYMBOL = 'folder';

/**
 * A favorite folder of this host (ADR-258): one click starts a session there, its symbol and color mark
 * the folder wherever the UI names it. A list of its own, not part of `settings.projects`: the order
 * counts (bar, Alt+Shift+1…9), a favorite need not be a git repository, and an older controlling
 * computer that saves `projects` must not drop it. The server only stores it. Every field but the path
 * has a default; send every field anyway (the list is replaced whole).
 */
export const favoriteSchema = z.object({
  /** The folder exactly as a session there gets it as `cwd`; compared by the host's path rules. */
  path: z.string().min(1).max(LIMITS.pathChars),
  /** Short name; '' = the folder's name. */
  name: z.string().max(LIMITS.favoriteNameChars).default(''),
  symbol: favoriteSymbolSchema.default(DEFAULT_FAVORITE_SYMBOL),
  /** One or two letters shown instead of the symbol; '' = the symbol. */
  text: z.string().max(LIMITS.favoriteTextChars).default(''),
  color: profileColorSchema.default('blue'),
  /** Profile of sessions started from here; null (or a deleted one) = the default profile. */
  profileId: profileIdSchema.nullable().default(null),
  /**
   * WP-128 (ADR-269): a picture of its own instead of symbol and letters – a blob on the folder's
   * computer (uploaded like an image attachment, already scaled by the UI); null = symbol or letters.
   * A blob that is missing there shows the symbol.
   */
  image: blobIdSchema.nullable().default(null),
});
export type Favorite = z.infer<typeof favoriteSchema>;
/** In display order; a second spelling of the same folder is ignored by the UI (the first one wins). */
export const favoritesSchema = z.array(favoriteSchema).max(LIMITS.favoritesMax).readonly();
export type Favorites = z.infer<typeof favoritesSchema>;

/**
 * WP-128 (ADR-269): the look of a folder that is no favorite – name, symbol or letters or picture and
 * color, shown wherever the UI names the folder, but no tile in the bar, no shortcut, no quick start.
 * A list of its own (not a flag of the favorites): an older version keeps its favorites valid and only
 * forgets these. A folder that is a favorite too shows the favorite.
 */
export const folderIconSchema = favoriteSchema.omit({ profileId: true });
export type FolderIcon = z.infer<typeof folderIconSchema>;
/** In no particular order; a second spelling of the same folder is ignored by the UI. */
export const folderIconsSchema = z.array(folderIconSchema).max(LIMITS.folderIconsMax).readonly();
export type FolderIcons = z.infer<typeof folderIconsSchema>;

/**
 * WP-163: own names of sign-ins in the limit display, keyed by the account key of the web
 * (`id:<accountId>` or `dir:<hostId>:<config folder>`); a patch replaces the map.
 */
export const accountNamesSchema = z
  .record(z.string().min(1).max(LIMITS.accountKeyChars), z.string().trim().min(1).max(LIMITS.accountNameChars))
  .refine((names) => Object.keys(names).length <= LIMITS.accountNamesMax, 'too many account names');
export type AccountNames = z.infer<typeof accountNamesSchema>;

/**
 * WP-164 (ADR-325): a project hidden while presenting – its computer as this computer sees it
 * (`local` = this one, else the id of a computer in its host list) and its path, the exact string of
 * its sidebar group (`worktree?.repoRoot ?? cwd`); compared by the path rules of that computer.
 */
export const hiddenProjectSchema = z.object({
  hostId: hostIdSchema,
  path: z.string().min(1).max(LIMITS.pathChars),
});
export type HiddenProject = z.infer<typeof hiddenProjectSchema>;

/**
 * WP-164 (ADR-325): presentation mode of this computer's windows. While `active`, the sessions of
 * the `hiddenProjects` (of any computer) are left out of every list of the UI, and this computer's
 * toasts name no hidden project. A patch replaces the whole object.
 */
export const presentationSettingsSchema = z.object({
  active: z.boolean().default(false),
  hiddenProjects: z.array(hiddenProjectSchema).max(LIMITS.projectsMax).readonly().default([]),
});
export type PresentationSettings = z.infer<typeof presentationSettingsSchema>;
export const DEFAULT_PRESENTATION_SETTINGS: PresentationSettings = { active: false, hiddenProjects: [] };

/**
 * Long edge of a stored folder picture (WP-128; 256 since WP-146: sharp at every zoom and pixel ratio).
 * The UI (`web/lib/folder-image.ts`) and `parallax setup` (`server/setup/picture.ts`) scale to it.
 */
export const FOLDER_IMAGE_EDGE_PX = 256;
/** At most this many bytes per stored picture (a 256-px RGBA PNG fits even uncompressed). */
export const FOLDER_IMAGE_MAX_BYTES = 512 * 1024;
/** Picture files above this size are not even decoded (memory of a giant photo) – UI and `parallax setup`. */
export const FOLDER_IMAGE_INPUT_MAX_BYTES = 25 * 1024 * 1024;

/**
 * The size a folder picture is stored at (WP-128, shared since WP-146): a larger one shrinks to the long
 * edge `maxEdge`, aspect ratio kept; a small icon (a 16-px favicon) is enlarged by a whole factor with
 * hard edges (`pixelated`), so it stays sharp in a tile on a high-density screen.
 */
export function folderImageSize(
  natural: { width: number; height: number },
  maxEdge: number = FOLDER_IMAGE_EDGE_PX,
): { size: { width: number; height: number }; pixelated: boolean } {
  const longEdge = Math.max(natural.width, natural.height);
  const factor = Math.floor(maxEdge / Math.max(1, longEdge));
  if (factor >= 2) {
    return { size: { width: natural.width * factor, height: natural.height * factor }, pixelated: true };
  }
  if (longEdge <= maxEdge)
    return { size: { width: natural.width, height: natural.height }, pixelated: false };
  const scale = maxEdge / longEdge;
  return {
    size: {
      width: Math.max(1, Math.round(natural.width * scale)),
      height: Math.max(1, Math.round(natural.height * scale)),
    },
    pixelated: false,
  };
}

/** Fields without defaults: the base of the patch schema (a patch must never inject defaults). */
const settingsFields = {
  language: languageSchema,
  theme: themeSchema,
  notifications: notificationSettingsPatchSchema,
  idleSleep: idleSleepSchema,
  /** SDK `promptSuggestions` (one extra request per turn; ADR-117, default on ADR-310) – from the next process start. */
  promptSuggestions: z.boolean(),
  /**
   * WP-159 (ADR-311): find "questions in text" in Claude's answers (status, card, marks, send guard).
   * Off clears the lists; on detects again per entry the next time it loads.
   */
  textQuestionDetection: z.boolean(),
  port: portSettingSchema,
  autostart: autostartSchema,
  /** Phase 3 (ADR-144): takes effect at the next `file.open`. */
  editor: editorSettingsSchema,
  /** WP-64: Remote Control for new sessions (existing ones keep their own wish). */
  remoteControl: remoteControlSettingsSchema,
  /** WP-65: transcript view of every window (was localStorage `parallax.transcript.view`, WP-63). */
  transcriptView: transcriptViewSchema,
  /** WP-69: hook runs in the transcript of every window. */
  hookDisplay: hookDisplaySchema,
  /** WP-87: automatic update check; a patch replaces the whole object. */
  updates: updateSettingsSchema,
  /** WP-92: zoom of every window in percent (ZOOM_LEVELS). */
  zoom: zoomSchema,
  /** WP-97: "Open shell in folder" – default shell, window of Git Bash, Git folder. */
  console: consoleSettingsSchema,
  /** WP-110: settings per project (setup/teardown, ports, worktree default); a patch replaces the map. */
  projects: projectSettingsMapSchema,
  /** WP-119: favorite folders in display order; a patch replaces the list. */
  favorites: favoritesSchema,
  /** WP-128: looks of folders that are no favorites; a patch replaces the list. */
  folderIcons: folderIconsSchema,
  /** WP-163: own names of sign-ins in the limit display; a patch replaces the map. */
  accountNames: accountNamesSchema,
  /** WP-164: presentation mode and the projects it hides; a patch replaces the whole object. */
  presentation: presentationSettingsSchema,
};

export const settingsSchema = z.object({
  language: settingsFields.language.default('en'),
  theme: settingsFields.theme.default('dark'),
  notifications: notificationSettingsSchema.default(DEFAULT_NOTIFICATION_SETTINGS),
  idleSleep: idleSleepSchema.default(DEFAULT_IDLE_SLEEP),
  promptSuggestions: z.boolean().default(true),
  textQuestionDetection: z.boolean().default(true),
  port: portSettingSchema.default(null),
  autostart: autostartSchema.default(DEFAULT_AUTOSTART),
  editor: editorSettingsSchema.default(defaultEditorSettings),
  remoteControl: remoteControlSettingsSchema.default(DEFAULT_REMOTE_CONTROL_SETTINGS),
  transcriptView: transcriptViewSchema.default('compact'),
  hookDisplay: hookDisplaySchema.default('failed'),
  updates: updateSettingsSchema.default(DEFAULT_UPDATE_SETTINGS),
  zoom: settingsFields.zoom.default(DEFAULT_ZOOM),
  console: consoleSettingsSchema.default(DEFAULT_CONSOLE_SETTINGS),
  projects: projectSettingsMapSchema.default(() => ({})),
  favorites: favoritesSchema.default(() => []),
  folderIcons: folderIconsSchema.default(() => []),
  accountNames: accountNamesSchema.default(() => ({})),
  presentation: presentationSettingsSchema.default(() => ({ active: false, hiddenProjects: [] })),
});
export type Settings = z.infer<typeof settingsSchema>;

/**
 * `settings.update` patch: only the given TOP-LEVEL fields change, each replaced as a whole (nested
 * objects too, no defaults applied).
 */
export const settingsPatchSchema = z.object(settingsFields).partial();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const settingsFileSchema = z.object({
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  settings: settingsSchema,
});
export type SettingsFile = z.infer<typeof settingsFileSchema>;

// =====================================================================================
// 5.8b Several computers (WP-75/76, docs/wp/WP-76.md §C; ADR-205 … 211, 224 … 226)
// =====================================================================================

/**
 * `off` (default) – `share`: this computer can be controlled by exactly one other computer –
 * `control`: this computer controls others. Exclusive (ADR-224): the server refuses a switch between
 * `share` and `control` while the old role still has a coupling (REMOTE_ROLE_CONFLICT).
 */
export const MULTI_HOST_ROLES = ['off', 'share', 'control'] as const;
export const multiHostRoleSchema = z.enum(MULTI_HOST_ROLES);
export type MultiHostRole = z.infer<typeof multiHostRoleSchema>;

/** Default TCP port of the remote-access listener of a sharing computer. */
export const REMOTE_ACCESS_DEFAULT_PORT = 4713;

/**
 * `PARALLAX_HOME/multi-host.json` (not part of settings.json: only `multiHost.configure` changes it,
 * never `settings.update`). `port`/`bindAddress` only matter for `share`; `0.0.0.0` = every IPv4
 * address of this computer.
 */
export const multiHostConfigSchema = z.object({
  role: multiHostRoleSchema.default('off'),
  port: z.number().int().min(1024).max(65535).default(REMOTE_ACCESS_DEFAULT_PORT),
  bindAddress: z.ipv4().default('0.0.0.0'),
});
export type MultiHostConfig = z.infer<typeof multiHostConfigSchema>;
export const DEFAULT_MULTI_HOST_CONFIG: MultiHostConfig = multiHostConfigSchema.parse({});

export const MULTI_HOST_SCHEMA_VERSION = 1;
export const multiHostFileSchema = z.object({
  schemaVersion: z.literal(MULTI_HOST_SCHEMA_VERSION),
  config: multiHostConfigSchema,
});
export type MultiHostFile = z.infer<typeof multiHostFileSchema>;

/** Colors of computers (badge, group header); the web maps them to design tokens. */
export const HOST_COLORS = ['blue', 'green', 'amber', 'violet', 'rose', 'teal', 'orange', 'slate'] as const;
export const hostColorSchema = z.enum(HOST_COLORS);
export type HostColor = z.infer<typeof hostColorSchema>;

/** Host id of another computer (the client-side `hostId` of its sessions); never `local`. */
export const remoteHostIdSchema = hostIdSchema.refine((id) => id !== LOCAL_HOST_ID, { error: 'reserved' });

/** Display name of a computer (user input; also the unverified name in a pairing request). */
export const hostNameSchema = z.string().trim().min(1).max(LIMITS.hostNameChars);
/** Computer name, IPv4 or IPv6 as typed – no scheme, no port, no path, no whitespace. */
export const hostAddressSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.hostAddressChars)
  .regex(/^[A-Za-z0-9.:%[\]-]+$/u);
export const remotePortSchema = z.number().int().min(1).max(65535);

/** SHA-384 over the SPKI DER of a public key (WP-76 §B.4), lower-case hex. */
export const keyPinSchema = z.string().regex(/^[0-9a-f]{96}$/u);
/** A DER certificate, base64 (ML-DSA-87 certificates are ~7.4 KB). */
export const certificateDerSchema = z
  .string()
  .max(20_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/u);
/** A DPAPI ciphertext (WP-76 §B.5), base64 – never the plaintext. */
export const protectedSecretSchema = z
  .string()
  .max(100_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/u);

// ---- controlling computer ----

export const REMOTE_HOST_STATUSES = [
  'connecting',
  'connected',
  'unreachable',
  'incompatible',
  'revoked',
] as const;
export const remoteHostStatusSchema = z.enum(REMOTE_HOST_STATUSES);
export type RemoteHostStatus = z.infer<typeof remoteHostStatusSchema>;

/**
 * WP-120 (WP-76 §B.15.5): a process of the controlling computer, `id` = base64url(SHA-384(s)) of its
 * random secret `s` (which never leaves its memory except in the requests themselves).
 */
export const remoteInstanceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{64}$/u);
export type RemoteInstanceId = z.infer<typeof remoteInstanceIdSchema>;
export const remoteInstanceSchema = z.object({
  id: remoteInstanceIdSchema,
  firstAt: isoDateTimeSchema,
  lastAt: isoDateTimeSchema,
  /** Address of its last contact. */
  address: z.string().max(64),
});
export type RemoteInstance = z.infer<typeof remoteInstanceSchema>;

/** WP-120: the controlling computer was seen from another address (nothing is blocked). */
export const remoteAddressChangeSchema = z.object({
  at: isoDateTimeSchema,
  from: z.string().max(64),
  to: z.string().max(64),
});
export type RemoteAddressChange = z.infer<typeof remoteAddressChangeSchema>;

/**
 * WP-120 (WP-76 §B.15.7): what the controlling computer shows until it is confirmed
 * (`hosts.dismissNotice`). `misuse` = the other computer ended the coupling because of misuse;
 * `foreign_instance` = this computer found a process there that was not its own; `expired` = lifetime
 * over; `address_changed` = the other computer sees this one from a new address.
 */
export const REMOTE_HOST_NOTICE_KINDS = ['misuse', 'foreign_instance', 'expired', 'address_changed'] as const;
export const remoteHostNoticeSchema = z.object({
  kind: z.enum(REMOTE_HOST_NOTICE_KINDS),
  at: isoDateTimeSchema,
  /** Address of the foreign process resp. the new address of this computer; null = unknown. */
  address: z.string().max(64).nullable(),
});
export type RemoteHostNotice = z.infer<typeof remoteHostNoticeSchema>;

/** `HostState.remoteHosts[]` of a controlling computer (never keys, pins or certificates). */
export const remoteHostSchema = z.object({
  /** Client-side host id of its sessions (`hostId:entryId`); never `local`. */
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  color: hostColorSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  status: remoteHostStatusSchema,
  /** Parallax version of the other computer (last health answer); null = not known yet. */
  appVersion: z.string().max(64).nullable(),
  protocolVersion: z.number().int().positive().nullable(),
  lastError: errorPayloadSchema.nullable(),
  lastConnectedAt: isoDateTimeSchema.nullable(),
  addedAt: isoDateTimeSchema,
  /** WP-120: end of the coupling as the other computer reported it; null = not known yet. */
  couplingExpiresAt: isoDateTimeSchema.nullable().default(null),
  notice: remoteHostNoticeSchema.nullable().default(null),
});
export type RemoteHost = z.infer<typeof remoteHostSchema>;

/**
 * WP-120 (WP-76 §B.15.4): a removed computer that could not be told yet (`HostState.pendingRemovals`).
 * Only `DELETE peer/self` is sent to it; at `until` the keys go here too.
 */
export const pendingRemovalSchema = z.object({
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  removedAt: isoDateTimeSchema,
  until: isoDateTimeSchema,
  lastError: errorPayloadSchema.nullable(),
});
export type PendingRemoval = z.infer<typeof pendingRemovalSchema>;

/** One computer of `PARALLAX_HOME/hosts.json`; its coupling key is a key file (`keyFileSchema`). */
export const hostRecordSchema = z.object({
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  color: hostColorSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  peerPin: keyPinSchema,
  peerCertificate: certificateDerSchema,
  /** DPAPI(kAuth) – the coupling secret of the connection proof (WP-76 §B.9), purpose `auth:<hostId>`. */
  authKey: protectedSecretSchema,
  addedAt: isoDateTimeSchema,
  lastConnectedAt: isoDateTimeSchema.nullable().default(null),
});
export type HostRecord = z.infer<typeof hostRecordSchema>;

export const HOSTS_SCHEMA_VERSION = 1;
export const hostsFileSchema = z.object({
  schemaVersion: z.literal(HOSTS_SCHEMA_VERSION),
  /** In display order (sidebar groups after this computer). */
  hosts: z.array(hostRecordSchema).max(LIMITS.hostsMax),
});
export type HostsFile = z.infer<typeof hostsFileSchema>;

/**
 * WP-120: `PARALLAX_HOME/hosts-security.json` of a controlling computer (strict, never in a backup).
 * Apart from `hosts.json`, because an older version drops unknown fields when it saves.
 */
export const HOSTS_SECURITY_SCHEMA_VERSION = 1;
export const hostSecurityRecordSchema = z.object({
  /** Pin of the own key of this coupling. */
  ownPin: keyPinSchema,
  /** False = the list of the other computer is adopted once (file lost, coupling from before WP-120). */
  baseline: z.boolean(),
  /** Own processes, oldest first; written before the first connection of that process. */
  known: z
    .array(z.object({ id: remoteInstanceIdSchema, at: isoDateTimeSchema }))
    .max(LIMITS.knownInstancesMax),
  expiresAt: isoDateTimeSchema.nullable().default(null),
  notice: remoteHostNoticeSchema.nullable().default(null),
  /** `at` of the last address change already shown. */
  addressChangeAt: isoDateTimeSchema.nullable().default(null),
});
export type HostSecurityRecord = z.infer<typeof hostSecurityRecordSchema>;

/** A pending removal with what is needed to ask for it (key file `coupling:<hostId>` stays until then). */
export const pendingRemovalRecordSchema = z.object({
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  ownPin: keyPinSchema,
  peerPin: keyPinSchema,
  peerCertificate: certificateDerSchema,
  /** Sealed kAuth, purpose `auth:<hostId>`. */
  authKey: protectedSecretSchema,
  /** `misuse` = report a copy (§B.15.5); the computer itself stays in the list as `revoked`. */
  reason: z.enum(['removed', 'misuse']).default('removed'),
  removedAt: isoDateTimeSchema,
  /** `removedAt` + LIMITS.couplingMaxDays – not the reported end, which a copy could extend. */
  until: isoDateTimeSchema,
});
export type PendingRemovalRecord = z.infer<typeof pendingRemovalRecordSchema>;

export const hostsSecurityFileSchema = z.object({
  schemaVersion: z.literal(HOSTS_SECURITY_SCHEMA_VERSION),
  /** Computers, pending removals and – for the moment – the old coupling of one that is paired again. */
  couplings: z.array(hostSecurityRecordSchema).max(LIMITS.hostsMax * 2 + 1),
  pendingRemovals: z.array(pendingRemovalRecordSchema).max(LIMITS.hostsMax),
});
export type HostsSecurityFile = z.infer<typeof hostsSecurityFileSchema>;

// ---- sharing computer ----

/**
 * Checks shown when "Share" is switched on (WP-75 §4.2); the UI translates `id` + `status`. No
 * firewall check (ADR-228): the Windows Firewall is the user's to set up, the UI only hints at it.
 */
export const REMOTE_ACCESS_CHECK_IDS = ['port', 'keys', 'keystore', 'tls', 'addresses'] as const;
export const remoteAccessCheckSchema = z.object({
  id: z.enum(REMOTE_ACCESS_CHECK_IDS),
  status: z.enum(['ok', 'warning', 'error']),
  params: paramsSchema.default({}),
});
export type RemoteAccessCheck = z.infer<typeof remoteAccessCheckSchema>;

/**
 * Level of the one coupling (WP-102, WP-76 §B.13): `control` = sessions, files, terminal (as before);
 * `manage` = also settings, profiles, updates, server, role and the coupling itself
 * (`REMOTE_MANAGE_COMMANDS`). Chosen on site when the pairing window opens; never raised remotely.
 */
export const REMOTE_PEER_LEVELS = ['control', 'manage'] as const;
export const remotePeerLevelSchema = z.enum(REMOTE_PEER_LEVELS);
export type RemotePeerLevel = z.infer<typeof remotePeerLevelSchema>;

/** The coupled controlling computer as the sharing computer shows it. */
export const remotePeerSchema = z.object({
  name: hostNameSchema,
  /** WP-102: what it may do here (default for older servers: `control`). */
  level: remotePeerLevelSchema.default('control'),
  pairedAt: isoDateTimeSchema,
  /** At least one connection of it is open. */
  connected: z.boolean(),
  connections: z.number().int().nonnegative(),
  lastSeenAt: isoDateTimeSchema.nullable(),
  lastAddress: z.string().max(64).nullable(),
  /** Parallax version it sent with its last request; null = not seen yet. */
  appVersion: z.string().max(64).nullable(),
  /** False when its version or protocol differs (it is refused until both match). */
  compatible: z.boolean(),
  /** WP-120: end of the coupling (`couplingExpiresAt`); null = an older server. */
  expiresAt: isoDateTimeSchema.nullable().default(null),
  /** WP-120: `expired` / `clock` = refused right now (§B.15.1). */
  validity: z.enum(COUPLING_VALIDITIES).default('valid'),
});
export type RemotePeer = z.infer<typeof remotePeerSchema>;

/**
 * WP-120 (WP-76 §B.15.7): shown until somebody at this computer confirms it
 * (`remoteAccess.dismissNotice`, never over remote access). `removed_remotely` = the controlling
 * computer dropped the coupling itself; a copy of it could do that, too.
 */
export const REMOTE_NOTICE_KINDS = ['misuse', 'expired', 'removed_remotely', 'address_changed'] as const;
export const REMOTE_MISUSE_REASONS = ['wrong_secret', 'two_instances', 'reported'] as const;
export type RemoteMisuseReason = (typeof REMOTE_MISUSE_REASONS)[number];
export const remoteNoticeSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(REMOTE_NOTICE_KINDS),
  at: isoDateTimeSchema,
  /** Where it came from (`address_changed`: the new address); null = unknown. */
  address: z.string().max(64).nullable(),
  /** Name of the coupled computer. */
  name: hostNameSchema.nullable(),
  /** `misuse`: REMOTE_MISUSE_REASONS; `address_changed`: the address before; else null. */
  detail: z.string().max(64).nullable(),
});
export type RemoteNotice = z.infer<typeof remoteNoticeSchema>;

/** `HostState.remoteAccess` of a sharing computer (null for the other roles). */
export const remoteAccessStateSchema = z.object({
  listening: z.boolean(),
  port: remotePortSchema.nullable(),
  /** Detected IPv4 addresses of this computer (display for the pairing). */
  addresses: z.array(z.string().max(64)).max(32),
  /** Windows computer name (display for the pairing). */
  hostName: z.string().max(LIMITS.hostAddressChars),
  checks: z.array(remoteAccessCheckSchema),
  peer: remotePeerSchema.nullable(),
  /** End of an open pairing window; the code itself only goes to the asking window (ack). */
  pairingExpiresAt: isoDateTimeSchema.nullable(),
  /** Rejected connection attempts since the log was last marked seen. */
  unseenRejected: z.number().int().nonnegative(),
  /** Why the listener is not running (REMOTE_ACCESS_FAILED, REMOTE_KEYSTORE_UNAVAILABLE …). */
  error: errorPayloadSchema.nullable(),
  /** WP-120: unconfirmed security notices, newest first. */
  notices: z.array(remoteNoticeSchema).max(LIMITS.remoteNoticesMax).default([]),
});
export type RemoteAccessState = z.infer<typeof remoteAccessStateSchema>;

/** `PARALLAX_HOME/remote/peer.json`: the one coupled computer (WP-76 §B.7 step 7). */
export const REMOTE_PEER_SCHEMA_VERSION = 1;
export const remotePeerRecordSchema = z.object({
  name: hostNameSchema,
  pin: keyPinSchema,
  certificate: certificateDerSchema,
  /** DPAPI(kAuth) – the coupling secret of the connection proof (WP-76 §B.9), purpose `auth:peer`. */
  authKey: protectedSecretSchema,
  /** WP-102: level bound to the pairing window; couplings from before WP-102 are `control`. */
  level: remotePeerLevelSchema.default('control'),
  pairedAt: isoDateTimeSchema,
  lastSeenAt: isoDateTimeSchema.nullable().default(null),
  lastAddress: z.string().max(64).nullable().default(null),
});
export type RemotePeerRecord = z.infer<typeof remotePeerRecordSchema>;
export const remotePeerFileSchema = z.object({
  schemaVersion: z.literal(REMOTE_PEER_SCHEMA_VERSION),
  peer: remotePeerRecordSchema.nullable(),
  /** Pins of the last revoked couplings (connection log `revoked_key` instead of `unknown_key`). */
  revoked: z.array(keyPinSchema).max(8).default([]),
});
export type RemotePeerFile = z.infer<typeof remotePeerFileSchema>;

/** Connection log of a sharing computer (WP-75 §3.7, ADR-225). */
export const REMOTE_EVENT_KINDS = [
  'pair_ok',
  'pair_failed',
  'pair_expired',
  'pair_rate_limited',
  'unknown_key',
  'revoked_key',
  'bad_certificate',
  'proof_failed',
  'tls_failed',
  'rate_limited',
  'browser_rejected',
  'version_mismatch',
  'connected',
  'disconnected',
  'unpaired',
  // WP-102 (WP-76 §B.13): level change, a command of the level `manage`, a terminal started remotely.
  'level_changed',
  'manage_command',
  'terminal_opened',
  // WP-120 (WP-76 §B.15.7): only in remote/security.json, so `events.json` stays readable for 2.1.0.
  'misuse',
  'expired',
  'key_renewed',
  'address_changed',
] as const;
export const remoteEventKindSchema = z.enum(REMOTE_EVENT_KINDS);
export type RemoteEventKind = z.infer<typeof remoteEventKindSchema>;

/** The kinds that count as a rejected attempt ("only rejected", header hint). */
export const REJECTED_REMOTE_EVENT_KINDS = [
  'pair_failed',
  'pair_expired',
  'pair_rate_limited',
  'unknown_key',
  'revoked_key',
  'bad_certificate',
  'proof_failed',
  'tls_failed',
  'rate_limited',
  'browser_rejected',
  'version_mismatch',
  'misuse',
] as const satisfies readonly RemoteEventKind[];

/**
 * WP-120: the kinds kept apart in `remote/security.json` (LIMITS.remoteSecurityEventsDays). None of
 * them can be caused without the key of the coupling or the user, so strangers push nothing out.
 */
export const SECURITY_REMOTE_EVENT_KINDS = [
  'misuse',
  'unpaired',
  'expired',
  'pair_ok',
  'key_renewed',
  'level_changed',
  'address_changed',
] as const satisfies readonly RemoteEventKind[];

export const remoteEventSchema = z.object({
  id: z.string().min(1).max(64),
  kind: remoteEventKindSchema,
  /** First occurrence; equal kinds from one address within a minute raise `count` and `lastAt`. */
  at: isoDateTimeSchema,
  lastAt: isoDateTimeSchema,
  count: z.number().int().positive(),
  /** Remote IP address. */
  address: z.string().max(64),
  port: z.number().int().min(0).max(65535).nullable(),
  /** Name the other side gave (pairing request); unverified unless the kind is `pair_ok`. */
  claimedName: hostNameSchema.nullable(),
  /**
   * WP-102: what happened, without content – `manage_command`: the command name; `level_changed`:
   * `control>manage` / `manage>control`. WP-120: `misuse`: REMOTE_MISUSE_REASONS; `proof_failed`:
   * `mismatch` / `zero_key` / `timeout` / `excess`; `address_changed`: the address before. Rows merge only
   * with an equal detail.
   */
  detail: z.string().max(64).nullable().default(null),
  rejected: z.boolean(),
});
export type RemoteEvent = z.infer<typeof remoteEventSchema>;

export const REMOTE_EVENTS_SCHEMA_VERSION = 1;
export const remoteEventsFileSchema = z.object({
  schemaVersion: z.literal(REMOTE_EVENTS_SCHEMA_VERSION),
  /** Newest last; at most LIMITS.remoteEventsMax, none older than LIMITS.remoteEventsDays. */
  events: z.array(remoteEventSchema).max(LIMITS.remoteEventsMax),
  /** `remoteAccess.eventsSeen`: rejected events after this count as unseen. */
  seenAt: isoDateTimeSchema.nullable().default(null),
});
export type RemoteEventsFile = z.infer<typeof remoteEventsFileSchema>;

/** WP-120: `PARALLAX_HOME/remote/security.json` of a sharing computer (strict, never in a backup). */
export const REMOTE_SECURITY_SCHEMA_VERSION = 1;
export const remoteCouplingRecordSchema = z.object({
  /** Pin of the coupled computer (`peer.json`). */
  pin: keyPinSchema,
  /** In order of their first contact; the last one is the current one (§B.15.5). */
  instances: z.array(remoteInstanceSchema).max(LIMITS.remoteInstancesMax),
  /** Addresses with their last contact (`address_changed` at most once per address in 24 h). */
  addresses: z.array(z.object({ address: z.string().max(64), at: isoDateTimeSchema })).max(16),
  addressChange: remoteAddressChangeSchema.nullable(),
});
export type RemoteCouplingRecord = z.infer<typeof remoteCouplingRecordSchema>;
export const remoteSecurityFileSchema = z.object({
  schemaVersion: z.literal(REMOTE_SECURITY_SCHEMA_VERSION),
  /** Newest last. */
  events: z.array(remoteEventSchema).max(LIMITS.remoteSecurityEventsMax),
  notices: z.array(remoteNoticeSchema).max(LIMITS.remoteNoticesMax),
  coupling: remoteCouplingRecordSchema.nullable(),
  /** The processes of ended couplings (a copy cannot make them disappear by dropping the coupling). */
  archived: z.array(z.object({ endedAt: isoDateTimeSchema, coupling: remoteCouplingRecordSchema })).max(4),
});
export type RemoteSecurityFile = z.infer<typeof remoteSecurityFileSchema>;

/**
 * A private key protected by the key store (WP-76 §B.5, DPAPI CurrentUser): `purpose` `identity`
 * (sharing computer) or `coupling:<hostId>` (controlling computer); `protected` = DPAPI ciphertext of
 * the PKCS#8 DER (base64); `certificate` = the own self-signed certificate (public).
 */
export const KEY_FILE_SCHEMA_VERSION = 1;

/**
 * 102e (WP-76 §B.14): how `protected` is protected – DPAPI (Windows), Secret Service (Linux desktop,
 * AES-256-GCM with a keyring key), `systemd-creds --user`, or a 0600 file (Linux without a desktop, only
 * when switched on; `protected` then holds the key itself). A change of the scheme needs a new pairing.
 */
export const KEY_STORE_SCHEMES = ['dpapi', 'secret_service', 'systemd_creds', 'file'] as const;
export const keyStoreSchemeSchema = z.enum(KEY_STORE_SCHEMES);
export type KeyStoreScheme = z.infer<typeof keyStoreSchemeSchema>;

export const keyPurposeSchema = z.string().regex(/^(?:identity|coupling:[a-z0-9][a-z0-9-]{0,31})$/u);
export const keyFileSchema = z.object({
  schemaVersion: z.literal(KEY_FILE_SCHEMA_VERSION),
  purpose: keyPurposeSchema,
  algorithm: z.literal('ml-dsa-87'),
  protected: protectedSecretSchema,
  /** 102e: the key store scheme that wrote `protected`; files from before Linux are DPAPI. */
  scheme: keyStoreSchemeSchema.default('dpapi'),
  certificate: certificateDerSchema,
  createdAt: isoDateTimeSchema,
});
export type KeyFile = z.infer<typeof keyFileSchema>;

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

// =====================================================================================
// 5.3 Conversations and entries (Plan "Registry", B "Persistenz", F.7)
// =====================================================================================

export const conversationEndReasonSchema = z.enum([
  'clear',
  'plan_mode_exit',
  'fresh_session',
  'onboarding',
  'fork',
  'unknown',
  /** Phase 2 (ADR-107): left by session.switchConversation (new value → registry schema v2). */
  'switched',
]);
export type ConversationEndReason = z.infer<typeof conversationEndReasonSchema>;

export const conversationSchema = z.object({
  id: conversationIdSchema,
  /** Claude session id; null until the first `init` of this conversation (F.7: comes from the next init). */
  sessionId: claudeSessionIdSchema.nullable().default(null),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable().default(null),
  endReason: conversationEndReasonSchema.nullable().default(null),
  /** Title at the time the conversation ended. */
  title: z.string().max(LIMITS.titleChars).nullable().default(null),
  /** `new_conversation_id` of the conversation_reset that started it – correlation only (F.7). */
  resetCorrelationId: z.string().nullable().default(null),
  /**
   * Cumulative cost of this conversation, summed over its query segments (WP22-10: since CLI
   * 2.1.300 `total_cost_usd` starts at 0 after a resume – F.14 no longer holds).
   */
  costUsd: z.number().nonnegative().nullable().default(null),
  /** Highest item `order` written so far (the normalizer continues from here, §5.6). */
  lastOrder: z.number().int().nonnegative().default(0),
  /**
   * WP-64: Remote Control bridge session of this conversation (`bridge_session_id`, e.g.
   * `cse_…`) – passed as `reattachSessionId` on the next start, so the Claude app keeps ONE entry.
   * null = never connected. A new conversation (/clear, fresh context) takes the live one over.
   */
  bridgeSessionId: z.string().min(1).max(200).nullable().default(null),
  /** WP-64: its link in claude.ai / the Claude app (`https://claude.ai/code/session_…`). */
  sessionUrl: claudeSessionUrlSchema.nullable().default(null),
});
export type Conversation = z.infer<typeof conversationSchema>;

/** Phase 2 (ADR-104): the entry is open in an external console. */
export const externalHandoffSchema = z.object({
  /** claude.exe of the console; null = unknown. */
  pid: z.number().int().positive().nullable(),
  /** Exact process start time (PID-reuse check, like ADR-081); null = unknown. */
  processStartedAt: isoDateTimeSchema.nullable(),
  since: isoDateTimeSchema,
  /** Conversation whose session id was resumed in the console. */
  conversationId: conversationIdSchema,
  /**
   * 102e "Continue in terminal" (`session.openInTerminal`): the embedded terminal running `claude`;
   * null = a visible console (`session.openExternal`). Watched through the terminal service: an
   * unknown terminal (closed, server restarted) counts as ended.
   */
  terminalId: terminalIdSchema.nullable().default(null),
});
export type ExternalHandoff = z.infer<typeof externalHandoffSchema>;

/**
 * WP-65: the summary of the last turn – from the CLI (`system/post_turn_summary`, only while a Remote
 * Control bridge is connected; English text as sent) or Parallax's fallback (first meaningful line of
 * the last answer). `category` = the CLI's `status_category` (open set, e.g. `completed`);
 * `needsAction` = the CLI says the user has to act. Persisted, kept until the next turn replaces it.
 */
export const turnSummarySchema = z.object({
  source: z.enum(['claude', 'parallax']),
  text: z.string().max(500),
  category: z.string().max(100).nullable(),
  needsAction: z.boolean(),
  at: isoDateTimeSchema,
});
export type TurnSummary = z.infer<typeof turnSummarySchema>;

/** Replaces `titleIsCustom` (= 'custom'); only 'custom' is never overwritten automatically. */
export const titleSourceSchema = z.enum(['none', 'prompt', 'ai', 'custom']);
export type TitleSource = z.infer<typeof titleSourceSchema>;

// ---- Git basics and worktrees (WP-110; ADR-250, ADR-252, ADR-253) ----

/** A full commit id (SHA-1, or SHA-256 in a sha256 repository), lower case. */
export const gitShaSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
export type GitSha = z.infer<typeof gitShaSchema>;

/** WP-160: moved to `common.ts` (shared by `schedules.ts`); re-exported here. */
export { gitRefNameSchema, isValidGitRefName } from './common';

/**
 * WP-110 (F2, ADR-250): the session runs in a git worktree of its own – `Entry.cwd` is `path`
 * (exactly). The sidebar groups it under `repoRoot` (with the branch as label), not as a project of
 * its own; `repoRoot` is also the key of `settings.projects`.
 */
export const worktreeRefSchema = z.object({
  /** Root of the main worktree of the repository, as git reports it (exact string). */
  repoRoot: z.string().min(1).max(LIMITS.pathChars),
  /** The worktree folder (`<repoRoot>/.claude/worktrees/<name>` when Parallax created it). */
  path: z.string().min(1).max(LIMITS.pathChars),
  /** Its branch (short name). */
  branch: gitRefNameSchema,
  /** What it branched from, as given (e.g. `main`); the session diff starts at the merge base (ADR-253). */
  baseRef: gitRefNameSchema,
  /** Commit of `baseRef` when the worktree was created or picked. */
  baseSha: gitShaSchema,
  /** First port of its block of 10 (`PARALLAX_WORKTREE_PORT`, ADR-251); null = no port block. */
  portBase: z.number().int().min(1024).max(65535).nullable(),
  createdAt: isoDateTimeSchema,
  /**
   * WP-117 (code review CR5): when `worktree.remove` deleted the folder; null = it exists. The record
   * stays so the session keeps its project (`repoRoot`: sidebar group, muted projects) – everything
   * that needs the worktree itself (cleanup dialog, git commands, port block) takes `liveWorktree`.
   */
  removedAt: isoDateTimeSchema.nullable().default(null),
});
export type WorktreeRef = z.infer<typeof worktreeRefSchema>;

/** WP-117 (CR5): the worktree of a session while its folder exists (not `removedAt`), else null. */
export function liveWorktree(ref: WorktreeRef | null | undefined): WorktreeRef | null {
  return ref?.removedAt === null ? ref : null;
}

/** WP-151: `Entry.pendingStart` – the held start prompt as sent (`session.sendPrompt.prompt`). */
export const pendingStartSchema = z.object({
  text: z.string().max(LIMITS.promptChars),
  attachments: z
    .array(z.object({ blobId: blobIdSchema }))
    .max(LIMITS.attachmentsMax)
    .default([]),
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax).default([]),
  heldAt: isoDateTimeSchema,
});
export type PendingStart = z.infer<typeof pendingStartSchema>;

export const entrySchema = z.object({
  id: entryIdSchema,
  createdAt: isoDateTimeSchema,
  profileId: profileIdSchema,
  /** Exactly as given, never normalized (B). */
  cwd: z.string().min(1),
  title: z.string().max(LIMITS.titleChars).default(''),
  titleSource: titleSourceSchema.default('none'),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  lastActivityAt: isoDateTimeSchema,
  /** All conversations, oldest first; the last one is the current one (`currentSessionId` = last.sessionId). */
  conversations: z.array(conversationSchema).min(1),
  /** Model selected by the user/profile (alias as given, e.g. 'haiku'); passed to setModel/resume. */
  modelSetting: z.string().min(1).nullable().default(null),
  /** Last model actually seen on an assistant message (F.6: per message, not init.model). */
  lastModel: z.string().nullable().default(null),
  /**
   * WP-73: the model the entry runs on while `modelSetting` is null – the profile's `--model`, else
   * what Claude's own settings name (`ANTHROPIC_MODEL`, settings `model`, e.g. 'opusplan'); read
   * after each readiness and model refresh. null = none named (the CLI default) or not read yet.
   */
  claudeModel: modelNameSchema.nullable().default(null),
  /** Last ACTUAL permission mode (init/status); passed on resume (C.3). */
  permissionMode: permissionModeSchema.nullable().default(null),
  effort: effortLevelSchema.nullable().default(null),
  fastMode: z.boolean().nullable().default(null),
  /** Per session (B Claude-Auflösung). */
  cliVersion: z.string().nullable().default(null),
  /** init.apiKeySource ('none' = subscription). */
  apiKeySource: z.string().nullable().default(null),
  lastRunState: runStateSchema.default('sleeping'),
  /** Plan B field; always `context?.percentage ?? null` (the engine writes both). */
  contextPct: z.number().nonnegative().nullable().default(null),
  lastError: errorInfoSchema.nullable().default(null),
  /** Short excerpt of the last result text for dormant entries (A.5). */
  lastResultExcerpt: z.string().max(500).nullable().default(null),
  /** R0-17: a finished, unseen session keeps its "done" dot across a server restart. */
  unread: z.boolean().default(false),
  /** R0-17: last gauge, so sleeping sessions still show their context fill after a restart. */
  context: contextGaugeSchema.nullable().default(null),
  /** Phase 2 (ADR-113): last git branch (null = no repo/unknown); shown for dormant entries too. */
  gitBranch: z.string().max(200).nullable().default(null),
  /** Phase 2 (ADR-104): open in an external console; null = not handed off. */
  external: externalHandoffSchema.nullable().default(null),
  /** Phase 2 (ADR-112): scheduled "continue" after a rate limit (→ StatusFacts.wakeupAt). */
  continueAt: isoDateTimeSchema.nullable().default(null),
  /**
   * WP-64: the user wants Remote Control for this session. A running process is switched at once,
   * otherwise at the next start/resume/wake-up (with the conversation's `bridgeSessionId`).
   */
  remoteControlWanted: z.boolean().default(false),
  /** WP-65: summary of the last turn (CLI or fallback); null before the first turn. */
  turnSummary: turnSummarySchema.nullable().default(null),
  /**
   * WP-65: when a visible window last stopped showing the entry (presence ended) – or the moment of
   * a prompt/answer from the Claude app (Remote Control: who answers there has seen it). Unchanged
   * while a window shows it; null = never left a window since this field exists.
   */
  lastSeenAt: isoDateTimeSchema.nullable().default(null),
  /** WP-110 (ADR-250): the session's own worktree; null = runs in `cwd` as given. */
  worktree: worktreeRefSchema.nullable().default(null),
  /**
   * WP-110 (ADR-253): `HEAD` of `cwd` when the session was created – base of the session diff without a
   * worktree. null = no repository, or an entry older than this field (the git service then takes the
   * current `HEAD` once and stores it).
   */
  baseSha: gitShaSchema.nullable().default(null),
  /**
   * WP-130 (ADR-275): the working directory the CLI switched to (`EnterWorktree`, back with
   * `ExitWorktree`) – files, git, the branch and new shells follow it. null = `cwd`. Never the start
   * or resume folder (the CLI re-enters the worktree on resume and refuses a start from inside it).
   */
  workDir: z.string().min(1).nullable().default(null),
  /**
   * WP-151: a start prompt that waits for the worktree's setup (ADR-251), kept across a server restart;
   * the attachments are blobs of the attachment store (checked again when it is sent). null = none.
   */
  pendingStart: pendingStartSchema.nullable().default(null),
  /**
   * WP-159 (ADR-311): cache of the open "questions in text" and the first of them, so the sidebar and
   * the status are right before the entry's `text-questions.json` (the source) is loaded.
   */
  openTextQuestions: z.number().int().nonnegative().default(0),
  textQuestionPreview: z.string().max(LIMITS.textQuestionPreviewChars).nullable().default(null),
  /** WP-160 (ADR-315): this session is a run of a plan; null = an ordinary session. */
  scheduledRun: scheduledRunSchema.nullable().default(null),
  /**
   * WP-161: cache of the entry's `later-prompts.json` (the source) – the earliest due time of a message
   * scheduled for later that is not held, and the number of held ones; the server loads the file at start
   * only for entries with one of them.
   */
  laterPromptAt: isoDateTimeSchema.nullable().default(null),
  laterPromptsHeld: z.number().int().nonnegative().default(0),
});
export type Entry = z.infer<typeof entrySchema>;

/** WP-130 (ADR-275): where the session works now – the CLI's worktree, else `cwd`. */
export function effectiveCwd(entry: Pick<Entry, 'cwd' | 'workDir'>): string {
  return entry.workDir ?? entry.cwd;
}

/** 1 → 2 (Phase 2, ADR-107): conversation end reason 'switched'; the migration is the identity. */
export const REGISTRY_SCHEMA_VERSION = 2;
/** `sessions.json`. */
export const registryFileSchema = z.object({
  schemaVersion: z.literal(REGISTRY_SCHEMA_VERSION),
  entries: z.array(entrySchema),
});
export type RegistryFile = z.infer<typeof registryFileSchema>;

/** The current (last) conversation of an entry. */
export function currentConversation(entry: Entry): Conversation {
  const last = entry.conversations.at(-1);
  if (last === undefined) throw new Error(`entry ${entry.id} has no conversation`);
  return last;
}

/** Claude session id of the current conversation (Plan registry field, derived). */
export function currentSessionId(entry: Entry): string | null {
  return currentConversation(entry).sessionId;
}

/** Claude session ids of all earlier conversations, oldest first (Plan registry field, derived). */
export function previousSessionIds(entry: Entry): string[] {
  return entry.conversations
    .slice(0, -1)
    .map((c) => c.sessionId)
    .filter((id): id is string => id !== null);
}

// =====================================================================================
// 5.5 Capped texts, blobs, attachments (B "Speicher", Plan "Anhänge")
// =====================================================================================

/** Where a capped value went: full length and the blob with the full content (`GET /api/blob/<id>`). */
export const truncationSchema = z.object({ totalChars: z.number().int().positive(), blobId: blobIdSchema });
export type Truncation = z.infer<typeof truncationSchema>;

/** Text that may have been capped at LIMITS.itemTextChars; the full text lives in a blob. */
export const cappedTextSchema = z.object({
  text: z.string(),
  truncated: truncationSchema.nullable().default(null),
});
export type CappedText = z.infer<typeof cappedTextSchema>;

export const blobRefSchema = z.object({
  blobId: blobIdSchema,
  /** image/png, application/pdf, text/plain, application/json … */
  mediaType: z.string().min(1).max(100),
  bytes: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable().default(null),
  height: z.number().int().positive().nullable().default(null),
  name: z.string().max(260).nullable().default(null),
});
export type BlobRef = z.infer<typeof blobRefSchema>;

// ---- WP-161: messages scheduled for later ("Send later") ----

/**
 * Why a message scheduled for later waits for the user: the emergency stop (`stop`), more than
 * `LIMITS.laterPromptGraceMs` late (`late`), or sending failed (`failed`, see `error`). null = waits for
 * its time.
 */
export const LATER_PROMPT_HOLDS = ['stop', 'late', 'failed'] as const;
export const laterPromptHoldSchema = z.enum(LATER_PROMPT_HOLDS);
export type LaterPromptHold = z.infer<typeof laterPromptHoldSchema>;

/** One message scheduled for later, as kept in `entries/<entryId>/later-prompts.json`. */
export const laterPromptSchema = z.object({
  id: laterPromptIdSchema,
  text: z.string().max(LIMITS.promptChars),
  /** Blobs of the attachment store (checked again when it is sent). */
  attachments: z.array(blobRefSchema).max(LIMITS.attachmentsMax).default([]),
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax).default([]),
  /** When it is due. `afterReset`: the known end of the limit when it was scheduled – checked again then. */
  sendAt: isoDateTimeSchema,
  /** "After the limit reset": when due, a limit that still (or again) holds moves it to the new end. */
  afterReset: z.boolean().default(false),
  createdAt: isoDateTimeSchema,
  held: laterPromptHoldSchema.nullable().default(null),
  error: errorPayloadSchema.nullable().default(null),
});
export type LaterPrompt = z.infer<typeof laterPromptSchema>;

export const LATER_PROMPTS_SCHEMA_VERSION = 1;
export const laterPromptsFileSchema = z.object({
  schemaVersion: z.literal(LATER_PROMPTS_SCHEMA_VERSION),
  /** Due time ascending. */
  prompts: z.array(laterPromptSchema).max(LIMITS.laterPromptsMax),
});
export type LaterPromptsFile = z.infer<typeof laterPromptsFileSchema>;

/** `SessionDetail.laterPrompts`: without the text (up to 200 000 chars; `session.laterPrompt take` has it). */
export const laterPromptViewSchema = laterPromptSchema.omit({ text: true, attachments: true, pastes: true }).extend({
  preview: z.string().max(LIMITS.laterPromptPreviewChars),
  attachmentCount: z.number().int().nonnegative(),
  pasteCount: z.number().int().nonnegative(),
});
export type LaterPromptView = z.infer<typeof laterPromptViewSchema>;

/** The view of a stored message (preview cut on whitespace-trimmed text, never half a surrogate pair). */
export function laterPromptViewOf(prompt: LaterPrompt): LaterPromptView {
  const { text, attachments, pastes, ...rest } = prompt;
  const trimmed = text.trim();
  let preview = trimmed.slice(0, LIMITS.laterPromptPreviewChars);
  const last = preview.charCodeAt(preview.length - 1);
  if (preview.length < trimmed.length && last >= 0xd800 && last <= 0xdbff) preview = preview.slice(0, -1);
  return { ...rest, preview, attachmentCount: attachments.length, pasteCount: pastes.length };
}

// =====================================================================================
// 5.7 Decision outcome (needed by tool_call items)
// =====================================================================================

export const CANCEL_REASONS = [
  'signal_aborted',
  'interrupted',
  'process_exit',
  'conversation_reset',
  /** WP-110 (ADR-256): an elicitation the user cancelled (action `cancel`, unlike `decline`). */
  'user',
] as const;

/** What happened; in the decision.resolved op, tool_call.decision and decisions.json. */
export const decisionOutcomeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('allowed'),
    remember: ruleDestinationSchema.nullable(),
    acceptEdits: z.boolean(),
  }),
  z.object({ type: z.literal('denied'), withMessage: z.boolean(), interrupt: z.boolean() }),
  z.object({ type: z.literal('answered') }),
  z.object({ type: z.literal('declined') }),
  z.object({
    type: z.literal('plan_approved'),
    mode: permissionModeSchema,
    edited: z.boolean(),
    /** Phase 3 (ADR-147): implemented in a fresh session (new conversation). */
    freshContext: z.boolean().default(false),
  }),
  z.object({ type: z.literal('plan_revised') }),
  z.object({ type: z.literal('cancelled'), reason: z.enum(CANCEL_REASONS) }),
  /** After a restart (A.10). */
  z.object({ type: z.literal('expired') }),
  /**
   * WP-64: answered in the Claude app (Remote Control connected, the CLI aborted the request and no
   * local answer came) – the following tool_result shows what was decided.
   */
  z.object({ type: z.literal('answered_elsewhere') }),
]);
export type DecisionOutcome = z.infer<typeof decisionOutcomeSchema>;

// =====================================================================================
// 5.6 Transcript items (A.2, A.3, B "Message-Routing", F.4, F.6, F.9–F.13)
// =====================================================================================

const itemBase = {
  id: itemIdSchema,
  /** Strictly increasing per conversation, assigned once, never changed; clients sort only by it. */
  order: z.number().int().positive(),
  /** SDK timestamp if present, else receive time (F.15: history has timestamps). */
  at: isoDateTimeSchema,
  /** Non-null when produced inside a subagent (B Message-Routing): the UI nests it under that tool_call. */
  parentToolUseId: z.string().nullable().default(null),
};

export const userMessageItemSchema = z.object({
  ...itemBase,
  kind: z.literal('user_message'),
  text: cappedTextSchema,
  /** Images/documents of the message. */
  attachments: z.array(blobRefSchema).default([]),
  /** 'other' = not typed by the user (channel, another session, coordinator, automatic notification). */
  origin: z.enum(['human', 'other']).default('human'),
  /**
   * WP-72: the SDK's `origin.kind` of a message with `origin: 'other'` ('peer', 'coordinator',
   * 'task-notification', 'channel' …; free text, the UI names the known kinds); null for the user's own
   * messages, messages without an origin and older items.
   */
  originKind: z.string().nullable().default(null),
  /** '/clear', '/rename' … when the text starts with '/'. */
  slashCommand: z.string().nullable().default(null),
  /** As sent. */
  priority: promptPrioritySchema.nullable().default(null),
  /**
   * WP-64: where the prompt was typed – `remote` = in claude.ai / the Claude app (Remote Control:
   * a replayed `user` with `origin.kind 'human'` and a uuid Parallax never sent).
   */
  source: z.enum(['local', 'remote']).default('local'),
});
export type UserMessageItem = z.infer<typeof userMessageItemSchema>;

export const assistantTextItemSchema = z.object({
  ...itemBase,
  kind: z.literal('assistant_text'),
  messageId: z.string(),
  blockIndex: z.number().int().nonnegative(),
  /** F.6: per message; '<synthetic>' for local commands. */
  model: z.string().nullable(),
  /** Assistant text is never capped. */
  text: z.string(),
  streaming: z.boolean(),
  aborted: z.boolean().default(false),
  /** F.8 (`local_command_run`). */
  localCommand: z.object({ command: z.string(), args: z.string() }).nullable().default(null),
});
export type AssistantTextItem = z.infer<typeof assistantTextItemSchema>;

export const thinkingItemSchema = z.object({
  ...itemBase,
  kind: z.literal('thinking'),
  messageId: z.string(),
  blockIndex: z.number().int().nonnegative(),
  model: z.string().nullable(),
  text: cappedTextSchema,
  redacted: z.boolean().default(false),
  streaming: z.boolean(),
});
export type ThinkingItem = z.infer<typeof thinkingItemSchema>;

export const TOOL_CALL_STATUSES = [
  'streaming_input',
  'pending',
  'awaiting_decision',
  'running',
  'background',
  'done',
  'error',
  'denied',
  'interrupted',
] as const;
export const toolCallStatusSchema = z.enum(TOOL_CALL_STATUSES);
export type ToolCallStatus = z.infer<typeof toolCallStatusSchema>;

export const toolResultContentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: cappedTextSchema }),
  z.object({ type: z.literal('image'), image: blobRefSchema }),
]);
export type ToolResultContent = z.infer<typeof toolResultContentSchema>;

export const toolResultSchema = z.object({
  isError: z.boolean(),
  /** tool_result content: text parts (capped) and images (blobs). */
  content: z.array(toolResultContentSchema),
  /** Live `tool_use_result` (capped JSON); null in history (F.15) – renderers must not rely on it (A.3). */
  structured: jsonValueSchema.nullable().default(null),
  structuredTruncated: truncationSchema.nullable().default(null),
  at: isoDateTimeSchema,
});
export type ToolResult = z.infer<typeof toolResultSchema>;

/** F.11: Agent / background tasks. */
export const taskInfoSchema = z.object({
  taskId: z.string(),
  /** 'local_agent', 'local_bash', … (open set). */
  taskType: z.string().nullable().default(null),
  /** started|running|completed|failed|stopped|killed (open set). */
  status: z.string(),
  description: z.string().default(''),
  subagentType: z.string().nullable().default(null),
  isBackgrounded: z.boolean().default(false),
  summary: z.string().nullable().default(null),
  usage: z
    .object({ totalTokens: z.number(), toolUses: z.number(), durationMs: z.number() })
    .nullable()
    .default(null),
  startedAt: isoDateTimeSchema.nullable().default(null),
  endedAt: isoDateTimeSchema.nullable().default(null),
  /** Phase 3: `task_notification.output_file` / `AgentOutput.outputFile` (absolute; '' → null). */
  outputFile: z.string().nullable().default(null),
  /**
   * WP-147: what the task does right now – the CLI's `task_progress.description` ("Running …",
   * CLI 2.1.322, WP61-07), English as sent, at most TASK_ACTIVITY_MAX chars; live only (null in history).
   */
  activity: z.string().nullable().default(null),
  /** WP-147: when the CLI last reported progress of the task (`task_progress`); live only. */
  activityAt: isoDateTimeSchema.nullable().default(null),
});
export type TaskInfo = z.infer<typeof taskInfoSchema>;

/** WP-147: `TaskInfo.activity` limit (chars). */
export const TASK_ACTIVITY_MAX = 300;

/** Link from a tool call to the decision that gated it (set by the engine via normalizer.attachDecision). */
export const toolDecisionRefSchema = z.object({
  decisionId: decisionIdSchema,
  kind: decisionKindSchema,
  planVersion: z.number().int().positive().nullable().default(null),
  /** null while open. */
  outcome: decisionOutcomeSchema.nullable().default(null),
});
export type ToolDecisionRef = z.infer<typeof toolDecisionRefSchema>;

export const toolCallItemSchema = z.object({
  ...itemBase,
  kind: z.literal('tool_call'),
  messageId: z.string(),
  blockIndex: z.number().int().nonnegative(),
  model: z.string().nullable(),
  toolUseId: z.string(),
  /** Open set: Edit, Write, Bash, PowerShell, Agent, mcp__… */
  toolName: z.string(),
  /** Input JSON; long string values capped in place (Write.content …). */
  input: jsonValueSchema,
  inputTruncated: truncationSchema.nullable().default(null),
  /** Raw partial JSON while streaming (input_json_delta, B); null when final. */
  inputPartial: z.string().nullable().default(null),
  status: toolCallStatusSchema,
  result: toolResultSchema.nullable().default(null),
  /** tool_progress. */
  elapsedSeconds: z.number().nonnegative().nullable().default(null),
  /** Agent / background Bash. */
  task: taskInfoSchema.nullable().default(null),
  decision: toolDecisionRefSchema.nullable().default(null),
  /**
   * WP-95: the CLI's automatic permission check (auto-mode classifier) has kept the call waiting
   * longer than usual (`system/permission_check_status` 'checking' until its 'done'). Most checks
   * answer within about four seconds and never set it. Says nothing about the outcome.
   */
  permissionCheck: z.boolean().default(false),
});
export type ToolCallItem = z.infer<typeof toolCallItemSchema>;

const systemBase = z.object({ ...itemBase, kind: z.literal('system') });

/** System items (`kind: 'system'`, sub-discriminator `event`). */
export const systemItemSchema = z.discriminatedUnion('event', [
  systemBase.extend({
    event: z.literal('compact_boundary'),
    trigger: z.enum(['manual', 'auto']),
    preTokens: z.number().nullable(),
    postTokens: z.number().nullable(),
  }),
  /** One item per retry series, counted up via upsert. */
  systemBase.extend({
    event: z.literal('api_retry'),
    attempt: z.number().int(),
    maxRetries: z.number().int(),
    retryDelayMs: z.number(),
    errorStatus: z.number().nullable(),
    errorCode: errorCodeSchema,
    active: z.boolean(),
  }),
  /**
   * WP-63: only `rejected` (C.5) – older logs may still hold `allowed_warning` items; the UI does
   * not render them (the limit bar shows every value).
   */
  systemBase.extend({ event: z.literal('rate_limit'), info: rateLimitInfoSchema }),
  /** system/notification. */
  systemBase.extend({
    event: z.literal('notification'),
    key: z.string(),
    text: z.string(),
    priority: z.string(),
  }),
  systemBase.extend({
    event: z.literal('informational'),
    level: z.string(),
    text: cappedTextSchema,
    tag: z.string().nullable(),
    preventContinuation: z.boolean(),
  }),
  /** hook_started/progress/response, upsert per hook_id. */
  systemBase.extend({
    event: z.literal('hook'),
    hookName: z.string(),
    hookEvent: z.string(),
    outcome: z.string().nullable(),
    output: cappedTextSchema,
    /** WP-69: `hook_response.exit_code` (2 = blocking); null while running or unknown (older logs). */
    exitCode: z.number().int().nullable().default(null),
  }),
  systemBase.extend({
    event: z.literal('permission_denied'),
    toolName: z.string(),
    toolUseId: z.string(),
    /** The rejection text the CLI returned to the model (instructions for Claude, not for the user). */
    message: z.string(),
    reasonType: z.string().nullable(),
    /**
     * fix/ablehnung-im-agenten: human-readable reason of the deciding component (`decision_reason`, e.g. the auto
     * mode classifier's verdict); null when the CLI sent none (older logs).
     */
    reason: z.string().nullable().default(null),
  }),
  systemBase.extend({
    event: z.literal('memory_recall'),
    mode: z.string(),
    memories: z.array(
      z.object({ path: z.string(), scope: z.string(), content: cappedTextSchema.nullable() }),
    ),
  }),
  systemBase.extend({ event: z.literal('local_command_output'), text: cappedTextSchema }),
  /** model_refusal_fallback; retracted items → item.remove. */
  systemBase.extend({
    event: z.literal('model_fallback'),
    originalModel: z.string(),
    fallbackModel: z.string(),
    text: z.string(),
  }),
  /** User texts "[Request interrupted by user(…)]" (F.10). */
  systemBase.extend({ event: z.literal('interrupted'), forToolUse: z.boolean() }),
  /** First item of the NEW conversation. */
  systemBase.extend({ event: z.literal('conversation_reset'), trigger: z.string().nullable() }),
  /** Only tasks without a matching tool_call. */
  systemBase.extend({ event: z.literal('task_notification'), task: taskInfoSchema }),
  /** assistant.error, crash, startup failure, result errors. */
  systemBase.extend({ event: z.literal('error'), error: errorPayloadSchema }),
  /** Phase 2 (ADR-104): handed off to / returned from an external console. */
  systemBase.extend({
    event: z.literal('handoff'),
    phase: z.enum(['external', 'returned']),
    /** 'returned': items imported from the CLI transcript (turns made in the console). */
    importedItems: z.number().int().nonnegative().default(0),
  }),
  /**
   * WP-95: `system/file_attachments_missing` – files a message sent by reference (Remote Control,
   * Claude Code Remote) did not arrive where Claude can read them; the turn runs on without them.
   */
  systemBase.extend({
    event: z.literal('attachments_missing'),
    /** Well-formed file references of that message. */
    sentCount: z.number().int().nonnegative(),
    /** Distinct files that did not arrive. */
    missingCount: z.number().int().nonnegative(),
  }),
  /**
   * WP-95: `system/peer_message_hold` – a message from another session that the receive-side policy
   * held instead of queueing; one item per message, upserted when the hold resolves.
   */
  systemBase.extend({
    event: z.literal('peer_message_hold'),
    /** held | released | dropped (open set). */
    state: z.string(),
    /** Sender address as the CLI reports it (session or agent id, free text). */
    from: z.string(),
    /** Display name of the sender; null = not reported. */
    fromName: z.string().nullable(),
    /** Why it is held (`explicit-setting`, `managed-setting`, `mode-mismatch` …, open set); null = not reported. */
    cause: z.string().nullable(),
    /** Only for `dropped`: `expired`, `refused`, `dropped`, `discarded` (open set); null otherwise. */
    outcome: z.string().nullable(),
  }),
  /** Tolerant parsing. */
  systemBase.extend({
    event: z.literal('unknown'),
    sdkType: z.string(),
    sdkSubtype: z.string().nullable(),
    preview: z.string().max(2000),
  }),
]);
export type SystemItem = z.infer<typeof systemItemSchema>;
export type SystemEvent = SystemItem['event'];

/** Turn footer (Plan "Chat-Ansicht"). */
export const turnResultItemSchema = z.object({
  ...itemBase,
  kind: z.literal('turn_result'),
  /** interrupted: terminal_reason aborted_* (F.3, F.10). */
  outcome: turnOutcomeSchema,
  /** success | error_during_execution | error_max_turns … */
  subtype: z.string(),
  terminalReason: z.string().nullable(),
  stopReason: z.string().nullable(),
  durationMs: z.number().nonnegative(),
  durationApiMs: z.number().nonnegative().nullable(),
  numTurns: z.number().int().nonnegative(),
  usage: z.object({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheCreation: z.number(),
  }),
  /** Cumulative per query segment. */
  costUsdTotal: z.number().nonnegative().nullable(),
  /** Difference to the previous result of the same query. */
  costUsdTurn: z.number().nonnegative().nullable(),
  permissionDenials: z.number().int().nonnegative(),
  errors: z.array(z.string()).default([]),
  userMessageUuids: z.array(z.string()).default([]),
  /** num_turns 0 (/rename, /clear: F.7, F.8) – the UI hides it. */
  synthetic: z.boolean().default(false),
});
export type TurnResultItem = z.infer<typeof turnResultItemSchema>;

export const SIDE_QUESTION_STATUSES = ['pending', 'answered', 'failed', 'cancelled'] as const;
export const sideQuestionStatusSchema = z.enum(SIDE_QUESTION_STATUSES);
export type SideQuestionStatus = z.infer<typeof sideQuestionStatusSchema>;

/**
 * WP-66: a side question (`/btw`, the CLI's internal `askSideQuestion`): asked from the current
 * conversation state, answered without tools and never part of the conversation (Parallax keeps it
 * in its own transcript log only). Created by the ENGINE (not the normalizer); follow-ups of a thread
 * share `threadId` = the item id of the thread's first question.
 */
export const sideQuestionItemSchema = z.object({
  ...itemBase,
  kind: z.literal('side_question'),
  threadId: itemIdSchema,
  question: z.string().min(1).max(LIMITS.sideQuestionChars),
  status: sideQuestionStatusSchema,
  /** The answer (Markdown, never capped like assistant text); null while pending, on failure or no answer. */
  response: z.string().nullable().default(null),
  /** The CLI had no real answer (e.g. no conversation yet, or a synthetic reply). */
  synthetic: z.boolean().default(false),
  /** `refusalFallback.fallbackModel`: another model answered after a refusal. */
  fallbackModel: z.string().nullable().default(null),
  /** Retry of the request while pending (`control_request_progress api_retry`); null otherwise. */
  retry: z
    .object({ attempt: z.number().int().nonnegative(), maxRetries: z.number().int().nonnegative() })
    .nullable()
    .default(null),
  /** Why it failed (`failed`): SESSION_BUSY, CLAUDE_CONTROL_FAILED, the process ended … */
  error: errorPayloadSchema.nullable().default(null),
  answeredAt: isoDateTimeSchema.nullable().default(null),
});
export type SideQuestionItem = z.infer<typeof sideQuestionItemSchema>;

/** Discriminator `kind`; system items additionally by `event`. */
export const transcriptItemSchema = z.discriminatedUnion('kind', [
  userMessageItemSchema,
  assistantTextItemSchema,
  thinkingItemSchema,
  toolCallItemSchema,
  systemItemSchema,
  turnResultItemSchema,
  sideQuestionItemSchema,
]);
export type TranscriptItem = z.infer<typeof transcriptItemSchema>;
export type TranscriptItemKind = TranscriptItem['kind'];

// =====================================================================================
// 5.7 Decisions (PermissionBroker, A.2, A.6, A.10, C.4, F.3, F.5, F.6)
// =====================================================================================

export const requesterSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('main') }),
  z.object({
    kind: z.literal('subagent'),
    agentId: z.string(),
    description: z.string().nullable().default(null),
    parentToolUseId: z.string().nullable().default(null),
  }),
]);
export type Requester = z.infer<typeof requesterSchema>;

export const decisionStateSchema = z.enum(['open', 'expired']);
export type DecisionState = z.infer<typeof decisionStateSchema>;

const decisionBase = {
  id: decisionIdSchema,
  entryId: entryIdSchema,
  conversationId: conversationIdSchema,
  toolUseId: z.string(),
  toolName: z.string(),
  requester: requesterSchema,
  createdAt: isoDateTimeSchema,
  /** open → resolved | cancelled; open → expired (server restart, A.10). Snapshots carry open + expired. */
  state: decisionStateSchema,
};

export const permissionOfferSchema = z.object({
  /** Rules the CLI suggested (addRules, merged); empty → no "remember" option. */
  rules: z.array(z.object({ toolName: z.string(), ruleContent: z.string().nullable() })),
  /** addDirectories suggestions. */
  directories: z.array(z.string()),
  /** Allowed destinations for remembering (ADR-012); [] when suppressAlwaysAllowRule or nothing to remember. */
  ruleDestinations: z.array(ruleDestinationSchema),
  /** suggestions contained setMode acceptEdits and the current mode is not acceptEdits/auto/bypass. */
  acceptEdits: z.boolean(),
  defaultToNo: z.boolean(),
});
export type PermissionOffer = z.infer<typeof permissionOfferSchema>;

export const permissionDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('permission'),
  /** Capped like tool_call.input. */
  input: jsonValueSchema,
  inputTruncated: truncationSchema.nullable().default(null),
  /** options.title (primary text if present). */
  title: z.string().nullable(),
  displayName: z.string().nullable(),
  description: z.string().nullable(),
  decisionReason: z.string().nullable(),
  /** Untyped (F.3). */
  decisionReasonType: z.string().nullable(),
  blockedPath: z.string().nullable(),
  mcpServer: z.object({ name: z.string(), source: z.string() }).nullable(),
  offer: permissionOfferSchema,
});
export type PermissionDecision = z.infer<typeof permissionDecisionSchema>;

/** AskUserQuestion (F.5). */
export const questionDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('question'),
  questions: z
    .array(
      z.object({
        question: z.string(),
        header: z.string().default(''),
        multiSelect: z.boolean().default(false),
        options: z.array(
          z.object({
            label: z.string(),
            description: z.string().default(''),
            preview: z.string().nullable().default(null),
          }),
        ),
      }),
    )
    .min(1),
});
export type QuestionDecision = z.infer<typeof questionDecisionSchema>;

/**
 * WP-93 (ADR-234): a comment on a passage, or "strike" (the passage should go; the comment is the
 * reason). WP-140 §4 (ADR-293): "replace" – a marked passage should read `replacement` instead (the
 * comment is the optional reason; never the whole block).
 */
export const PLAN_ANNOTATION_KINDS = ['comment', 'strike', 'replace'] as const;
export const planAnnotationKindSchema = z.enum(PLAN_ANNOTATION_KINDS);
export type PlanAnnotationKind = z.infer<typeof planAnnotationKindSchema>;

/**
 * WP-93 (ADR-234): one annotation of a plan version, made in the plan tab. Anchored to a block of the
 * plan text (the web splits it like the plan tab renders it) and – for a marked passage – to the
 * rendered text of that block (`quote` plus the text around it, which finds the right occurrence).
 * `quote` '' = the whole block. The server only stores and returns annotations; the window builds
 * the feedback of "Keep planning" from them.
 */
export const planAnnotationSchema = z.object({
  /** Made by the window (`pa_…`), unique within the decision. */
  id: z.string().min(1).max(64),
  kind: planAnnotationKindSchema,
  /** Index of the block in the plan text (0-based). */
  block: z.number().int().nonnegative().max(1_000_000),
  /** The marked text as rendered; '' = the whole block. */
  quote: z.string().max(LIMITS.planAnnotationQuoteChars),
  /** Up to 32 characters of the block's text right before / after the quote. */
  prefix: z.string().max(LIMITS.planAnnotationContextChars).default(''),
  suffix: z.string().max(LIMITS.planAnnotationContextChars).default(''),
  /** The comment; for `strike` and `replace` the optional reason (''). */
  comment: z.string().max(LIMITS.planAnnotationChars),
  /**
   * WP-140 §4 (ADR-293): for `replace` the text the quoted passage should become (the window requires
   * it); '' for every other kind and in records written before.
   */
  replacement: z.string().max(LIMITS.planAnnotationChars).default(''),
  createdAt: isoDateTimeSchema,
});
export type PlanAnnotation = z.infer<typeof planAnnotationSchema>;

export const planAnnotationsSchema = z.array(planAnnotationSchema).max(LIMITS.planAnnotations);

// ---- Plan review (WP-141, ADR-294): a second opinion on an open plan by a fresh, read-only Claude ----

export const PLAN_REVIEW_SEVERITIES = ['high', 'medium', 'low'] as const;
export const planReviewSeveritySchema = z.enum(PLAN_REVIEW_SEVERITIES);
export type PlanReviewSeverity = z.infer<typeof planReviewSeveritySchema>;

/** `open` = not handled yet; `adopted` = the window made an annotation of it; `dismissed` = discarded. */
export const PLAN_REVIEW_FINDING_STATES = ['open', 'adopted', 'dismissed'] as const;
export const planReviewFindingStateSchema = z.enum(PLAN_REVIEW_FINDING_STATES);
export type PlanReviewFindingState = z.infer<typeof planReviewFindingStateSchema>;

/**
 * One finding of the reviewer. `quote` is a verbatim passage of the plan Markdown the reviewer
 * copied ('' = about the plan as a whole); the window looks it up in the rendered plan and anchors
 * an annotation there when the user adopts the finding (not found = shown as a general finding).
 */
export const planReviewFindingSchema = z.object({
  /** Made by the server, unique within the review (`rf1`, `rf2` …). */
  id: z.string().min(1).max(64),
  severity: planReviewSeveritySchema,
  quote: z.string().max(LIMITS.planAnnotationQuoteChars),
  /** What is wrong and what to do instead, in the language the review was started with. */
  comment: z.string().min(1).max(LIMITS.planAnnotationChars),
  state: planReviewFindingStateSchema.default('open'),
});
export type PlanReviewFinding = z.infer<typeof planReviewFindingSchema>;

/**
 * `running` → `done` (findings, maybe none) | `failed` (`error`) | `cancelled` (by the user, or
 * because the decision was answered or withdrawn while it ran).
 */
export const PLAN_REVIEW_STATES = ['running', 'done', 'failed', 'cancelled'] as const;
export const planReviewStateSchema = z.enum(PLAN_REVIEW_STATES);
export type PlanReviewState = z.infer<typeof planReviewStateSchema>;

/** The latest review of a plan decision (`decision.reviewPlan` starts it, a new one replaces it). */
export const planReviewSchema = z.object({
  /** Server id of the run (`rv_…`); a window ignores updates of a run it did not see start. */
  id: z.string().min(1).max(64),
  state: planReviewStateSchema,
  /** Model the reviewer was started with (null = the CLI's default); the result's model when known. */
  model: z.string().max(LIMITS.modelChars).nullable(),
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema.nullable(),
  /** One or two sentences: is the plan sound, what matters most. '' while running or after a failure. */
  verdict: z.string().max(LIMITS.planReviewVerdictChars).default(''),
  findings: z.array(planReviewFindingSchema).max(LIMITS.planReviewFindings).default([]),
  /** `total_cost_usd` of the run (also of a failed or cancelled one when the CLI reported it). */
  costUsd: z.number().nonnegative().nullable(),
  /** `failed`: why (PLAN_REVIEW_FAILED, or a Claude error like CLAUDE_NOT_LOGGED_IN, RATE_LIMIT_REJECTED). */
  error: errorPayloadSchema.nullable(),
});
export type PlanReview = z.infer<typeof planReviewSchema>;

/** ExitPlanMode (F.6, C.4). */
export const planDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('plan'),
  /** input.plan (Markdown, never capped). */
  plan: z.string(),
  /** input.planFilePath (C.4: always from here). */
  planFilePath: z.string().nullable(),
  /**
   * v1, v2 … per ENTRY, monotonic across conversations (`/clear` does not restart it): the files
   * `entries/<entryId>/plans/v<N>.md` and `DecisionStore.savePlan(entryId, version)` know no
   * conversation, so a per-conversation count would overwrite older plans (WP-13 §6 Nr. 4).
   */
  version: z.number().int().positive(),
  /** Text of v(n-1) of the same conversation, for "Was hat sich geändert?" (Phase 3). */
  previousVersionPlan: z.string().nullable(),
  /** Modes offered for "approve"; always explicit (C.4). The server decides (bypass only if the profile allows). */
  approveModes: z.array(permissionModeSchema).min(1),
  /**
   * WP-93 (ADR-234): the annotations of this version so far (`decision.annotatePlan` replaces them,
   * every window gets the new state as `decision.upsert`). They stay in the record after the answer
   * (`plan.read`).
   */
  annotations: planAnnotationsSchema.default([]),
  /**
   * WP-141 (ADR-294): the latest second opinion on this version (null = none started). Only for an
   * open decision; answering or withdrawing it cancels a running review. Persisted with the open
   * decision; after the answer the record keeps only the annotations (adopted findings are among
   * them), `plan.read` returns no review.
   */
  review: planReviewSchema.nullable().default(null),
});
export type PlanDecision = z.infer<typeof planDecisionSchema>;

// ---- Elicitation (WP-110, F7, ADR-256): an MCP server asks the user for input ----

export const ELICITATION_MODES = ['form', 'url'] as const;
export const elicitationModeSchema = z.enum(ELICITATION_MODES);
export type ElicitationMode = z.infer<typeof elicitationModeSchema>;

/** The MCP form subset Parallax renders; `enum` = a string field with `enum` values. */
export const ELICITATION_FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'enum'] as const;
export const elicitationFieldTypeSchema = z.enum(ELICITATION_FIELD_TYPES);
export type ElicitationFieldType = z.infer<typeof elicitationFieldTypeSchema>;

export const ELICITATION_STRING_FORMATS = ['email', 'uri', 'date', 'date-time'] as const;
export const elicitationStringFormatSchema = z.enum(ELICITATION_STRING_FORMATS);
export type ElicitationStringFormat = z.infer<typeof elicitationStringFormatSchema>;

/** A value of an answer field (string, number or boolean – the MCP form subset). */
export const elicitationValueSchema = z.union([
  z.string().max(LIMITS.elicitationValueChars),
  z.number(),
  z.boolean(),
]);
export type ElicitationValue = z.infer<typeof elicitationValueSchema>;

/**
 * One field of `requestedSchema.properties`, normalized by the server (unknown keywords dropped).
 * Absent keywords are null (never undefined, R0-28).
 */
export const elicitationFieldSchema = z.object({
  /** Property name – the key in the answer's `content`. */
  key: z.string().min(1).max(200),
  type: elicitationFieldTypeSchema,
  title: z.string().max(500).nullable().default(null),
  description: z.string().max(2000).nullable().default(null),
  required: z.boolean().default(false),
  /** `enum`: the allowed values. */
  enumValues: z.array(z.string().max(500)).max(LIMITS.elicitationEnumMax).nullable().default(null),
  /** `enum`: their labels, same length as `enumValues`; null = show the values. */
  enumNames: z.array(z.string().max(500)).max(LIMITS.elicitationEnumMax).nullable().default(null),
  /** `string`: format the web checks before sending. */
  format: elicitationStringFormatSchema.nullable().default(null),
  /** `number`/`integer`: bounds. */
  minimum: z.number().nullable().default(null),
  maximum: z.number().nullable().default(null),
  /** `string`: length bounds. */
  minLength: z.number().int().nonnegative().nullable().default(null),
  maxLength: z.number().int().nonnegative().nullable().default(null),
  default: elicitationValueSchema.nullable().default(null),
});
export type ElicitationField = z.infer<typeof elicitationFieldSchema>;

/**
 * `onElicitation` of the SDK (ADR-256): non-modal like a permission, counted as "waits for you".
 * `toolUseId` = the SDK's request id, `toolName` = 'Elicitation' (no tool call belongs to it).
 * `mode: 'url'`: open `url` in the browser, then "Done"; `elicitation_complete` resolves it.
 * `unsupported` non-null: the form uses something outside the subset – the card offers only
 * "Decline" and shows the reason.
 */
export const elicitationDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('elicitation'),
  /** MCP server that asks. */
  serverName: z.string().min(1).max(200),
  message: z.string().max(LIMITS.elicitationMessageChars),
  mode: elicitationModeSchema,
  /** `url` mode: the target (http/https only); null otherwise. */
  url: httpUrlSchema.nullable().default(null),
  /** `url` mode: correlates `elicitation_complete`; null = none sent. */
  elicitationId: z.string().min(1).max(200).nullable().default(null),
  title: z.string().max(500).nullable().default(null),
  displayName: z.string().max(200).nullable().default(null),
  description: z.string().max(2000).nullable().default(null),
  /** `form` mode: the fields in schema order; [] for the url mode. */
  fields: z.array(elicitationFieldSchema).max(LIMITS.elicitationFieldsMax).default([]),
  /** Why the form cannot be shown (English, for display); null = supported. */
  unsupported: z.string().max(500).nullable().default(null),
});
export type ElicitationDecision = z.infer<typeof elicitationDecisionSchema>;

export const decisionSchema = z.discriminatedUnion('kind', [
  permissionDecisionSchema,
  questionDecisionSchema,
  planDecisionSchema,
  elicitationDecisionSchema,
]);
export type Decision = z.infer<typeof decisionSchema>;

// ---- Responses (client → server, inside decision.respond): intents, never raw updatedPermissions ----

export const permissionResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('allow'),
    /** Remember rules + directories at this destination (ADR-012); must be in offer.ruleDestinations. */
    remember: ruleDestinationSchema.nullable().default(null),
    /** Additionally setMode acceptEdits (destination always 'session'). */
    acceptEdits: z.boolean().default(false),
  }),
  z.object({
    behavior: z.literal('deny'),
    message: z.string().max(LIMITS.decisionMessageChars).default(''),
    interrupt: z.boolean().default(false),
  }),
]);
export type PermissionResponse = z.infer<typeof permissionResponseSchema>;

export const questionResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('answer'),
    answers: z
      .array(
        z.object({
          /** Key = question text (F.5); must be a question of the decision (server checks, R0-09). */
          question: z.string().max(LIMITS.questionChars),
          /** Labels ⊆ the question's option labels; multi-select → comma-separated (server). */
          selected: z.array(z.string().max(LIMITS.answerChars)).max(LIMITS.selectedMax),
          /** "Andere" free text. */
          otherText: z.string().max(LIMITS.answerChars).nullable().default(null),
          /** → annotations[q].notes */
          notes: z.string().max(LIMITS.answerChars).nullable().default(null),
        }),
      )
      .min(1)
      .max(LIMITS.answersMax),
  }),
  z.object({
    behavior: z.literal('decline'),
    message: z.string().max(LIMITS.decisionMessageChars).default(''),
  }),
]);
export type QuestionResponse = z.infer<typeof questionResponseSchema>;

export const planResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('approve'),
    /** Must be in decision.approveModes (server checks, R0-09). */
    mode: permissionModeSchema,
    editedPlan: z.string().max(LIMITS.planChars).nullable().default(null),
  }),
  /** deny + message. */
  z.object({ behavior: z.literal('revise'), feedback: z.string().min(1).max(LIMITS.planFeedbackChars) }),
  /**
   * Phase 3 (ADR-147): deny + interrupt the open request, close the process, start a new
   * conversation in `mode` with the plan (or `editedPlan`) as its first prompt.
   */
  z.object({
    behavior: z.literal('approve_fresh_context'),
    mode: permissionModeSchema,
    editedPlan: z.string().max(LIMITS.planChars).nullable().default(null),
  }),
]);
export type PlanResponse = z.infer<typeof planResponseSchema>;

export const ELICITATION_ACTIONS = ['accept', 'decline', 'cancel'] as const;
export const elicitationActionSchema = z.enum(ELICITATION_ACTIONS);
export type ElicitationAction = z.infer<typeof elicitationActionSchema>;

/**
 * WP-110 (ADR-256): accept (form: with `content`; url: "Done") → outcome `answered`, decline →
 * `declined`, cancel → `cancelled {reason: 'user'}`. The server checks `content` against the fields.
 */
export const elicitationResponseSchema = z.object({
  action: elicitationActionSchema,
  /** Form answers by field key; null for decline/cancel and the url mode. */
  content: z
    .record(z.string().min(1).max(200), elicitationValueSchema)
    .refine((content) => Object.keys(content).length <= LIMITS.elicitationFieldsMax, 'too many fields')
    .nullable()
    .default(null),
});
export type ElicitationResponse = z.infer<typeof elicitationResponseSchema>;

export const decisionResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('permission'), response: permissionResponseSchema }),
  z.object({ kind: z.literal('question'), response: questionResponseSchema }),
  z.object({ kind: z.literal('plan'), response: planResponseSchema }),
  z.object({ kind: z.literal('elicitation'), response: elicitationResponseSchema }),
]);
export type DecisionResponse = z.infer<typeof decisionResponseSchema>;

// ---- Persisted metadata (A.3 "Metadaten werden persistiert", A.10) ----

export const decisionRecordSchema = z.object({
  id: decisionIdSchema,
  kind: decisionKindSchema,
  conversationId: conversationIdSchema,
  toolUseId: z.string(),
  toolName: z.string(),
  requester: requesterSchema,
  createdAt: isoDateTimeSchema,
  resolvedAt: isoDateTimeSchema.nullable(),
  /** null = was still open when persisted. */
  outcome: decisionOutcomeSchema.nullable(),
  planVersion: z.number().int().positive().nullable(),
  planFilePath: z.string().nullable(),
  /**
   * R0-07: the decision as created (capped like on the wire), kept ONLY while it is open
   * (`outcome` null) and set to null on resolution. After a restart the engine restores it with
   * `state: 'expired'` (A.10: read-only card). Records without it (null) are closed as expired
   * without a card and only counted.
   */
  decision: decisionSchema.nullable().default(null),
  /**
   * WP-93 (ADR-234): annotations of a plan decision while it is open; after the answer kept only
   * when they were sent with it – "Keep planning" (`plan_revised`) or, WP-140 (ADR-290), an approval
   * with an edited plan (`plan_approved` with `edited: true`: "Implement with notes" appended them);
   * the snapshot above is dropped then, so `plan.read` still knows what was sent with it. Any other
   * answer empties the list.
   */
  annotations: planAnnotationsSchema.default([]),
});
export type DecisionRecord = z.infer<typeof decisionRecordSchema>;

export const DECISIONS_SCHEMA_VERSION = 1;
/** `entries/<entryId>/decisions.json`. */
export const decisionRecordsFileSchema = z.object({
  schemaVersion: z.literal(DECISIONS_SCHEMA_VERSION),
  records: z.array(decisionRecordSchema),
});
export type DecisionRecordsFile = z.infer<typeof decisionRecordsFileSchema>;

// =====================================================================================
// 5.10 Session summary (channel 1, A.2)
// =====================================================================================

/**
 * WP-64: Remote Control bridge state of the running process. `off` = not connected (no process, or
 * not wanted); `connecting` = switched on, the bridge is not up yet; `reconnecting` = it was up and
 * reconnects; `failed` = switching on failed or the connection is lost (`error`).
 */
export const REMOTE_CONTROL_STATES = ['off', 'connecting', 'connected', 'reconnecting', 'failed'] as const;
export const remoteControlStateSchema = z.enum(REMOTE_CONTROL_STATES);
export type RemoteControlState = z.infer<typeof remoteControlStateSchema>;

export const remoteControlSummarySchema = z.object({
  state: remoteControlStateSchema,
  /** Link of the current conversation's bridge session; null while not wanted or never connected. */
  sessionUrl: claudeSessionUrlSchema.nullable(),
  /** REMOTE_CONTROL_* while `failed`, else null. */
  error: errorPayloadSchema.nullable(),
  /**
   * `Entry.remoteControlWanted` (the menu toggles it; a dormant session connects at its next
   * start). Additive to the approved shape (WP-64 report).
   */
  wanted: z.boolean().default(false),
});
export type RemoteControlSummary = z.infer<typeof remoteControlSummarySchema>;

export const DEFAULT_REMOTE_CONTROL_SUMMARY = {
  state: 'off',
  sessionUrl: null,
  error: null,
  wanted: false,
} as const satisfies RemoteControlSummary;

/** States in which the bridge is (or is about to be) up – such a session never sleeps (ADR-105, WP-64). */
export function isRemoteControlActive(state: RemoteControlState): boolean {
  return state === 'connecting' || state === 'connected' || state === 'reconnecting';
}

/**
 * WP-65: what a working session does right now (runtime only, never persisted; the engine changes
 * it at most every ~2 s). `claude` = the CLI's live sentence (`system/task_summary`, only with a
 * connected Remote Control bridge; English as sent); otherwise Parallax's fallback: the running tool
 * call of the main thread (`target` = file name, command … – the UI words it like `ToolCallRow`) or
 * thinking. null = not working.
 */
export const sessionActivitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('claude'), text: z.string().max(300) }),
  z.object({
    kind: z.literal('tool'),
    tool: z.string().max(200),
    target: z.string().max(300).nullable(),
    /** WP-151: the tool waits for a decision (the line reads "Waiting for approval: …"). */
    awaiting: z.boolean().default(false),
  }),
  z.object({ kind: z.literal('thinking') }),
]);
export type SessionActivity = z.infer<typeof sessionActivitySchema>;

/**
 * WP-71: the kind of a task (`taskKind` in `tasks.ts`): agent (`local_agent`/`remote_agent`), shell
 * (`local_bash`), workflow (`local_workflow`), anything else.
 */
export const TASK_KINDS = ['agent', 'bash', 'workflow', 'other'] as const;
export const taskKindSchema = z.enum(TASK_KINDS);
export type TaskKind = z.infer<typeof taskKindSchema>;

/** WP-71: at most this many running tasks are named in `SessionSummary.runningTasks.items`. */
export const RUNNING_TASK_ITEMS_MAX = 5;
/** WP-71: `RunningTaskItem.label` limit (chars). */
export const RUNNING_TASK_LABEL_MAX = 120;

/** WP-71: one running task for the sidebar's tooltip: kind, subagent type, short description. */
export const runningTaskItemSchema = z.object({
  kind: taskKindSchema,
  subagentType: z.string().max(100).nullable(),
  /** Agents: the progress summary (`task.summary`) when there is one, else the description. */
  label: z.string().max(RUNNING_TASK_LABEL_MAX),
});
export type RunningTaskItem = z.infer<typeof runningTaskItemSchema>;

/**
 * WP-71: what runs in a session (counted like the task panel, `tasks.ts`): agents, shells and the
 * rest (workflows, unknown kinds), plus the first running tasks (oldest start first).
 */
export const runningTasksSchema = z.object({
  agents: z.number().int().nonnegative(),
  shells: z.number().int().nonnegative(),
  other: z.number().int().nonnegative(),
  items: z.array(runningTaskItemSchema).max(RUNNING_TASK_ITEMS_MAX),
});
export type RunningTasks = z.infer<typeof runningTasksSchema>;

/**
 * WP-110 (ADR-250, ADR-251): `creating` = `git worktree add` runs; `setup` = the project's setup
 * command runs in the terminal tab `terminalId`; `failed` = it ended with `exitCode` (card "Setup
 * failed" with "Start anyway" = `session.resume` and "Show output"). A start prompt waits meanwhile.
 */
export const WORKTREE_SETUP_STATES = ['creating', 'setup', 'failed'] as const;
export const worktreeSetupSchema = z.object({
  state: z.enum(WORKTREE_SETUP_STATES),
  /** `failed`: exit code of the setup command; null = none (killed, or another state). */
  exitCode: z.number().int().nullable(),
  /** The terminal tab "Setup"; null = none (yet). */
  terminalId: terminalIdSchema.nullable(),
  /**
   * WP-151: `failed` because the server restarted during `creating`/`setup` – the start prompt was kept
   * (`Entry.pendingStart`); "Start anyway" sends it.
   */
  interrupted: z.boolean().default(false),
});
export type WorktreeSetup = z.infer<typeof worktreeSetupSchema>;

/** Facts, not a finished display: server and UI call deriveDisplayStatus(facts, now) (A.4). */
export const sessionSummarySchema = z.object({
  entryId: entryIdSchema,
  title: z.string(),
  titleSource: titleSourceSchema,
  profileId: profileIdSchema,
  cwd: z.string(),
  pinned: z.boolean(),
  archived: z.boolean(),
  createdAt: isoDateTimeSchema,
  lastActivityAt: isoDateTimeSchema,
  status: statusFactsSchema,
  /** lastModel (F.6). */
  model: z.string().nullable(),
  modelSetting: z.string().nullable(),
  /** WP-73: Entry.claudeModel – what "Default" (modelSetting null) means for this entry. */
  claudeModel: z.string().nullable().default(null),
  /** Actual mode (C.3). */
  permissionMode: permissionModeSchema.nullable(),
  effort: effortLevelSchema.nullable(),
  fastMode: z.boolean().nullable(),
  context: contextGaugeSchema.nullable(),
  /** Tooltip. */
  sessionId: claudeSessionIdSchema.nullable(),
  cliVersion: z.string().nullable(),
  apiKeySource: z.string().nullable(),
  /** Phase 2 (Plan "Git-Branch"). */
  gitBranch: z.string().nullable().default(null),
  lastError: errorInfoSchema.nullable(),
  lastResultExcerpt: z.string().nullable(),
  /**
   * Phase 2 (ADR-104): external console; null = not handed off. `running: false` = the console
   * ended, the return is pending. 102e: `terminalId` = "Continue in terminal" (the panel shows it).
   */
  external: z
    .object({
      since: isoDateTimeSchema,
      pid: z.number().int().positive().nullable(),
      running: z.boolean(),
      terminalId: terminalIdSchema.nullable().default(null),
    })
    .nullable()
    .default(null),
  /** WP-64: Remote Control (bridge to claude.ai / the Claude app). */
  remoteControl: remoteControlSummarySchema.default(DEFAULT_REMOTE_CONTROL_SUMMARY),
  /** WP-65: live sentence of a working session (runtime only). */
  activity: sessionActivitySchema.nullable().default(null),
  /** WP-65: `Entry.turnSummary`. */
  turnSummary: turnSummarySchema.nullable().default(null),
  /** WP-65: `Entry.lastSeenAt` – the transcript's "since you were last here" card starts there. */
  lastSeenAt: isoDateTimeSchema.nullable().default(null),
  /**
   * WP-70: the output style of the session's project (`system/init.output_style` of the last turn,
   * `initializationResult`, or the style just set; runtime only, null = not known yet).
   */
  outputStyle: z.string().max(100).nullable().default(null),
  /**
   * WP-71: running agents, shells and other tasks of the current conversation (runtime only, never
   * persisted; the engine recounts at most every ~2 s); null = nothing runs or no process.
   */
  runningTasks: runningTasksSchema.nullable().default(null),
  /** WP-76/77: the entry has a synchronized draft (`SessionDetail.draft` not null) – sidebar hint. */
  hasDraft: z.boolean().default(false),
  /** WP-110: `Entry.worktree` – the sidebar groups by `worktree?.repoRoot ?? cwd`, branch label. */
  worktree: worktreeRefSchema.nullable().default(null),
  /** WP-110: `Entry.baseSha`. */
  baseSha: gitShaSchema.nullable().default(null),
  /** WP-130 (ADR-275): `Entry.workDir` – the CLI's worktree; null = `cwd`. */
  workDir: z.string().nullable().default(null),
  /** WP-110 (runtime only): the worktree is being created / its setup runs or failed; null = nothing. */
  worktreeSetup: worktreeSetupSchema.nullable().default(null),
  /** WP-159: the first open "question in text" (sidebar line); null = none. Count: `status.openTextQuestions`. */
  textQuestionPreview: z.string().max(LIMITS.textQuestionPreviewChars).nullable().default(null),
  /** WP-160 (ADR-315): a run of a plan – the badge "Scheduled · 09:00"; null = an ordinary session. */
  scheduledRun: scheduledRunSummarySchema.nullable().default(null),
  /** WP-161: `Entry.laterPromptAt` – the badge "Message · 09:00"; null = none waiting for its time. */
  laterPromptAt: isoDateTimeSchema.nullable().default(null),
  /** WP-161: `Entry.laterPromptsHeld` – messages scheduled for later that wait for the user. */
  laterPromptsHeld: z.number().int().nonnegative().default(0),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

// =====================================================================================
// 5.11 Session detail (channel 2, subscribers only)
// =====================================================================================

/** B "Gequeuete Nachrichten", F.9. */
export const queuedPromptSchema = z.object({
  messageUuid: messageUuidSchema,
  text: cappedTextSchema,
  attachments: z.array(blobRefSchema).default([]),
  priority: promptPrioritySchema,
  /** 'sending' = accepted by Parallax, not yet acknowledged by the CLI; 'queued' = command_lifecycle queued. */
  state: z.enum(['sending', 'queued']),
  queuedAt: isoDateTimeSchema,
});
export type QueuedPrompt = z.infer<typeof queuedPromptSchema>;

/** background_tasks_changed (REPLACE semantics). */
export const backgroundTaskSchema = z.object({
  taskId: z.string(),
  taskType: z.string(),
  description: z.string(),
  subagentType: z.string().nullable(),
  parentTaskId: z.string().nullable(),
  ambient: z.boolean(),
});
export type BackgroundTask = z.infer<typeof backgroundTaskSchema>;

/** system/init (every turn: update, not reset; C.5). */
export const sessionInitInfoSchema = z.object({
  sessionId: claudeSessionIdSchema,
  cwd: z.string(),
  model: z.string(),
  /** null = unknown mode of a newer CLI (`parsePermissionMode` + `unknownEnumCountKey`, R0-05). */
  permissionMode: permissionModeSchema.nullable(),
  apiKeySource: z.string(),
  cliVersion: z.string(),
  tools: z.array(z.string()),
  slashCommands: z.array(z.string()),
  terminalSlashCommands: z.array(z.string()),
  mcpServers: z.array(z.object({ name: z.string(), status: z.string(), source: z.string().nullable() })),
  skills: z.array(z.string()),
  agents: z.array(z.string()),
  /** Without paths. */
  plugins: z.array(z.object({ name: z.string(), version: z.string().nullable() })),
  capabilities: z.array(z.string()),
  outputStyle: z.string().nullable(),
  fastModeState: z.string().nullable(),
  /** null also for an unknown level (`parseEffortLevel`). */
  effort: effortLevelSchema.nullable(),
});
export type SessionInitInfo = z.infer<typeof sessionInitInfoSchema>;

/** supportedModels() (F.12). */
export const modelOptionSchema = z.object({
  value: z.string(),
  displayName: z.string(),
  description: z.string(),
  supportsEffort: z.boolean(),
  /** Producer drops unknown levels of a newer CLI (`parseEffortLevels`, R0-05). */
  supportedEffortLevels: z.array(effortLevelSchema),
  supportsFastMode: z.boolean(),
  supportsAutoMode: z.boolean(),
  /** WP-73: a row of Claude's `modelPicker` setting (the user's curated list, in the CLI's order). */
  curated: z.boolean().default(false),
});
export type ModelOption = z.infer<typeof modelOptionSchema>;

/** supportedCommands(), Phase 2. */
export const slashCommandInfoSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
  aliases: z.array(z.string()).default([]),
  builtin: z.boolean().default(false),
});
export type SlashCommandInfo = z.infer<typeof slashCommandInfoSchema>;

// ---- Phase 3: task list and plan file (ADR-148, ADR-149) ----

export const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const;
export const todoStatusSchema = z.enum(TODO_STATUSES);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

export const todoItemSchema = z.object({
  /** TodoWrite: the index as string; Task tools: the taskId. */
  id: z.string(),
  content: z.string().max(2000),
  status: todoStatusSchema,
  activeForm: z.string().max(2000).nullable(),
});
export type TodoItem = z.infer<typeof todoItemSchema>;

/** The pinned task list (writer: engine – last TodoWrite or the TaskCreate/TaskUpdate calls). */
export const todoListSchema = z.object({
  source: z.enum(['todo_write', 'tasks']),
  items: z.array(todoItemSchema).max(LIMITS.todoItemsMax),
  updatedAt: isoDateTimeSchema,
  toolUseId: z.string().nullable(),
});
export type TodoList = z.infer<typeof todoListSchema>;

/** The plan file of the current conversation (writer: engine, ADR-148). */
export const planFileRefSchema = z.object({
  path: z.string(),
  /** Time of the last finished Write/Edit of the file. */
  updatedAt: isoDateTimeSchema,
  toolUseId: z.string().nullable(),
});
export type PlanFileRef = z.infer<typeof planFileRefSchema>;

/**
 * WP-76/77 (ADR-210): the composer draft of an entry, kept by the server so every window – also one
 * of another computer – sees the same draft. Last writer wins in the order the server accepts
 * `session.setDraft`; `rev` counts every accepted change; `clientId` = the window that wrote it (echo
 * detection), null after a migration from localStorage. Sending a prompt clears it (→ null).
 */
/**
 * `session.setDraft` input. The total (text + pastes ≤ LIMITS.draftTotalChars) is checked by the
 * engine (DRAFT_TOO_LARGE), not here – see `draftTotalChars()`.
 */
export const draftInputSchema = z.object({
  text: z.string().max(LIMITS.draftChars),
  /** Pasted texts that occur verbatim in `text` (like PromptInput.pastes). */
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax).default([]),
});
export type DraftInput = z.infer<typeof draftInputSchema>;

/** Size of a draft as LIMITS.draftTotalChars counts it. */
export function draftTotalChars(draft: { text: string; pastes: readonly string[] }): number {
  return draft.pastes.reduce((sum, paste) => sum + paste.length, draft.text.length);
}

export const draftSchema = z.object({
  text: z.string().max(LIMITS.draftChars),
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax),
  rev: z.number().int().positive(),
  updatedAt: isoDateTimeSchema,
  clientId: clientIdSchema.nullable(),
});
export type Draft = z.infer<typeof draftSchema>;

/** `PARALLAX_HOME/entries/<entryId>/draft.json` (WP-77). */
export const DRAFT_SCHEMA_VERSION = 1;
export const draftFileSchema = z.object({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  draft: draftSchema.nullable(),
});
export type DraftFile = z.infer<typeof draftFileSchema>;

// ---- Review comments (WP-110, F1, ADR-254) ----

export const REVIEW_SIDES = ['old', 'new'] as const;
export const reviewSideSchema = z.enum(REVIEW_SIDES);
export type ReviewSide = z.infer<typeof reviewSideSchema>;

/** open → sent ("Send to Claude"); open|sent → stale (the quote is no longer found in the diff). */
export const REVIEW_STATES = ['open', 'sent', 'stale'] as const;
export const reviewStateSchema = z.enum(REVIEW_STATES);
export type ReviewState = z.infer<typeof reviewStateSchema>;

/** Anchor of a comment in the session diff: file, side, line range and the quoted lines. */
export const reviewAnchorFields = {
  /** Relative to the repository root, `/`-separated (as git names it). */
  path: z.string().min(1).max(LIMITS.pathChars),
  side: reviewSideSchema,
  /** First commented line on `side` (1-based). */
  line: z.number().int().positive(),
  /** Last commented line (≥ line). */
  endLine: z.number().int().positive(),
  /** The commented lines as they were – re-anchors the comment when the diff moves. */
  quote: z.string().max(LIMITS.reviewQuoteChars),
};

/** `endLine` must not be before `line`. */
export function isReviewRange(range: { line: number; endLine: number }): boolean {
  return range.endLine >= range.line;
}

export const reviewCommentSchema = z
  .object({
    id: reviewCommentIdSchema,
    ...reviewAnchorFields,
    /** Markdown. */
    text: z.string().min(1).max(LIMITS.reviewCommentChars),
    state: reviewStateSchema,
    createdAt: isoDateTimeSchema,
    /** When it was last sent to Claude; null = never. */
    sentAt: isoDateTimeSchema.nullable().default(null),
  })
  .refine(isReviewRange, { error: 'endLine before line', path: ['endLine'] });
export type ReviewComment = z.infer<typeof reviewCommentSchema>;

export const reviewCommentsSchema = z.array(reviewCommentSchema).max(LIMITS.reviewCommentsMax);

/** `PARALLAX_HOME/entries/<entryId>/review.json` (WP-111). */
export const REVIEW_SCHEMA_VERSION = 1;
export const reviewFileSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  comments: reviewCommentsSchema,
});
export type ReviewFile = z.infer<typeof reviewFileSchema>;

/** Fields without top-level defaults: the base of the patch schema (a patch must never inject defaults). */
const sessionDetailFields = {
  conversationId: conversationIdSchema,
  /** "Frühere Unterhaltungen". */
  conversations: z.array(conversationSchema),
  init: sessionInitInfoSchema.nullable(),
  models: z.array(modelOptionSchema).nullable(),
  commands: z.array(slashCommandInfoSchema).nullable(),
  queue: z.array(queuedPromptSchema),
  backgroundTasks: z.array(backgroundTaskSchema),
  promptSuggestion: z.string().nullable(),
  rateLimit: rateLimitInfoSchema.nullable(),
  /** Tolerant-parsing counters (dev display, SDK upgrade process B). */
  unknownCounts: z.record(z.string(), z.number().int()),
  /** Phase 3 (ADR-149; writer: engine): pinned task list of the current conversation. */
  todos: todoListSchema.nullable(),
  /** Phase 3 (ADR-148; writer: engine): plan file of the current conversation. */
  planFile: planFileRefSchema.nullable(),
  /** Phase 3 (ADR-148; writer: engine): highest stored plan version of the entry. */
  latestPlanVersion: z.number().int().positive().nullable(),
  /**
   * WP-70 (writer: engine): the output styles the CLI offers in this project
   * (`initializationResult().available_output_styles`; empty = not known yet).
   */
  availableOutputStyles: z.array(z.string().max(100)).max(200),
  /** WP-76/77 (ADR-210; writer: engine): the synchronized composer draft; null = none. */
  draft: draftSchema.nullable(),
  /**
   * WP-159 (ADR-311/312; writer: engine and the `textQuestions.*` commands): "questions in text" of the
   * current window – detected ones and marked passages, with the user's answers. Empty when the host's
   * detection is off.
   */
  textQuestions: textQuestionsSchema,
  /** WP-161 (writer: engine and `session.schedulePrompt`/`session.laterPrompt`): due time ascending. */
  laterPrompts: z.array(laterPromptViewSchema).max(LIMITS.laterPromptsMax),
};

export const sessionDetailSchema = z.object({
  entryId: entryIdSchema,
  ...sessionDetailFields,
  unknownCounts: sessionDetailFields.unknownCounts.default({}),
  todos: sessionDetailFields.todos.default(null),
  planFile: sessionDetailFields.planFile.default(null),
  latestPlanVersion: sessionDetailFields.latestPlanVersion.default(null),
  availableOutputStyles: sessionDetailFields.availableOutputStyles.default([]),
  draft: sessionDetailFields.draft.default(null),
  textQuestions: sessionDetailFields.textQuestions.default([]),
  laterPrompts: sessionDetailFields.laterPrompts.default([]),
  /**
   * WP-110 (ADR-254; writer: the review commands): the entry's review comments, oldest first. Changed
   * only through the ops `review.upsert`/`review.remove` (never by `detail.patch`).
   */
  review: reviewCommentsSchema.default([]),
});
export type SessionDetail = z.infer<typeof sessionDetailSchema>;

/** `detail.patch`: replaces exactly the given fields (arrays are not merged, no defaults applied). */
export const sessionDetailPatchSchema = z.object(sessionDetailFields).partial();
export type SessionDetailPatch = z.infer<typeof sessionDetailPatchSchema>;

// =====================================================================================
// 5.12 Folder browser (Phase 2, ADR-119)
// =====================================================================================

export const fsEntrySchema = z.object({
  name: z.string(),
  /** Absolute path (listed path + name) – usable as session.create.cwd as is. */
  path: z.string(),
  /** 'drive' and 'home' only in the roots; 'link' = junction/symlink to a directory. */
  kind: z.enum(['drive', 'home', 'directory', 'link']),
  /** Heuristic: name starts with '.' or is a known system folder ($Recycle.Bin, System Volume Information …). */
  hidden: z.boolean(),
});
export type FsEntry = z.infer<typeof fsEntrySchema>;

export const fsListingSchema = z.object({
  /** null = the roots (drives + user folder). */
  path: z.string().nullable(),
  /** null at a drive root and for the roots. */
  parent: z.string().nullable(),
  /** Directories only, sorted case-insensitively by name. */
  entries: z.array(fsEntrySchema),
  /** More than LIMITS.fsListMax directories. */
  truncated: z.boolean(),
});
export type FsListing = z.infer<typeof fsListingSchema>;

// =====================================================================================
// 5.13 Files (Phase 3, ADR-141 … ADR-146)
// =====================================================================================

export const FILE_KINDS = ['text', 'markdown', 'image', 'pdf', 'binary', 'directory'] as const;
export const fileKindSchema = z.enum(FILE_KINDS);
export type FileKind = z.infer<typeof fileKindSchema>;

/** Source encoding of a text file; GET /api/file always answers UTF-8 (ADR-142). */
export const TEXT_ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252'] as const;
export const textEncodingSchema = z.enum(TEXT_ENCODINGS);
export type TextEncoding = z.infer<typeof textEncodingSchema>;

/** Why the path may be read (ADR-141): below a root, or listed in the session file index. */
export const FILE_ACCESS = ['cwd', 'additional', 'attachments', 'session'] as const;
export const fileAccessSchema = z.enum(FILE_ACCESS);
export type FileAccess = z.infer<typeof fileAccessSchema>;

export const fileInfoSchema = z.object({
  /** As requested (absolute) – used for display and actions. */
  path: z.string(),
  /** After links (realpath); equals `path` without links. */
  realPath: z.string(),
  kind: fileKindSchema,
  /** Content-Type of GET /api/file (text/markdown: 'text/plain; charset=utf-8'); null = not served. */
  mediaType: z.string().nullable(),
  bytes: z.number().int().nonnegative(),
  mtimeMs: z.number().nonnegative(),
  encoding: textEncodingSchema.nullable(),
  /** The viewer can show it (text/markdown always, image/pdf up to LIMITS.fileBinaryBytes). */
  previewable: z.boolean(),
  /** Text larger than LIMITS.fileTextBytes: GET /api/file sends the first part (cut at a line end). */
  truncated: z.boolean(),
  access: fileAccessSchema,
});
export type FileInfo = z.infer<typeof fileInfoSchema>;

/** One answer of file.statMany – never throws per path. */
export const fileStatResultSchema = z.discriminatedUnion('ok', [
  z.object({ path: z.string(), ok: z.literal(true), file: fileInfoSchema }),
  z.object({ path: z.string(), ok: z.literal(false), error: errorPayloadSchema }),
]);
export type FileStatResult = z.infer<typeof fileStatResultSchema>;

/** file.open targets (ADR-144). */
export const FILE_OPEN_TARGETS = ['editor', 'explorer', 'default'] as const;
export const fileOpenTargetSchema = z.enum(FILE_OPEN_TARGETS);
export type FileOpenTarget = z.infer<typeof fileOpenTargetSchema>;

/**
 * "Dateien dieser Session" (ADR-145). WP-129 (ADR-272): `sent` – a file Claude handed to the user
 * (SendUserFile, the local file of an Artifact publish).
 */
export const SESSION_FILE_OPS = ['read', 'written', 'edited', 'plan', 'output', 'attached', 'sent'] as const;
export const sessionFileOpSchema = z.enum(SESSION_FILE_OPS);
export type SessionFileOp = z.infer<typeof sessionFileOpSchema>;

/**
 * One line per delivered file in the result text of SendUserFile (CLI 2.1.3xx):
 * `  <absolute path> → file_uuid: <uuid>` below `n file(s) delivered to user.`
 */
const SENT_FILE_LINE = /^\s+(\S.*?)\s+→\s+file_uuid:/;

/**
 * WP-129 (ADR-272): the paths a SendUserFile result text lists, in its order (the CLI resolved them
 * against its cwd). The session index (`sent`) and the card in the transcript read it alike, so the
 * card links exactly what the index allows.
 */
export function sentFileResultPaths(text: string): string[] {
  const paths: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = SENT_FILE_LINE.exec(line);
    if (match?.[1] !== undefined) paths.push(match[1]);
  }
  return paths;
}

export const sessionFileSchema = z.object({
  path: z.string(),
  /** Distinct, in first-seen order. */
  ops: z.array(sessionFileOpSchema).min(1),
  count: z.number().int().positive(),
  firstAt: isoDateTimeSchema,
  lastAt: isoDateTimeSchema,
  /** Last tool call that touched it (jump to the transcript row); null for attachments. */
  lastToolUseId: z.string().nullable(),
  conversationId: conversationIdSchema.nullable(),
});
export type SessionFile = z.infer<typeof sessionFileSchema>;

/**
 * 2 (WP-129, ADR-272): op `sent`. The migration from 1 clears `backfilled`, so the index reads the
 * transcripts once more and finds the files sent before the update.
 */
export const SESSION_FILES_SCHEMA_VERSION = 2;

/** `entries/<entryId>/files.json` (only the file service writes it, ADR-145). */
export const sessionFilesFileSchema = z.object({
  schemaVersion: z.literal(SESSION_FILES_SCHEMA_VERSION),
  /** The history before the index existed was read once from the transcript logs. */
  backfilled: z.boolean().default(false),
  files: z.array(sessionFileSchema).max(LIMITS.sessionFilesMax),
});
export type SessionFilesFile = z.infer<typeof sessionFilesFileSchema>;

// =====================================================================================
// 5.14 Plan versions (Phase 3, ADR-148; task list and plan file: see 5.11)
// =====================================================================================

export const planVersionInfoSchema = z.object({
  version: z.number().int().positive(),
  decisionId: decisionIdSchema,
  conversationId: conversationIdSchema,
  createdAt: isoDateTimeSchema,
  resolvedAt: isoDateTimeSchema.nullable(),
  outcome: decisionOutcomeSchema.nullable(),
  planFilePath: z.string().nullable(),
  /** plans/v<N>.md exists (false: the write failed or an older install). */
  stored: z.boolean(),
});
export type PlanVersionInfo = z.infer<typeof planVersionInfoSchema>;

// =====================================================================================
// 5.15 Session info (WP-67): the data of the CLI's terminal dialogs, normalized for display
// =====================================================================================

/**
 * The tabs of "Session info" that ask the running CLI (`session.info`): `/status`, `/memory`
 * (CLAUDE.md files), `/skills`, `/hooks`, `/permissions`, the MCP servers and `/export`. Only on
 * request (a tab opens, "Refresh") – never polled, never cached by the server.
 */
export const SESSION_INFO_SECTIONS = [
  'status',
  'memory',
  'skills',
  'hooks',
  'permissions',
  'mcp',
  'export',
] as const;
export const sessionInfoSectionNameSchema = z.enum(SESSION_INFO_SECTIONS);
export type SessionInfoSectionName = z.infer<typeof sessionInfoSectionNameSchema>;

/** `session.mcpAction`: reconnect a server, or switch it on/off (`toggleMcpServer`). */
export const MCP_ACTIONS = ['reconnect', 'enable', 'disable'] as const;
export const mcpActionSchema = z.enum(MCP_ACTIONS);
export type McpAction = z.infer<typeof mcpActionSchema>;

/** `session.reload`: `reloadSkills()` or `reloadPlugins()`. */
export const RELOAD_TARGETS = ['skills', 'plugins'] as const;
export const reloadTargetSchema = z.enum(RELOAD_TARGETS);
export type ReloadTarget = z.infer<typeof reloadTargetSchema>;

/** Caps of the normalized data: the producer (server) cuts, the schemas check the same bounds. */
export const SESSION_INFO_LIMITS = {
  /** Rows per list (skills, hooks, rules, files, servers …); beyond it `truncated: true`. */
  listMax: 1000,
  /** Characters of one text field (a hook command, a rule, a description …). */
  textChars: 8000,
  /** Characters of the export text (larger conversations: `truncated`, the rest via `/export`). */
  exportChars: 2_000_000,
  /** Characters of the suggested export file name. */
  fileNameChars: 120,
} as const;

const infoText = z.string().max(SESSION_INFO_LIMITS.textChars);
const infoList = <T extends z.ZodType>(item: T) => z.array(item).max(SESSION_INFO_LIMITS.listMax);

/**
 * One "label: value" row – the `/status` rows (values already rendered as text by the CLI) and the
 * generic fallback: scalar top-level fields a newer CLI adds show as rows (`extra`) instead of being
 * lost. `label: null` = a row that is a sentence on its own.
 */
export const infoRowSchema = z.object({ label: infoText.nullable(), value: infoText });
export type InfoRow = z.infer<typeof infoRowSchema>;

/** A settings file the CLI skipped (parse/validation error) – its rules/hooks are not in effect. */
export const infoSettingsErrorSchema = z.object({
  file: infoText.nullable(),
  path: infoText,
  message: infoText,
});
export type InfoSettingsError = z.infer<typeof infoSettingsErrorSchema>;

const infoCommon = {
  /** Unknown scalar top-level fields of the answer as rows (newer CLI). */
  extra: infoList(infoRowSchema),
};

/** `/status`: the screen's sections in its order (Session, Environment, …), every value as text. */
export const statusInfoSchema = z.object({
  section: z.literal('status'),
  groups: infoList(z.object({ title: infoText, rows: infoList(infoRowSchema) })),
  ...infoCommon,
});

/** `/memory` file kinds; anything newer is `other`. */
export const MEMORY_FILE_KINDS = ['user', 'project', 'project-alt', 'local', 'other'] as const;
export const memoryFileKindSchema = z.enum(MEMORY_FILE_KINDS);
export type MemoryFileKind = z.infer<typeof memoryFileKindSchema>;

/**
 * `/memory`: the instruction files (CLAUDE.md of the user, the project, the local one, imported
 * ones), the memory folders, the saved auto memories and the two switches (display only – the host
 * opens files itself).
 */
export const memoryInfoSchema = z.object({
  section: z.literal('memory'),
  files: infoList(
    z.object({
      kind: memoryFileKindSchema,
      /** Absolute path on the session's file system. */
      path: infoText,
      label: infoText,
      description: infoText,
      exists: z.boolean(),
    }),
  ),
  folders: infoList(z.object({ kind: infoText, path: infoText, label: infoText, description: infoText })),
  memories: infoList(
    z.object({
      name: infoText,
      path: infoText,
      description: infoText.nullable(),
      type: infoText.nullable(),
      modifiedAt: isoDateTimeSchema.nullable(),
    }),
  ),
  /** `Auto-memory:` row (null = the CLI sent none). */
  autoMemory: z.object({ enabled: z.boolean(), toggleable: z.boolean(), status: infoText }).nullable(),
  /** `Auto-dream:` row (null = the CLI sent none). */
  autoDream: z
    .object({
      shown: z.boolean(),
      enabled: z.boolean(),
      toggleable: z.boolean(),
      status: infoText,
      detail: infoText,
    })
    .nullable(),
  truncated: z.boolean(),
  ...infoCommon,
});

/** Skill states of `/skills` the UI translates; any other value is shown as the CLI sent it. */
export const SKILL_STATES = ['on', 'name-only', 'user-invocable-only', 'off'] as const;

/** `/skills`: each skill with source, token estimate, effective state and what locks it (read-only). */
export const skillsInfoSchema = z.object({
  section: z.literal('skills'),
  skills: infoList(
    z.object({
      name: infoText,
      displayName: infoText,
      description: infoText,
      /** 'user', 'project', 'plugin', 'built-in', … as the menu shows it. */
      source: infoText,
      /** Token estimate of the skill's listing in the system prompt; null = unknown. */
      tokens: z.number().nonnegative().nullable(),
      /** One of SKILL_STATES, or a newer value (shown raw). */
      state: infoText,
      /** 'author', 'plugin', 'policy', 'flag', 'reserved-name', … or null (not locked). */
      lockedBy: infoText.nullable(),
    }),
  ),
  truncated: z.boolean(),
  ...infoCommon,
});

/** `/hooks`: hooks of settings files, session and plugins by event and matcher, display-ready. */
export const hooksInfoSchema = z.object({
  section: z.literal('hooks'),
  /** Events with at least one hook, in the lifecycle order of the CLI. */
  events: infoList(
    z.object({
      name: infoText,
      summary: infoText,
      matcherSupported: z.boolean(),
      count: z.number().int().nonnegative(),
    }),
  ),
  hooks: infoList(
    z.object({
      event: infoText,
      /** '' = no matcher; control characters revealed by the CLI. */
      matcher: infoText,
      source: infoText,
      sourceLabel: infoText,
      pluginName: infoText.nullable(),
      /** command, prompt, agent, http, mcp_tool, … */
      type: infoText,
      displayText: infoText,
      /** The literal command/prompt/URL that runs (control characters as the CLI reveals them). */
      command: infoText,
      /** Label of `command` (Command, Prompt, URL, …). */
      contentLabel: infoText,
      condition: infoText.nullable(),
      timeoutSec: z.number().nonnegative().nullable(),
      statusMessage: infoText.nullable(),
      once: z.boolean(),
      background: z.boolean(),
      /** The session's mode or policy keeps this hook from running. */
      disabled: z.boolean(),
    }),
  ),
  policy: z
    .object({
      disabledByPolicy: z.boolean(),
      managedOnly: z.boolean(),
      pluginOnly: z.boolean(),
      allDisabled: z.boolean(),
      policyHookCount: z.number().int().nonnegative(),
      policyUnreadable: z.boolean(),
    })
    .nullable(),
  /** Present under `--safe-mode`. */
  safeMode: z.object({ managedHooksStillApply: z.boolean(), exitHint: infoText }).nullable(),
  /** Present under `--bare` (settings, flag, policy and plugin hooks never fire). */
  bareMode: z.object({ exitHint: infoText }).nullable(),
  errors: infoList(infoSettingsErrorSchema),
  truncated: z.boolean(),
  ...infoCommon,
});

export const PERMISSION_BEHAVIORS = ['allow', 'ask', 'deny'] as const;
export const permissionBehaviorSchema = z.enum(PERMISSION_BEHAVIORS);
export type PermissionBehavior = z.infer<typeof permissionBehaviorSchema>;

/** `/permissions`: the live rules with their source, the working directories (read-only). */
export const permissionsInfoSchema = z.object({
  section: z.literal('permissions'),
  rules: infoList(
    z.object({
      behavior: permissionBehaviorSchema,
      /** userSettings, projectSettings, localSettings, session, cliArg, policySettings, … */
      source: infoText,
      /** Verbatim as the session holds it (may carry invisible characters – escape at display). */
      rule: infoText,
      /** The CLI's plain-language reading ("Any Bash command starting with" + **npm run**). */
      description: z
        .object({ prefix: infoText, emphasis: infoText.nullable(), suffix: infoText.nullable() })
        .nullable(),
      /** persistent, session, readonly, … */
      editability: infoText,
      /** Ignored by the session (managed settings allow policy rules only). */
      notInEffect: z.boolean(),
    }),
  ),
  /** Additional working directories (`--add-dir`, `/add-dir`, settings). */
  directories: infoList(z.object({ path: infoText, source: infoText })),
  /** The session's original working directory (null = not reported). */
  cwd: infoText.nullable(),
  /** Managed settings allow policy rules only. */
  managedOnly: z.boolean(),
  errors: infoList(infoSettingsErrorSchema),
  truncated: z.boolean(),
  ...infoCommon,
});

/** MCP servers (`mcpServerStatus()`): status, error, origin, tools – never the configuration. */
export const mcpInfoSchema = z.object({
  section: z.literal('mcp'),
  servers: infoList(
    z.object({
      name: infoText,
      /** connected, failed, needs-auth, pending, disabled – or a newer value (shown raw). */
      status: infoText,
      /** Error text of the CLI (status failed). */
      error: infoText.nullable(),
      /** Configuration scope (project, user, local, claudeai, managed …). */
      scope: infoText.nullable(),
      /** sdk, plugin or the config scope. */
      source: infoText.nullable(),
      /** stdio, http, sse, … (`config.type`). */
      transport: infoText.nullable(),
      /** `serverInfo` of a connected server ("name version"). */
      serverVersion: infoText.nullable(),
      /** Tool names of a connected server. */
      tools: infoList(infoText),
    }),
  ),
  truncated: z.boolean(),
  ...infoCommon,
});

/** `/export`: the conversation as plain text with the file name the terminal would offer. */
export const exportInfoSchema = z.object({
  section: z.literal('export'),
  text: z.string().max(SESSION_INFO_LIMITS.exportChars),
  /** Windows-safe file name ending in `.txt`. */
  filename: z.string().min(1).max(SESSION_INFO_LIMITS.fileNameChars),
  /** Characters of the whole export (> text.length when truncated). */
  totalChars: z.number().int().nonnegative(),
  truncated: z.boolean(),
});

/** The data of one tab (answer of `session.info`), discriminated by `section`. */
export const sessionInfoSectionSchema = z.discriminatedUnion('section', [
  statusInfoSchema,
  memoryInfoSchema,
  skillsInfoSchema,
  hooksInfoSchema,
  permissionsInfoSchema,
  mcpInfoSchema,
  exportInfoSchema,
]);
export type SessionInfoSection = z.infer<typeof sessionInfoSectionSchema>;
/** The data of one named tab, e.g. `SessionInfoOf<'mcp'>`. */
export type SessionInfoOf<S extends SessionInfoSectionName> = Extract<SessionInfoSection, { section: S }>;

// =====================================================================================
// WP-69 Subagent transcript (read-only, on request)
// =====================================================================================

/** Bounds of `session.subagentTranscript` (items per answer; texts are capped like every item). */
export const SUBAGENT_TRANSCRIPT_LIMITS = {
  /** Items of one answer when the client asks for no `limit`. */
  pageItems: 100,
  /** Largest `limit` a client may ask for (like `LIMITS.loadEarlierMax`). */
  maxPageItems: 200,
  /** Characters of an agent id (`agent-<id>.jsonl`). */
  agentIdChars: 200,
} as const;

/**
 * Id of a subagent (`task_started.task_id` = the agent id, file `agent-<id>.jsonl`): letters, digits,
 * `_` and `-` only – it becomes part of a file name in the SDK, so no path characters.
 */
export const subagentIdSchema = z
  .string()
  .min(1)
  .max(SUBAGENT_TRANSCRIPT_LIMITS.agentIdChars)
  .regex(/^[A-Za-z0-9_-]+$/);

/**
 * One page of a subagent's transcript: `items` are the list positions `offset … offset+items.length-1`
 * of `total` (in `order`, oldest first; orders are the list's own, stable while it grows); `running`
 * = the subagent still works (the client polls then).
 */
export const subagentTranscriptPageSchema = z.object({
  items: z.array(transcriptItemSchema).max(SUBAGENT_TRANSCRIPT_LIMITS.maxPageItems),
  offset: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  running: z.boolean(),
});
export type SubagentTranscriptPage = z.infer<typeof subagentTranscriptPageSchema>;

// =====================================================================================
// 5.16 Git service, worktrees, search (WP-110; ADR-250 … ADR-255)
// =====================================================================================

/** `conflicted` = unmerged; `type_changed` = file ↔ link. */
export const GIT_FILE_KINDS = [
  'modified',
  'added',
  'deleted',
  'renamed',
  'copied',
  'type_changed',
  'untracked',
  'conflicted',
] as const;
export const gitFileKindSchema = z.enum(GIT_FILE_KINDS);
export type GitFileKind = z.infer<typeof gitFileKindSchema>;

/** One changed file of `git status` (paths relative to the repository root, `/`-separated). */
export const gitFileChangeSchema = z.object({
  path: z.string().min(1).max(LIMITS.pathChars),
  /** Renamed/copied: the old path; null otherwise. */
  origPath: z.string().min(1).max(LIMITS.pathChars).nullable(),
  kind: gitFileKindSchema,
  /** Has changes in the index. */
  staged: z.boolean(),
  /** Has changes in the working tree (always true for untracked files). */
  unstaged: z.boolean(),
});
export type GitFileChange = z.infer<typeof gitFileChangeSchema>;

/** WP-151: one local branch (`git.branches`). */
export const gitBranchSchema = z.object({
  name: z.string().min(1).max(LIMITS.gitRefChars),
  /** Checked out in the entry's working directory. */
  current: z.boolean(),
  /** Checked out in another worktree (`git branch-switch` refuses it there); null = none. */
  worktreePath: z.string().min(1).max(LIMITS.pathChars).nullable(),
});
export type GitBranch = z.infer<typeof gitBranchSchema>;

export const gitStatusSchema = z.object({
  /** false: `cwd` is in no repository – every other field is empty. */
  isRepo: z.boolean(),
  /** Root of this worktree (`git rev-parse --show-toplevel`, host spelling); null = no repository. */
  root: z.string().min(1).max(LIMITS.pathChars).nullable(),
  /** Current branch; null = detached or no repository. */
  branch: z.string().min(1).max(LIMITS.gitRefChars).nullable(),
  detached: z.boolean(),
  /** Commit of `HEAD`; null = no commit yet. */
  head: gitShaSchema.nullable(),
  /** Upstream (e.g. `origin/main`); null = none. */
  upstream: z.string().min(1).max(LIMITS.gitRefChars).nullable(),
  /**
   * WP-117: the remote a push without an upstream goes to (`origin`, else the only remote); null = none
   * (no remote, several without `origin`, or a name git ref rules refuse) – Push cannot work then. Only
   * filled on a branch without an upstream (with one, `git push` knows its target).
   */
  pushRemote: z.string().min(1).max(LIMITS.gitRefChars).nullable().default(null),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  files: z.array(gitFileChangeSchema).max(LIMITS.gitFilesMax),
  /** More than LIMITS.gitFilesMax changed files. */
  truncated: z.boolean(),
});
export type GitStatus = z.infer<typeof gitStatusSchema>;

/**
 * Scope of a diff: `session` = since the session's base (ADR-253: merge base with `worktree.baseRef`,
 * else `Entry.baseSha`) up to the working tree including untracked files; `uncommitted` = `HEAD` to the
 * working tree; `staged` = `HEAD` to the index.
 */
export const GIT_DIFF_SCOPES = ['session', 'uncommitted', 'staged'] as const;
export const gitDiffScopeSchema = z.enum(GIT_DIFF_SCOPES);
export type GitDiffScope = z.infer<typeof gitDiffScopeSchema>;

/** One file of a diff. */
export const gitDiffFileSchema = z.object({
  path: z.string().min(1).max(LIMITS.pathChars),
  origPath: z.string().min(1).max(LIMITS.pathChars).nullable(),
  kind: gitFileKindSchema,
  binary: z.boolean(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  /**
   * Unified diff of this file (hunks with their `@@` headers, no `diff --git` header); null = not
   * loaded (the list of `git.diff`) or binary.
   */
  patch: z.string().nullable(),
  /** The patch was cut at LIMITS.gitPatchBytes. */
  truncated: z.boolean(),
});
export type GitDiffFile = z.infer<typeof gitDiffFileSchema>;

/** One worktree of `git worktree list`. */
export const gitWorktreeSchema = z.object({
  path: z.string().min(1).max(LIMITS.pathChars),
  /** null = detached. */
  branch: z.string().min(1).max(LIMITS.gitRefChars).nullable(),
  /** null = no commit yet. */
  head: gitShaSchema.nullable(),
  /** The main worktree (the repository root). */
  main: z.boolean(),
});
export type GitWorktree = z.infer<typeof gitWorktreeSchema>;

/** What deleting a session's worktree would lose (the cleanup dialog, ADR-250). */
export const worktreeInspectionSchema = z.object({
  /** Uncommitted changes (including untracked files). */
  dirtyFiles: z.number().int().nonnegative(),
  /** Commits on its branch that are in no remote branch and not in the base. */
  unpushedCommits: z.number().int().nonnegative(),
  /** The branch is contained in `baseRef` (deleting it with `-d` works). */
  branchMerged: z.boolean(),
});
export type WorktreeInspection = z.infer<typeof worktreeInspectionSchema>;

/** Where a search hit was found (ADR-255). */
export const SEARCH_HIT_KINDS = ['prompt', 'answer', 'tool', 'title', 'plan', 'summary'] as const;
export const searchHitKindSchema = z.enum(SEARCH_HIT_KINDS);
export type SearchHitKind = z.infer<typeof searchHitKindSchema>;

/** `[start, end)` of a match in `snippet` (UTF-16 code units). */
export const searchRangeSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);

export const searchHitSchema = z.object({
  entryId: entryIdSchema,
  /** null for the title and the turn summary. */
  conversationId: conversationIdSchema.nullable(),
  /** The transcript item (`transcript.loadAround` jumps there); null = no item (title, summary, plan). */
  itemId: itemIdSchema.nullable(),
  kind: searchHitKindSchema,
  /** Text around the match (a single line). */
  snippet: z.string().max(LIMITS.searchSnippetChars),
  ranges: z.array(searchRangeSchema).max(LIMITS.searchRangesMax),
  /** Time of the item (or the entry's last activity). */
  at: isoDateTimeSchema,
  /** WP-151: version of the plan of a `plan` hit (opens the plan panel there); null for other kinds. */
  planVersion: z.number().int().positive().nullable().default(null),
});
export type SearchHit = z.infer<typeof searchHitSchema>;
