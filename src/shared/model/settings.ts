/** Settings, notifications, editor, shells, Remote Control, projects, favorites (part of `@shared/model`; import from there). */
import { z } from 'zod';
import { LIMITS, blobIdSchema, hostIdSchema, languageSchema, profileIdSchema, themeSchema } from '../common';
import {
  type PathFlavor,
  type PathRules,
  WIN32_PATHS,
  isSafeWindowsPath,
  pathFlavorOfShape,
  pathRules,
} from '../paths';
import { type NotificationKind } from '../status';
import { profileColorSchema } from './profiles';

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
  .record(
    z.string().min(1).max(LIMITS.accountKeyChars),
    z.string().trim().min(1).max(LIMITS.accountNameChars),
  )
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
