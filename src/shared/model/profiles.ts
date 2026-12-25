/** Profiles: colors, executable, limits, install status, login (part of `@shared/model`; import from there). */
import { z } from 'zod';
import {
  LIMITS,
  effortLevelSchema,
  isoDateTimeSchema,
  modelNameSchema,
  permissionModeSchema,
  profileIdSchema,
} from '../common';
import { errorPayloadSchema } from '../errors';
import { isHttpUrl } from './url';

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
