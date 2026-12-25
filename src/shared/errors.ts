/**
 * Error code catalog. The server sends only codes (+ params); the UI translates them
 * (`errors.<CODE>` in the i18n files, typed `Record<ErrorCode, string>`). New codes only via a
 * contract change (docs/wp/WP-02.md §4, §13).
 */
import { z } from 'zod';
import { isoDateTimeSchema, paramsSchema, type Params } from './common';

export type ErrorCategory =
  | 'protocol'
  | 'auth'
  | 'validation'
  | 'not_found'
  | 'conflict'
  | 'setup'
  | 'claude'
  | 'store'
  | 'client'
  | 'internal';

export type ErrorSeverity = 'error' | 'warning' | 'info';

export interface ErrorSpec {
  category: ErrorCategory;
  /** HTTP status for REST answers; 0 = client-side only. */
  http: number;
  severity: ErrorSeverity;
  retryable: boolean;
}

export const ERROR_CATALOG = {
  // protocol / generic
  INVALID_MESSAGE: { category: 'protocol', http: 400, severity: 'error', retryable: false },
  PROTOCOL_VERSION_MISMATCH: { category: 'protocol', http: 400, severity: 'error', retryable: false },
  NOT_SUBSCRIBED: { category: 'protocol', http: 400, severity: 'error', retryable: true },
  NOT_IMPLEMENTED: { category: 'protocol', http: 501, severity: 'warning', retryable: false },
  PAYLOAD_TOO_LARGE: { category: 'validation', http: 413, severity: 'error', retryable: false },
  VALIDATION_FAILED: { category: 'validation', http: 400, severity: 'error', retryable: false },
  UNSUPPORTED_MEDIA_TYPE: { category: 'validation', http: 415, severity: 'error', retryable: false },
  // auth / origin (A.8)
  AUTH_REQUIRED: { category: 'auth', http: 401, severity: 'error', retryable: false },
  /** Unknown, already used or expired one-time code (indistinguishable on purpose). */
  AUTH_CODE_INVALID: { category: 'auth', http: 401, severity: 'error', retryable: false },
  /** `POST /api/launcher/code` without the launcher token of the lock file (R0-01, src/shared/http.ts). */
  LAUNCHER_TOKEN_INVALID: { category: 'auth', http: 401, severity: 'error', retryable: false },
  /** Also Sec-Fetch-Site violations (`params.reason: 'sec-fetch-site'`). */
  ORIGIN_REJECTED: { category: 'auth', http: 403, severity: 'error', retryable: false },
  HOST_HEADER_REJECTED: { category: 'auth', http: 403, severity: 'error', retryable: false },
  // paths (C.10, B "cwd exakt")
  PATH_REJECTED: { category: 'validation', http: 400, severity: 'error', retryable: false },
  PATH_NOT_ALLOWED: { category: 'auth', http: 403, severity: 'error', retryable: false },
  CWD_NOT_FOUND: { category: 'validation', http: 400, severity: 'error', retryable: false },
  CWD_NOT_DIRECTORY: { category: 'validation', http: 400, severity: 'error', retryable: false },
  // not found
  ENTRY_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  CONVERSATION_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  DECISION_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  ITEM_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  PROFILE_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  BLOB_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  /** HTTP: no route for this method/path, or a missing static file (`params.path`, R1-12). */
  ROUTE_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  // profiles: parseProfileArgs / buildEnv (C.12, Plan "Claude-Profile", R0-04). Params convention:
  // `index` (0-based position in profile.args), `flag` (e.g. '--add-dir'), see PROFILE_ARG_INVALID_REASONS.
  /** The profile as a whole cannot be used (at least one error below). */
  PROFILE_INVALID: { category: 'validation', http: 400, severity: 'error', retryable: false },
  /** Flag controlled by Parallax (-p, --resume, --output-format …, C.12 list). */
  PROFILE_ARG_BLOCKED: { category: 'validation', http: 400, severity: 'error', retryable: false },
  /** Flag not in the allowlist and "pass raw" is off. */
  PROFILE_ARG_NOT_ALLOWED: { category: 'validation', http: 400, severity: 'error', retryable: false },
  /** Missing/unexpected/invalid value or repeated flag (`params.reason`). */
  PROFILE_ARG_INVALID: { category: 'validation', http: 400, severity: 'error', retryable: false },
  /** `${env:NAME}` in profile.env is not set on this machine (`params.name`, `params.key`). */
  PROFILE_ENV_REF_UNRESOLVED: { category: 'validation', http: 400, severity: 'error', retryable: false },
  /** Warning: a blanket `--allowedTools` entry bypasses canUseTool (C.12, `params.value`). */
  PROFILE_ARG_BROAD_ALLOWED_TOOLS: {
    category: 'validation',
    http: 400,
    severity: 'warning',
    retryable: false,
  },
  /** Warning: the profile allows bypassPermissions (UI marks it red, C.3). */
  PROFILE_BYPASS_ENABLED: { category: 'validation', http: 400, severity: 'warning', retryable: false },
  /** Warning: e.g. a changed --append-system-prompt has no effect on resumed sessions (C.12). */
  PROFILE_ARG_RESUME_NO_EFFECT: { category: 'validation', http: 400, severity: 'warning', retryable: false },
  /** Info: unknown flag passed through unchecked because "pass raw" is on (C.12). */
  PROFILE_ARG_PASSED_RAW: { category: 'validation', http: 400, severity: 'info', retryable: false },
  // conflict / state
  DECISION_ALREADY_RESOLVED: { category: 'conflict', http: 409, severity: 'info', retryable: false },
  DECISION_EXPIRED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  DECISION_OPTION_UNAVAILABLE: { category: 'conflict', http: 409, severity: 'error', retryable: false },
  SESSION_NOT_RUNNING: { category: 'conflict', http: 409, severity: 'warning', retryable: true },
  SESSION_BUSY: { category: 'conflict', http: 409, severity: 'warning', retryable: true },
  SESSION_EXTERNAL: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /**
   * A queued prompt never reached the CLI (the process ended first, WP-13 §3.5.7); it is not resent
   * automatically (no double execution). Shown as `system/error` item.
   */
  PROMPT_NOT_DELIVERED: { category: 'conflict', http: 409, severity: 'warning', retryable: true },
  /** startup_failure_reason `session_held_by_background`: the conversation runs elsewhere (Plan B, R0-26). */
  SESSION_HELD_ELSEWHERE: { category: 'conflict', http: 409, severity: 'error', retryable: true },
  MODE_NOT_ALLOWED: { category: 'conflict', http: 409, severity: 'error', retryable: false },
  /** WP-167: the profile was saved elsewhere since the editor opened it (`profileId`). */
  PROFILE_CHANGED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  PROFILE_IN_USE: { category: 'conflict', http: 409, severity: 'error', retryable: false },
  SERVER_SHUTTING_DOWN: { category: 'conflict', http: 503, severity: 'warning', retryable: false },
  // Phase 2 (WP-30 §4.3)
  /** The entry is archived; only restore/pin/rename/loadEarlier/consoleCommand are allowed (ADR-106). */
  SESSION_ARCHIVED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** The entry (or the target conversation) has no Claude session id yet (ADR-104, ADR-107). */
  SESSION_NOT_STARTED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** session.reclaim while the external console still runs (`params.pid`, ADR-104). */
  EXTERNAL_STILL_RUNNING: { category: 'conflict', http: 409, severity: 'warning', retryable: true },
  /** The built-in profile cannot be deleted (ADR-102). */
  PROFILE_NOT_DELETABLE: { category: 'conflict', http: 409, severity: 'error', retryable: false },
  // setup (C.5, C.7, F.17) – the UI shows the setup screen / hint
  CLAUDE_NOT_FOUND: { category: 'setup', http: 503, severity: 'error', retryable: true },
  CLAUDE_VERSION_TOO_OLD: { category: 'setup', http: 503, severity: 'warning', retryable: false },
  CLAUDE_NOT_LOGGED_IN: { category: 'setup', http: 503, severity: 'error', retryable: true },
  CLAUDE_AUTH_FAILED: { category: 'setup', http: 503, severity: 'error', retryable: true },
  CLAUDE_ORG_POLICY: { category: 'setup', http: 503, severity: 'error', retryable: false },
  CLAUDE_BILLING: { category: 'setup', http: 503, severity: 'error', retryable: false },
  SHELL_TOOL_MISSING: { category: 'setup', http: 503, severity: 'error', retryable: false },
  CWD_UNAVAILABLE: { category: 'setup', http: 503, severity: 'error', retryable: false },
  // claude runtime
  CLAUDE_SPAWN_FAILED: { category: 'claude', http: 502, severity: 'error', retryable: true },
  CLAUDE_STARTUP_FAILED: { category: 'claude', http: 502, severity: 'error', retryable: true },
  CLAUDE_PROCESS_CRASHED: { category: 'claude', http: 502, severity: 'error', retryable: true },
  CLAUDE_CONTROL_FAILED: { category: 'claude', http: 502, severity: 'error', retryable: true },
  RATE_LIMIT_REJECTED: { category: 'claude', http: 429, severity: 'warning', retryable: true },
  API_OVERLOADED: { category: 'claude', http: 502, severity: 'warning', retryable: true },
  API_ERROR: { category: 'claude', http: 502, severity: 'error', retryable: true },
  API_INVALID_REQUEST: { category: 'claude', http: 502, severity: 'error', retryable: false },
  API_MAX_OUTPUT_TOKENS: { category: 'claude', http: 502, severity: 'warning', retryable: false },
  MODEL_NOT_FOUND: { category: 'claude', http: 502, severity: 'error', retryable: false },
  MODEL_REFUSAL: { category: 'claude', http: 502, severity: 'warning', retryable: false },
  MCP_SERVER_NOT_APPROVED: { category: 'claude', http: 502, severity: 'info', retryable: false },
  TURN_FAILED: { category: 'claude', http: 502, severity: 'error', retryable: true },
  /** The external console could not be opened (`params.reason`, ADR-104). */
  EXTERNAL_CONSOLE_FAILED: { category: 'claude', http: 502, severity: 'error', retryable: true },
  // files (Phase 2, ADR-119)
  /** fs.listDirectory: no permission to read the folder (`params.path`). */
  FOLDER_NOT_READABLE: { category: 'validation', http: 403, severity: 'error', retryable: false },
  /** fs.createDirectory (WP-94): a file or folder of this name exists already (`params.path`). */
  FOLDER_EXISTS: { category: 'validation', http: 409, severity: 'error', retryable: false },
  /** fs.createDirectory (WP-94): no permission to create a folder here (`params.path` = the parent). */
  FOLDER_NOT_WRITABLE: { category: 'validation', http: 403, severity: 'error', retryable: false },
  // files (Phase 3, WP-50 §4.3; ADR-141 … 146)
  /** The file or folder does not exist (any more). */
  FILE_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  /** EACCES/EPERM/EBUSY or a timeout (`params.reason`: 'access' | 'busy' | 'timeout'). */
  FILE_NOT_READABLE: { category: 'validation', http: 403, severity: 'error', retryable: true },
  /** "Open with default program" for an extension outside DEFAULT_PROGRAM_EXTENSIONS (ADR-144). */
  FILE_TYPE_BLOCKED: { category: 'validation', http: 403, severity: 'warning', retryable: false },
  /** The editor preset is not installed or the custom `.exe` is missing (`params.preset`). */
  EDITOR_NOT_FOUND: { category: 'setup', http: 503, severity: 'warning', retryable: false },
  /** Starting the external program failed (AppLocker, not a GUI program …; `params.reason`). */
  OPEN_FAILED: { category: 'internal', http: 500, severity: 'error', retryable: true },
  // shell in the project folder (WP-97, ADR-238)
  /** The shell is not installed – Git for Windows for `gitbash` (`params.shell`). */
  SHELL_NOT_FOUND: { category: 'setup', http: 503, severity: 'warning', retryable: false },
  /** The shell window could not be opened (`params.reason`, scrubbed). */
  SHELL_OPEN_FAILED: { category: 'internal', http: 500, severity: 'error', retryable: true },
  // embedded terminal (WP-99, ADR-239)
  /** No pseudo console on this computer (`params.reason`: `ffi`, `platform`, `disabled`). */
  TERMINAL_UNAVAILABLE: { category: 'setup', http: 503, severity: 'warning', retryable: false },
  /** Too many terminals (`params.scope`: `entry` | `total`, `params.max`). */
  TERMINAL_LIMIT_REACHED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** The terminal is gone or belongs to another entry (`params.terminalId`). */
  TERMINAL_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  /** The shell could not be started in the pseudo console (`params.reason`, scrubbed). */
  TERMINAL_START_FAILED: { category: 'internal', http: 500, severity: 'error', retryable: true },
  /** session.stopTask for an unknown or finished task (ADR-149). */
  TASK_NOT_FOUND: { category: 'not_found', http: 404, severity: 'info', retryable: false },
  /** plan.read for an unknown version or a missing plan file (ADR-148). */
  PLAN_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  /** WP-160: `schedule.*` for a plan that does not exist (any more); params `{scheduleId}`. */
  SCHEDULE_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  /** WP-160: `schedule.save` of a new plan beyond `LIMITS.schedulesMax`; params `{max}`. */
  SCHEDULE_LIMIT_REACHED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** `system/session_writes_lost` – disk full (`params.lost`, `params.errorCode`). */
  SESSION_WRITES_LOST: { category: 'claude', http: 502, severity: 'warning', retryable: false },
  /** startup_failure_reason `config_file_invalid`: a settings file of Claude Code is invalid. */
  CLAUDE_CONFIG_INVALID: { category: 'setup', http: 503, severity: 'error', retryable: false },
  /** startup_failure_reason `proxy_invalid` (company machine: check HTTPS_PROXY). */
  CLAUDE_PROXY_INVALID: { category: 'setup', http: 503, severity: 'error', retryable: false },
  /**
   * startup_failure_reason `consumer_terms_review_in_terminal` / `consumer_terms_accept_on_web` (SDK 0.3.335,
   * WP-156): the account has not answered the updated Consumer Terms. `params.reason` says where to answer
   * them; `params.url` (https on claude.ai, from the CLI's message) when they are accepted on the web.
   */
  CLAUDE_TERMS_PENDING: { category: 'setup', http: 503, severity: 'error', retryable: false },
  /**
   * startup_failure_reason `resume_target_not_found` (WP-156): Claude Code found no single conversation to
   * resume – deleted, out of reach for now (folder not readable) or stored twice.
   */
  CLAUDE_RESUME_NOT_FOUND: { category: 'claude', http: 502, severity: 'error', retryable: false },
  // Remote Control (WP-64): the bridge of the installed claude to claude.ai / the Claude app.
  /** The SDK/CLI lacks the (internal) Remote Control methods – CLI too old or too new (runtime check). */
  REMOTE_CONTROL_UNAVAILABLE: { category: 'claude', http: 502, severity: 'warning', retryable: false },
  /** Control error `remote_control_auth`: claude must sign in again (`claude` in a terminal, `/login`). */
  REMOTE_CONTROL_AUTH: { category: 'claude', http: 502, severity: 'warning', retryable: true },
  /** Control error / bridge state `remote_control_policy_disabled`: blocked by the organization. */
  REMOTE_CONTROL_POLICY_DISABLED: { category: 'claude', http: 502, severity: 'warning', retryable: false },
  /**
   * Switching on failed or the connection was lost (`params.reason`: the CLI's error code or
   * `failure_kind`, e.g. `remote_control_terminal`, `timeout`, `terminal`; `params.detail`).
   */
  REMOTE_CONTROL_FAILED: { category: 'claude', http: 502, severity: 'warning', retryable: true },
  // Login from Parallax (WP-70): the CLI's OAuth flow through internal SDK control requests.
  /** The SDK/CLI lacks the (internal) login methods – CLI too old or too new (runtime check). */
  LOGIN_UNAVAILABLE: { category: 'setup', http: 503, severity: 'warning', retryable: false },
  /**
   * The login did not finish (`params.reason`: `expired` = no active flow / timed out, `code` = the
   * code was refused, `process` = the login process ended, `url` = no usable link, `failed` = other).
   * Never carries the CLI's text (it may name the account).
   */
  LOGIN_FAILED: { category: 'setup', http: 503, severity: 'error', retryable: true },
  /** Managed settings forbid this login here (`forceLoginMethod`, `allowedProviders`). */
  LOGIN_BLOCKED: { category: 'setup', http: 503, severity: 'error', retryable: false },
  // Windows integration (Phase 2, ADR-109/110) – host warnings. `params.reason`: free text, or
  // 'foreign' = a `Parallax.lnk` / `parallax:` key of the user or another program, never replaced
  // (R4-11, ADR-133; the settings explain it).
  AUTOSTART_FAILED: { category: 'internal', http: 500, severity: 'warning', retryable: true },
  PROTOCOL_HANDLER_FAILED: { category: 'internal', http: 500, severity: 'warning', retryable: true },
  // store (B Persistenz)
  STORE_CORRUPT_QUARANTINED: { category: 'store', http: 500, severity: 'warning', retryable: false },
  STORE_WRITE_FAILED: { category: 'store', http: 500, severity: 'error', retryable: true },
  STORE_MIGRATION_FAILED: { category: 'store', http: 500, severity: 'error', retryable: false },
  /**
   * A store file has a newer `schemaVersion` than this build supports (written by a newer
   * Parallax): the server does not start and leaves the file untouched – "update Parallax"
   * (`params.file`, `version`, `supported`; R1-06, ADR-020).
   */
  STORE_VERSION_TOO_NEW: { category: 'store', http: 500, severity: 'error', retryable: false },
  // updates in the app (WP-87, docs/wp/WP-87.md §1.5) – never category `setup` (no setup screen)
  /** `params.reason`: network, timeout, http (+ `status`), too_large, schema, url. */
  UPDATE_CHECK_FAILED: { category: 'internal', http: 502, severity: 'warning', retryable: true },
  /** `params.reason`: network, timeout, http (+ `status`), size, hash, disk. */
  UPDATE_DOWNLOAD_FAILED: { category: 'internal', http: 502, severity: 'error', retryable: true },
  /** `params.file`: `latest.json` | `release.json`. */
  UPDATE_INVALID_SIGNATURE: { category: 'validation', http: 400, severity: 'error', retryable: false },
  /** `params.reason`: zip, layout, files, version, same_version, too_large. */
  UPDATE_INVALID_PACKAGE: { category: 'validation', http: 400, severity: 'error', retryable: false },
  UPDATE_SDK_FAILED: { category: 'internal', http: 502, severity: 'error', retryable: true },
  /** No installation (checkout, `pnpm dev`): updates via git. */
  UPDATE_NOT_PACKAGED: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** Another update step runs (`params.status`: the running step, or `locked` – the install lock is held elsewhere). */
  UPDATE_BUSY: { category: 'conflict', http: 409, severity: 'warning', retryable: true },
  /** The new version needs a newer Node.js (`params.required`, `actual`). */
  UPDATE_NODE_TOO_OLD: { category: 'conflict', http: 409, severity: 'error', retryable: false },
  /** An older version with other store schemas and no matching backup (`params.version`). */
  UPDATE_DOWNGRADE_BLOCKED: { category: 'conflict', http: 409, severity: 'error', retryable: false },
  /** `params.version`, `reason` ∈ UPDATE_RESTART_FAILED_REASONS. */
  UPDATE_RESTART_FAILED: { category: 'internal', http: 500, severity: 'error', retryable: true },
  // several computers (WP-76, docs/wp/WP-76.md §C.4) – never category `setup` (no setup screen)
  /** The other computer cannot be reached (`params.reason`: network, timeout, refused, tls, closed; WP-120: key, store). */
  HOST_UNREACHABLE: { category: 'internal', http: 502, severity: 'warning', retryable: true },
  /** Other Parallax or protocol version (`params.version`, `protocol` of the other side). */
  HOST_INCOMPATIBLE: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /**
   * The other computer no longer accepts this coupling (unpaired, key renewed, coupled elsewhere; WP-120:
   * `params.reason` HOST_REVOKED_REASONS when it said why).
   */
  HOST_REVOKED: { category: 'auth', http: 403, severity: 'warning', retryable: false },
  /** Unknown `hostId` of the controlling computer's list. */
  HOST_NOT_FOUND: { category: 'not_found', http: 404, severity: 'error', retryable: false },
  /** Wrong pairing code, or the check of the pairing failed (indistinguishable on purpose). */
  PAIRING_INVALID: { category: 'auth', http: 401, severity: 'error', retryable: false },
  /** No open pairing window (expired, used up, closed after too many failures). */
  PAIRING_EXPIRED: { category: 'auth', http: 401, severity: 'error', retryable: false },
  PAIRING_RATE_LIMITED: { category: 'auth', http: 429, severity: 'warning', retryable: true },
  /** Remote access could not start (`params.reason`: port_in_use, bind, tls_unsupported, listen). */
  REMOTE_ACCESS_FAILED: { category: 'internal', http: 500, severity: 'error', retryable: true },
  /** Wrong role for the command, or a role switch while the old role still has couplings (`params.role`). */
  REMOTE_ROLE_CONFLICT: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** DPAPI (Windows key store) is not usable – no sharing and no coupling without it. */
  REMOTE_KEYSTORE_UNAVAILABLE: { category: 'internal', http: 500, severity: 'error', retryable: false },
  /** The command is not available from another computer (`params.command`). */
  REMOTE_NOT_ALLOWED: { category: 'auth', http: 403, severity: 'warning', retryable: false },
  /** The draft exceeds LIMITS.draftChars / draftTotalChars. */
  DRAFT_TOO_LARGE: { category: 'validation', http: 413, severity: 'warning', retryable: false },
  // Ausbau 1 (WP-110, docs/wp/WP-110.md §4; ADR-250 … 256). Params: `gitFailedParamsSchema` …
  /** No usable `git` for the session (absolute `git` from the session's PATH, ADR-252). */
  GIT_NOT_FOUND: { category: 'setup', http: 503, severity: 'warning', retryable: false },
  /** The folder is not inside a git repository (`params.path`). */
  NOT_A_GIT_REPO: { category: 'validation', http: 400, severity: 'warning', retryable: false },
  /**
   * A git call failed (`params.op` ∈ GIT_OPERATIONS; optional `params.exitCode`, `params.detail` = the
   * first line of git's message, scrubbed, ≤ 300 chars). `op: 'teardown'` = the teardown command of the
   * project ended with an exit code ≠ 0 (`worktree.remove` again with `skipTeardown`, ADR-251).
   */
  GIT_FAILED: { category: 'internal', http: 500, severity: 'error', retryable: true },
  /** `git push` failed (`params.reason` ∈ GIT_PUSH_FAILED_REASONS; `auth` → "Push in terminal"). */
  GIT_PUSH_FAILED: { category: 'internal', http: 502, severity: 'error', retryable: true },
  /** The worktree folder exists already (`params.path`). */
  WORKTREE_EXISTS: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /** The branch exists already (`params.branch`). */
  BRANCH_EXISTS: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /**
   * The worktree has open work (`params.dirtyFiles`, `params.unpushedCommits`) – removing it needs
   * `force` (the cleanup dialog asks first, ADR-250).
   */
  WORKTREE_DIRTY: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /**
   * The content search failed (`params.reason`: `superseded` = a newer `search.query` of the same
   * window replaced it – the window ignores this one; `timeout`, `worker`, `failed`).
   */
  SEARCH_FAILED: { category: 'internal', http: 500, severity: 'warning', retryable: true },
  /** An elicitation form the card cannot fill was accepted (`params.reason` = `unsupported` of the decision). */
  ELICITATION_UNSUPPORTED: { category: 'validation', http: 400, severity: 'warning', retryable: false },
  // plan review (WP-141, ADR-294)
  /** `decision.reviewPlan` while a review of the same decision runs. */
  PLAN_REVIEW_BUSY: { category: 'conflict', http: 409, severity: 'warning', retryable: false },
  /**
   * The review ended without a usable result (`params.reason`: `budget` = cost cap reached, `turns` =
   * turn cap reached, `timeout` = wall-clock cap, `output` = no valid answer in the agreed form,
   * `process` = the CLI ended or could not start, `failed` = other). Claude's own failures (login,
   * rate limit, model) keep their codes.
   */
  PLAN_REVIEW_FAILED: { category: 'claude', http: 502, severity: 'warning', retryable: true },
  // client-side only (never sent by a server)
  CONNECTION_LOST: { category: 'client', http: 0, severity: 'warning', retryable: true },
  COMMAND_TIMEOUT: { category: 'client', http: 0, severity: 'warning', retryable: true },
  // last resort
  INTERNAL_ERROR: { category: 'internal', http: 500, severity: 'error', retryable: true },
} as const satisfies Record<string, ErrorSpec>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

