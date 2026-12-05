/**
 * WP-146 (ADR-299): the setup file of `parallax setup <file>` – profiles, projects, favorites, folder
 * icons, the settings worth it on a server without desktop, and "Share". Written by hand or by a
 * configuration tool (Ansible, `to_nice_json`); every object is strict, so a misspelt key is an error
 * instead of a silently ignored line.
 *
 * Applied once per data folder (the marker `setup.json`, `setupMarkerFileSchema`); `--force` applies it
 * again. Without `--force` the entries of the file join what is there (same path or profile name: the
 * file wins); with `--force` the lists the file names (projects, favorites, folder icons) replace the
 * existing ones whole. Profiles are matched by name (case-insensitive) and never deleted.
 *
 * The wire form (`launcherSetupRequestSchema` in http.ts) carries the pictures as base64 – the launcher
 * reads the files, the server checks them again.
 */
import { z } from 'zod';
import {
  LIMITS,
  effortLevelSchema,
  isoDateTimeSchema,
  modelNameSchema,
  permissionModeSchema,
} from './common';
import { errorPayloadSchema } from './errors';
import {
  DEFAULT_FAVORITE_SYMBOL,
  FOLDER_IMAGE_MAX_BYTES,
  favoriteSymbolSchema,
  idleSleepSchema,
  npmRegistryUrlSchema,
  profileColorSchema,
  profileInputSchema,
  projectSettingsSchema,
  remoteControlNewSessionsSchema,
  shellKindSchema,
} from './model';

export const SETUP_SCHEMA_VERSION = 1;

/** Profiles of one setup file. */
export const SETUP_PROFILES_MAX = 50;

const pathSchema = z.string().min(1).max(LIMITS.pathChars);
const profileNameSchema = z.string().trim().min(1).max(60);

/** The comparison key of a profile name (the file names profiles, the server knows ids). */
export function setupProfileKey(name: string): string {
  return name.trim().toLowerCase();
}

/** One profile: created, or the existing profile of that name (case-insensitive) is overwritten. */
export const setupProfileSchema = z.strictObject({
  name: profileNameSchema,
  color: profileColorSchema.default('slate'),
  /** Becomes the default profile (at most one profile of the file). */
  default: z.boolean().default(false),
  /** Absolute path of `claude`; null = found like the built-in profile does. */
  executable: pathSchema.nullable().default(null),
  /** → CLAUDE_CONFIG_DIR; null = the user's `~/.claude`. */
  configDir: pathSchema.nullable().default(null),
  /** Plain text, `${env:NAME}` allowed (like the profile editor). */
  env: profileInputSchema.shape.env.default({}),
  contextWindow: profileInputSchema.shape.contextWindow.default(null),
  /** One argument per entry, unquoted. */
  args: profileInputSchema.shape.args.default([]),
  passRawArgs: z.boolean().default(false),
  /** Preselection of "New session"; null = Claude's own. */
  defaults: z
    .strictObject({
      model: modelNameSchema.nullable().default(null),
      permissionMode: permissionModeSchema.nullable().default(null),
      effort: effortLevelSchema.nullable().default(null),
    })
    .default({ model: null, permissionMode: null, effort: null }),
});
export type SetupProfile = z.infer<typeof setupProfileSchema>;

/** Settings of one project (a git repository); key = its root exactly as git reports it. */
export const setupProjectSchema = z.strictObject(projectSettingsSchema.shape);
export type SetupProject = z.infer<typeof setupProjectSchema>;

const folderLookFields = {
  /** The folder exactly as a session there gets it as `cwd`. */
  path: pathSchema,
  /** Short name; '' = the folder's name. */
  name: z.string().max(LIMITS.favoriteNameChars).default(''),
  symbol: favoriteSymbolSchema.default(DEFAULT_FAVORITE_SYMBOL),
  /** One or two letters instead of the symbol; '' = the symbol. */
  text: z.string().max(LIMITS.favoriteTextChars).default(''),
  color: profileColorSchema.default('blue'),
  /**
   * A picture in any format the UI takes – absolute or relative to the setup file; null = symbol or
   * letters. The launcher decodes it and brings it to the stored size (`FOLDER_IMAGE_EDGE_PX`,
   * `server/setup/picture.ts`, ADR-300); on the wire it is that PNG.
   */
  image: pathSchema.nullable().default(null),
};

/** A favorite folder; `profile` = the name of a profile of the file or of this computer (null = default). */
export const setupFavoriteSchema = z.strictObject({
  ...folderLookFields,
  profile: profileNameSchema.nullable().default(null),
});
export type SetupFavorite = z.infer<typeof setupFavoriteSchema>;

/** The look of a folder that is no favorite. */
export const setupFolderIconSchema = z.strictObject(folderLookFields);
export type SetupFolderIcon = z.infer<typeof setupFolderIconSchema>;

/**
 * Settings that matter on a server (each optional; nested objects join the current values field by
 * field). Window settings (language, theme, zoom, notifications, editor) stay with the controlling
 * computer; the server port belongs to the service (`parallax service install --port=…`).
 */
export const setupSettingsSchema = z.strictObject({
  idleSleep: z
    .strictObject({
      enabled: idleSleepSchema.shape.enabled.optional(),
      minutes: idleSleepSchema.shape.minutes.optional(),
    })
    .optional(),
  promptSuggestions: z.boolean().optional(),
  remoteControl: z.strictObject({ newSessions: remoteControlNewSessionsSchema }).optional(),
  updates: z
    .strictObject({
      check: z.boolean().optional(),
      registry: npmRegistryUrlSchema.nullable().optional(),
    })
    .optional(),
  /** Only from this computer (a coupled one may not change it, WP-109): the default shell. */
  console: z.strictObject({ defaultShell: shellKindSchema }).optional(),
});
export type SetupSettings = z.infer<typeof setupSettingsSchema>;