/** `UPDATE_RESTART_FAILED.params.reason` (WP-87 §1.5): where the switch to a version stopped. */
export const UPDATE_RESTART_FAILED_REASONS = [
  'spawn',
  'handshake',
  'lock',
  'package',
  'backup',
  'port',
  'timeout',
  'exited',
  'store_too_new',
] as const;
export type UpdateRestartFailedReason = (typeof UPDATE_RESTART_FAILED_REASONS)[number];

/** WP-110: `GIT_FAILED.params.op` – which git step failed (the UI names it). */
export const GIT_OPERATIONS = [
  'status',
  'diff',
  'commit',
  'branch_create',
  'branch_switch',
  'branch_delete',
  // WP-151: `git.branches`.
  'branch_list',
  'push',
  'worktree_add',
  'worktree_remove',
  'worktree_list',
  'setup',
  'teardown',
] as const;
export type GitOperation = (typeof GIT_OPERATIONS)[number];

/** WP-110: `GIT_PUSH_FAILED.params.reason`. */
export const GIT_PUSH_FAILED_REASONS = ['auth', 'rejected', 'network', 'other'] as const;
export type GitPushFailedReason = (typeof GIT_PUSH_FAILED_REASONS)[number];

/** WP-110: `SEARCH_FAILED.params.reason`. */
export const SEARCH_FAILED_REASONS = ['superseded', 'timeout', 'worker', 'failed'] as const;
export type SearchFailedReason = (typeof SEARCH_FAILED_REASONS)[number];

/** Params of the WP-110 codes (producers build them with these; the UI reads them tolerantly). */
export const gitFailedParamsSchema = z.object({
  op: z.enum(GIT_OPERATIONS),
  exitCode: z.number().int().optional(),
  detail: z.string().max(300).optional(),
});
export const gitPushFailedParamsSchema = z.object({
  reason: z.enum(GIT_PUSH_FAILED_REASONS),
  detail: z.string().max(300).optional(),
});
export const notAGitRepoParamsSchema = z.object({ path: z.string() });
export const worktreeExistsParamsSchema = z.object({ path: z.string() });
export const branchExistsParamsSchema = z.object({ branch: z.string() });
export const worktreeDirtyParamsSchema = z.object({
  dirtyFiles: z.number().int().nonnegative(),
  unpushedCommits: z.number().int().nonnegative(),
});
export const searchFailedParamsSchema = z.object({ reason: z.enum(SEARCH_FAILED_REASONS) });
export const elicitationUnsupportedParamsSchema = z.object({ reason: z.string().max(500) });

/** WP-141: `PLAN_REVIEW_FAILED.params.reason`. */
export const PLAN_REVIEW_FAILED_REASONS = [
  'budget',
  'turns',
  'timeout',
  'output',
  'process',
  'failed',
] as const;
export type PlanReviewFailedReason = (typeof PLAN_REVIEW_FAILED_REASONS)[number];
export const planReviewFailedParamsSchema = z.object({ reason: z.enum(PLAN_REVIEW_FAILED_REASONS) });