/** "Share" (Several computers): on/off, port and address of the listener. */
export const setupShareSchema = z.strictObject({
  enabled: z.boolean().default(true),
  port: z.number().int().min(1024).max(65535).optional(),
  bindAddress: z.ipv4().optional(),
});
export type SetupShare = z.infer<typeof setupShareSchema>;

/** Duplicates of `keys` (exact) as `[index, key]` of every later occurrence. */
function duplicates(keys: readonly string[]): [number, string][] {
  const seen = new Set<string>();
  const found: [number, string][] = [];
  keys.forEach((key, index) => {
    if (seen.has(key)) found.push([index, key]);
    seen.add(key);
  });
  return found;
}

export const setupDocumentSchema = z
  .strictObject({
    schemaVersion: z.literal(SETUP_SCHEMA_VERSION),
    profiles: z.array(setupProfileSchema).max(SETUP_PROFILES_MAX).optional(),
    projects: z
      .record(pathSchema, setupProjectSchema)
      .refine((projects) => Object.keys(projects).length <= LIMITS.projectsMax, 'too many projects')
      .optional(),
    favorites: z.array(setupFavoriteSchema).max(LIMITS.favoritesMax).optional(),
    folderIcons: z.array(setupFolderIconSchema).max(LIMITS.folderIconsMax).optional(),
    settings: setupSettingsSchema.optional(),
    share: setupShareSchema.optional(),
  })
  .superRefine((doc, ctx) => {
    const profiles = doc.profiles ?? [];
    for (const [index] of duplicates(profiles.map((profile) => setupProfileKey(profile.name)))) {
      ctx.addIssue({ code: 'custom', path: ['profiles', index, 'name'], message: 'duplicate profile name' });
    }
    profiles.forEach((profile, index) => {
      if (profile.default && profiles.findIndex((other) => other.default) !== index) {
        ctx.addIssue({
          code: 'custom',
          path: ['profiles', index, 'default'],
          message: 'more than one default',
        });
      }
    });
    for (const list of ['favorites', 'folderIcons'] as const) {
      for (const [index] of duplicates((doc[list] ?? []).map((entry) => entry.path))) {
        ctx.addIssue({ code: 'custom', path: [list, index, 'path'], message: 'duplicate path' });
      }
    }
  });
export type SetupDocument = z.infer<typeof setupDocumentSchema>;

/** Largest base64 text of one picture (`FOLDER_IMAGE_MAX_BYTES`). */
export const SETUP_IMAGE_BASE64_MAX_CHARS = Math.ceil(FOLDER_IMAGE_MAX_BYTES / 3) * 4;

/** What a setup run touches (the answer lists one change per entry). */
export const SETUP_AREAS = ['profile', 'project', 'favorite', 'folderIcon', 'setting', 'share'] as const;
export const setupAreaSchema = z.enum(SETUP_AREAS);
export type SetupArea = z.infer<typeof setupAreaSchema>;

/** `set` = a setting or "Share"; `remove` = an entry `--force` dropped because the file lacks it. */
export const SETUP_ACTIONS = ['create', 'update', 'set', 'remove'] as const;
export const setupActionSchema = z.enum(SETUP_ACTIONS);
export type SetupAction = z.infer<typeof setupActionSchema>;

export const setupChangeSchema = z.object({
  area: setupAreaSchema,
  /** Profile name, folder path, setting name, `on`/`off` for "Share". */
  key: z.string().max(LIMITS.pathChars),
  action: setupActionSchema,
});
export type SetupChange = z.infer<typeof setupChangeSchema>;

/** Longest `field` of a finding: a project key of `LIMITS.pathChars`, JSON-quoted, plus `.shell`. */
export const SETUP_ISSUE_FIELD_MAX = LIMITS.pathChars * 2 + 64;

/**
 * A finding of the server's check: `error` stops the run before anything changes, `warning` is a hint
 * (a folder that does not exist yet, a broad profile argument). `field` names the place in the file
 * (`favorites[2].profile`), `reason` a slug (`unknown_profile`, `path`, `image_too_large` …), `issue`
 * the error behind it where there is one (PATH_REJECTED, a profile finding).
 */
export const setupIssueSchema = z.object({
  level: z.enum(['error', 'warning']),
  field: z.string().max(SETUP_ISSUE_FIELD_MAX),
  reason: z.string().max(100),
  issue: errorPayloadSchema.nullable(),
});
export type SetupIssue = z.infer<typeof setupIssueSchema>;

/** Lines of one answer (every entry of the largest file, removals included, fits). */
export const SETUP_CHANGES_MAX = 1000;
export const SETUP_ISSUES_MAX = 500;

export const SETUP_MARKER_SCHEMA_VERSION = 1;

/**
 * `PARALLAX_HOME/setup.json`: this data folder was set up by `parallax setup` (only a run that
 * finished writes it). Without `--force` a later run changes nothing; `documentHash` tells whether the
 * file is still the one applied then.
 */
export const setupMarkerFileSchema = z.object({
  schemaVersion: z.literal(SETUP_MARKER_SCHEMA_VERSION),
  appliedAt: isoDateTimeSchema,
  appVersion: z.string().min(1).max(64),
  /** SHA-256 (hex) of the document and its pictures as applied. */
  documentHash: z.string().regex(/^[0-9a-f]{64}$/u),
  forced: z.boolean(),
});
export type SetupMarkerFile = z.infer<typeof setupMarkerFileSchema>;