/** All codes in catalog order. The only allowed type assertion of the contracts (type-tested). */
export const ERROR_CODES = Object.keys(ERROR_CATALOG) as ErrorCode[];

export const errorCodeSchema = z.enum(ERROR_CODES);

/** Wire error: code + interpolation params. `message` is English, for logs/dev tools only, never shown. */
export const errorPayloadSchema = z.object({
  code: errorCodeSchema,
  params: paramsSchema.default({}),
  message: z.string().max(2000).optional(),
});
export type ErrorPayload = z.infer<typeof errorPayloadSchema>;

/** Persisted/displayed error info (Entry.lastError, error items). */
export const errorInfoSchema = errorPayloadSchema.extend({ at: isoDateTimeSchema });
export type ErrorInfo = z.infer<typeof errorInfoSchema>;

export function errorSpec(code: ErrorCode): ErrorSpec {
  return ERROR_CATALOG[code];
}

/** Setup errors make the UI show the setup screen / hint (C.5). */
export function isSetupError(code: ErrorCode): boolean {
  return ERROR_CATALOG[code].category === 'setup';
}

export function makeError(code: ErrorCode, params: Params = {}, message?: string): ErrorPayload {
  return message === undefined ? { code, params } : { code, params, message };
}

const STARTUP_FAILURE_CODES: Readonly<Record<string, ErrorCode>> = {
  shell_tool_missing: 'SHELL_TOOL_MISSING',
  cwd_unavailable: 'CWD_UNAVAILABLE',
  cli_version_too_old: 'CLAUDE_VERSION_TOO_OLD',
  org_pin_api_key_conflict: 'CLAUDE_ORG_POLICY',
  provider_not_allowed: 'CLAUDE_ORG_POLICY',
  org_verify_failed: 'CLAUDE_ORG_POLICY',
  org_pin_mismatch: 'CLAUDE_ORG_POLICY',
  managed_settings_invalid: 'CLAUDE_ORG_POLICY',
  remote_settings_required_unavailable: 'CLAUDE_ORG_POLICY',
  org_config_required_unavailable: 'CLAUDE_ORG_POLICY',
  org_config_refused: 'CLAUDE_ORG_POLICY',
  gateway_signin_required: 'CLAUDE_AUTH_FAILED',
  gateway_access_denied: 'CLAUDE_AUTH_FAILED',
  session_held_by_background: 'SESSION_HELD_ELSEWHERE',
  // Phase 3 (SDK 0.3.322, WP-50 §4.3); other new reasons stay CLAUDE_STARTUP_FAILED.
  config_file_invalid: 'CLAUDE_CONFIG_INVALID',
  proxy_invalid: 'CLAUDE_PROXY_INVALID',
  sandbox_required_unavailable: 'CLAUDE_ORG_POLICY',
  // SDK 0.3.335 (WP-156); reached only with CLAUDE_CODE_STARTUP_FAILURE_RESULTS (claude/env.ts).
  consumer_terms_review_in_terminal: 'CLAUDE_TERMS_PENDING',
  consumer_terms_accept_on_web: 'CLAUDE_TERMS_PENDING',
  resume_target_not_found: 'CLAUDE_RESUME_NOT_FOUND',
  sideload_flags_disabled: 'CLAUDE_ORG_POLICY',
};

const ASSISTANT_ERROR_CODES: Readonly<Record<string, ErrorCode>> = {
  authentication_failed: 'CLAUDE_AUTH_FAILED',
  oauth_org_not_allowed: 'CLAUDE_AUTH_FAILED',
  account_on_hold: 'CLAUDE_AUTH_FAILED',
  verification_required: 'CLAUDE_AUTH_FAILED',
  cloud_credential_error: 'CLAUDE_AUTH_FAILED',
  billing_error: 'CLAUDE_BILLING',
  rate_limit: 'RATE_LIMIT_REJECTED',
  overloaded: 'API_OVERLOADED',
  invalid_request: 'API_INVALID_REQUEST',
  model_not_found: 'MODEL_NOT_FOUND',
  max_output_tokens: 'API_MAX_OUTPUT_TOKENS',
};

function lookup(table: Readonly<Record<string, ErrorCode>>, key: string, fallback: ErrorCode): ErrorCode {
  return Object.hasOwn(table, key) ? (table[key] ?? fallback) : fallback;
}

/**
 * C.5: `result.startup_failure_reason` (SDKStartupFailureReason as plain string) → code.
 * Unknown reasons → CLAUDE_STARTUP_FAILED. Callers pass the raw value as `params.reason`.
 */
export function errorCodeForStartupFailure(reason: string): ErrorCode {
  return lookup(STARTUP_FAILURE_CODES, reason, 'CLAUDE_STARTUP_FAILED');
}

/**
 * C.5: `assistant.error` (SDKAssistantMessageError as plain string) → code.
 * `server_error`, `unknown` and unknown values → API_ERROR. Callers pass the raw value as `params.reason`.
 */
export function errorCodeForAssistantError(error: string): ErrorCode {
  return lookup(ASSISTANT_ERROR_CODES, error, 'API_ERROR');
}

/** Values of `params.reason` for PROFILE_ARG_INVALID (R0-04, WP-11 parseProfileArgs). */
export const PROFILE_ARG_INVALID_REASONS = [
  /** Flag needs a value, none given. */
  'missing_value',
  /** Boolean flag got a value. */
  'unexpected_value',
  /** C.12: one value per flag – repeated flags are not allowed. */
  'duplicate',
  /** Value does not parse (e.g. unknown permission mode). */
  'invalid_value',
  /** Empty argument or a value without a flag. */
  'not_a_flag',
] as const;
export type ProfileArgInvalidReason = (typeof PROFILE_ARG_INVALID_REASONS)[number];

/** `rate_limit_info.errorCode` value that means "no credits / billing" (WP-02 §4). */
export const CREDITS_REQUIRED_ERROR = 'credits_required';

/** `rate_limit_info.errorCode` → code: `credits_required` → CLAUDE_BILLING, anything else → RATE_LIMIT_REJECTED. */
export function errorCodeForRateLimitError(errorCode: string): ErrorCode {
  return errorCode === CREDITS_REQUIRED_ERROR ? 'CLAUDE_BILLING' : 'RATE_LIMIT_REJECTED';
}
