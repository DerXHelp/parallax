/**
 * WP-146 (ADR-299): `parallax setup` on the server – checks a setup document against this computer and
 * applies it through the commands the settings page uses (`profile.save`, `profile.setDefault`,
 * `settings.update`, `multiHost.configure`), as the local user (the console may only change from here,
 * WP-109). Once per data folder (marker `setup.json`, marker.ts); `force` applies again and lets the
 * lists of the file replace the existing ones whole.
 *
 * Everything is checked first – paths by the host's rules, profile findings (`profile.validate`),
 * profile references, pictures, shells, limits, the role – and one error changes nothing (`rejected`).
 * Then: pictures into the blob store, profiles, the default profile, one `settings.update` with every
 * setting and list, "Share", the marker. A command that fails on the way throws its CommandError; what
 * ran before stays and no marker is written, so a second run joins the same entries again.
 */
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { Logger } from 'pino';
import { LIMITS, type BlobId, type ProfileId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { LauncherSetupRequest, LauncherSetupResponse } from '@shared/http';
import {
  FOLDER_IMAGE_EDGE_PX,
  FOLDER_IMAGE_MAX_BYTES,
  profileInputSchema,
  settingsPatchSchema,
  shellKindsFor,
  type Favorite,
  type FolderIcon,
  type HostState,
  type ProfileInput,
  type ProjectSettingsMap,
  type Settings,
  type SettingsPatch,
  type ShellKind,
} from '@shared/model';
import type { PathRules } from '@shared/paths';
import { commandResultSchemas, type Command } from '@shared/protocol';
import {
  SETUP_CHANGES_MAX,
  SETUP_ISSUE_FIELD_MAX,
  SETUP_ISSUES_MAX,
  setupProfileKey,
  type SetupArea,
  type SetupChange,
  type SetupDocument,
  type SetupFavorite,
  type SetupFolderIcon,
  type SetupIssue,
  type SetupProfile,
} from '@shared/setup';
import { pngSize, sniffImageType } from '../lib/images';
import { logger as rootLogger } from '../lib/logger';
import { HOST_PATH_RULES, fsErrorCode } from '../lib/paths';
import type { BlobStore, CommandContext } from '../sync/ports';
import { readSetupMarker, writeSetupMarker } from './marker';

/** The engine as the setup needs it (the session manager; the route of `parallax remote` uses it too). */
export interface SetupTarget {
  hostState(): HostState;
  handleCommand(cmd: Command, ctx: CommandContext): Promise<unknown>;
}

/** What is at a path: a folder, nothing, something else, or unknown (no permission …). */
export type FolderKind = 'dir' | 'missing' | 'file' | 'unknown';

export interface SetupDeps {
  target: SetupTarget;
  blobs: Pick<BlobStore, 'put'>;
  home: string;
  appVersion: string;
  /** A fresh context per run, access `local`. */
  context: () => CommandContext;
  /** Default `HOST_PATH_RULES`. */
  rules?: PathRules;
  /** Default: `stat` (follows links). */
  probe?: (path: string) => Promise<FolderKind>;
  now?: () => Date;
  logger?: Logger;
}

const PNG_MEDIA_TYPE = 'image/png';

/** The change of one list entry (setting changes are `set`). */
interface EntryChange {
  key: string;
  action: 'create' | 'update' | 'remove';
}

async function statProbe(file: string): Promise<FolderKind> {
  try {
    return (await stat(file)).isDirectory() ? 'dir' : 'file';
  } catch (error) {
    const code = fsErrorCode(error);
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unknown';
  }
}

/** SHA-256 of the document and its pictures (the marker remembers which file was applied). */
export function setupDocumentHash(request: Pick<LauncherSetupRequest, 'document' | 'images'>): string {
  const images = Object.entries(request.images)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, data]) => [key, createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex')]);
  return createHash('sha256')
    .update(JSON.stringify({ document: request.document, images }))
    .digest('hex');
}

/** A profile of the file: the existing one of that name, or a new one. */
interface ProfileStep {
  index: number;
  file: SetupProfile;
  existingId: ProfileId | null;
  input: ProfileInput;
}

/** Whose id a favorite gets: a profile of the file (saved first), an existing one, or the default. */
type ProfileRef = { kind: 'file'; index: number } | { kind: 'existing'; id: ProfileId } | { kind: 'none' };

interface Picture {
  bytes: Buffer;
  size: { width: number; height: number };
  name: string;
}

interface Plan {
  changes: SetupChange[];
  issues: SetupIssue[];
  profiles: ProfileStep[];
  /** Index (into the file's profiles) of the new default profile. */
  defaultIndex: number | null;
  favoriteRefs: ProfileRef[];
  pictures: Map<string, Picture>;
  share: Extract<Command, { name: 'multiHost.configure' }> | null;
}

class Checker {
  readonly issues: SetupIssue[] = [];

  error(field: string, reason: string, issue: ErrorPayload | null = null): void {
    this.issues.push({ level: 'error', field: field.slice(0, SETUP_ISSUE_FIELD_MAX), reason, issue });
  }

  warning(field: string, reason: string, issue: ErrorPayload | null = null): void {
    this.issues.push({ level: 'warning', field: field.slice(0, SETUP_ISSUE_FIELD_MAX), reason, issue });
  }
}

/**
 * Joins `incoming` into `current` (same path by the host's rules: the file's entry takes the place of the
 * old one; new ones at the end) – or, with `force`, `incoming` alone. The change per path, removals too.
 */
function mergeFolderList<T extends { path: string }>(
  current: readonly T[],
  incoming: readonly T[],
  force: boolean,
  rules: PathRules,
): { list: T[]; changes: EntryChange[] } {
  const known = (entry: { path: string }, list: readonly { path: string }[]): boolean =>
    list.some((other) => rules.equal(other.path, entry.path));
  const changes = incoming.map((entry): EntryChange => ({
    key: entry.path,
    action: known(entry, current) ? 'update' : 'create',
  }));
  if (force) {
    for (const entry of current) {
      if (!known(entry, incoming)) changes.push({ key: entry.path, action: 'remove' });
    }
    return { list: [...incoming], changes };
  }
  const list = current.map((entry) => incoming.find((other) => rules.equal(other.path, entry.path)) ?? entry);
  list.push(...incoming.filter((entry) => !known(entry, current)));
  return { list, changes };
}

/**
 * `projects` of the file into the current map, or – with `force` – instead of it. A key is matched by the
 * host's path rules and an existing spelling wins, like the settings page does (`projectKeyFor`):
 * `C:/work/shop` of the file updates `C:\work\shop` instead of adding a second key.
 */
function mergeProjects(
  current: ProjectSettingsMap,
  incoming: ProjectSettingsMap,
  force: boolean,
  rules: PathRules,
): { map: ProjectSettingsMap; changes: EntryChange[] } {
  const existing = (key: string): string | undefined =>
    Object.hasOwn(current, key)
      ? key
      : Object.keys(current).find((other) => rules.key(other) === rules.key(key));
  const changes: EntryChange[] = [];
  const matched = new Set<string>();
  const map: ProjectSettingsMap = force ? {} : { ...current };
  for (const [key, settings] of Object.entries(incoming)) {
    const old = existing(key);
    if (old !== undefined) matched.add(old);
    changes.push({ key: old ?? key, action: old === undefined ? 'create' : 'update' });
    map[old ?? key] = settings;
  }
  if (force) {
    for (const key of Object.keys(current)) if (!matched.has(key)) changes.push({ key, action: 'remove' });
  }
  return { map, changes };
}

/** A repository root as git reports it: no trailing separator, no doubled `/` (Linux). */
function projectKeyIssue(key: string, rules: PathRules): boolean {
  if (rules.flavor === 'posix') return rules.key(key) !== key;
  return /[\\/]$/u.test(key) && !/^[A-Za-z]:[\\/]$/u.test(key);
}

function pictureName(key: string): string {
  return key.split(/[\\/]/u).pop()?.slice(0, 200) ?? 'image.png';
}

function profileInput(file: SetupProfile, existingId: ProfileId | null): ProfileInput {
  return {
    ...(existingId === null ? {} : { id: existingId }),
    name: file.name,
    color: file.color,
    executable: file.executable === null ? { kind: 'auto' } : { kind: 'path', path: file.executable },
    configDir: file.configDir,
    env: file.env,
    contextWindow: file.contextWindow,
    args: file.args,
    passRawArgs: file.passRawArgs,
    defaults: file.defaults,
  };
}

async function checkProfiles(
  doc: SetupDocument,
  state: HostState,
  deps: SetupDeps,
  ctx: CommandContext,
  check: Checker,
): Promise<ProfileStep[]> {
  const steps: ProfileStep[] = [];
  for (const [index, file] of (doc.profiles ?? []).entries()) {
    const field = `profiles[${String(index)}]`;
    const matches = state.profiles.filter(
      (profile) => setupProfileKey(profile.name) === setupProfileKey(file.name),
    );
    if (matches.length > 1) {
      check.error(`${field}.name`, 'ambiguous_profile');
      continue;
    }
    const existingId = matches[0]?.id ?? null;
    const parsed = profileInputSchema.safeParse(profileInput(file, existingId));
    if (!parsed.success) {
      check.error(
        field,
        'profile',
        makeError('VALIDATION_FAILED', { reason: parsed.error.issues[0]?.message ?? '' }),
      );
      continue;
    }
    const validated = commandResultSchemas['profile.validate'].parse(
      await deps.target.handleCommand({ name: 'profile.validate', profile: parsed.data }, ctx),
    );
    for (const finding of validated.issues) {
      if (finding.level === 'info') continue;
      const sub = finding.issue.params.field;
      const at = typeof sub === 'string' && sub !== '' ? `${field}.${sub}` : field;
      if (finding.level === 'error') check.error(at, 'profile', finding.issue);
      else check.warning(at, 'profile', finding.issue);
    }
    steps.push({ index, file, existingId, input: parsed.data });
  }
  return steps;
}

/** Path rules, the folder there (a hint only), and – for a project – its `.git`. */
async function checkFolder(
  field: string,
  folder: string,
  kind: 'folder' | 'project',
  rules: PathRules,
  probe: (path: string) => Promise<FolderKind>,
  check: Checker,
): Promise<void> {
  const issue = rules.issue(folder);
  if (issue !== null) {
    check.error(field, 'path', makeError('PATH_REJECTED', { reason: issue }));
    return;
  }
  if (kind === 'project' && projectKeyIssue(folder, rules)) {
    check.error(field, 'not_normalized');
    return;
  }
  const found = await probe(folder);
  if (found === 'missing') check.warning(field, 'missing_folder');
  else if (found === 'file') check.warning(field, 'not_a_folder');
  else if (found === 'dir' && kind === 'project' && (await probe(rules.join(folder, '.git'))) === 'missing') {
    check.warning(field, 'not_a_repository');
  }
}

function checkPicture(
  field: string,
  key: string,
  request: LauncherSetupRequest,
  pictures: Map<string, Picture>,
  check: Checker,
): void {
  if (pictures.has(key)) return;
  const data = request.images[key];
  if (data === undefined) {
    check.error(field, 'image_missing');
    return;
  }
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > FOLDER_IMAGE_MAX_BYTES) {
    check.error(field, 'image_file_too_big');
    return;
  }
  const size = sniffImageType(bytes) === PNG_MEDIA_TYPE ? pngSize(bytes) : null;
  if (size === null) {
    check.error(field, 'image_not_png');
    return;
  }
  if (size.width > FOLDER_IMAGE_EDGE_PX || size.height > FOLDER_IMAGE_EDGE_PX) {
    check.error(field, 'image_too_large');
    return;
  }
  pictures.set(key, { bytes, size, name: pictureName(key) });
}

/** A favorite's `profile`: a profile of the file first, else one of this computer. */
function resolveProfileRef(
  name: string | null,
  field: string,
  doc: SetupDocument,
  state: HostState,
  check: Checker,
): ProfileRef {
  if (name === null) return { kind: 'none' };
  const key = setupProfileKey(name);
  const index = (doc.profiles ?? []).findIndex((profile) => setupProfileKey(profile.name) === key);
  if (index >= 0) return { kind: 'file', index };
  const matches = state.profiles.filter((profile) => setupProfileKey(profile.name) === key);
  if (matches.length === 1 && matches[0] !== undefined) return { kind: 'existing', id: matches[0].id };
  check.error(field, matches.length === 0 ? 'unknown_profile' : 'ambiguous_profile');
  return { kind: 'none' };
}

function checkShell(field: string, shell: ShellKind | null, rules: PathRules, check: Checker): void {
  if (shell !== null && !shellKindsFor(rules.flavor).includes(shell)) check.error(field, 'shell_unavailable');
}

/** Duplicates by the host's rules (the schema only catches identical strings). */
function checkDuplicates(
  list: 'favorites' | 'folderIcons',
  entries: readonly { path: string }[],
  rules: PathRules,
  check: Checker,
): void {
  entries.forEach((entry, index) => {
    if (entries.findIndex((other) => rules.equal(other.path, entry.path)) !== index) {
      check.error(`${list}[${String(index)}].path`, 'duplicate');
    }
  });
}

function folderLook(entry: SetupFolderIcon, blobIds: ReadonlyMap<string, BlobId>): FolderIcon {
  return {
    path: entry.path,
    name: entry.name,
    symbol: entry.symbol,
    text: entry.text,
    color: entry.color,
    image: entry.image === null ? null : (blobIds.get(entry.image) ?? null),
  };
}

function favoriteOf(
  entry: SetupFavorite,
  ref: ProfileRef,
  profileIds: ReadonlyMap<number, ProfileId>,
  blobIds: ReadonlyMap<string, BlobId>,
): Favorite {
  const profileId =
    ref.kind === 'existing' ? ref.id : ref.kind === 'file' ? (profileIds.get(ref.index) ?? null) : null;
  return { ...folderLook(entry, blobIds), profileId };
}

/** The `settings.update` patch: the settings of the file and the merged lists. */
function settingsPatch(
  doc: SetupDocument,
  current: Settings,
  force: boolean,
  rules: PathRules,
  favorites: readonly Favorite[] | null,
  folderIcons: readonly FolderIcon[] | null,
): SettingsPatch {
  const patch: SettingsPatch = {};
  const s = doc.settings;
  if (s?.idleSleep !== undefined) {
    patch.idleSleep = {
      enabled: s.idleSleep.enabled ?? current.idleSleep.enabled,
      minutes: s.idleSleep.minutes ?? current.idleSleep.minutes,
    };
  }
  if (s?.promptSuggestions !== undefined) patch.promptSuggestions = s.promptSuggestions;
  if (s?.remoteControl !== undefined) patch.remoteControl = { newSessions: s.remoteControl.newSessions };
  if (s?.updates !== undefined) {
    patch.updates = {
      check: s.updates.check ?? current.updates.check,
      registry: s.updates.registry === undefined ? current.updates.registry : s.updates.registry,
    };
  }
  if (s?.console !== undefined) patch.console = { ...current.console, defaultShell: s.console.defaultShell };
  if (doc.projects !== undefined)
    patch.projects = mergeProjects(current.projects, doc.projects, force, rules).map;
  if (favorites !== null) patch.favorites = mergeFolderList(current.favorites, favorites, force, rules).list;
  if (folderIcons !== null)
    patch.folderIcons = mergeFolderList(current.folderIcons, folderIcons, force, rules).list;
  return patch;
}

const SETTING_KEYS = ['idleSleep', 'promptSuggestions', 'remoteControl', 'updates', 'console'] as const;

async function plan(request: LauncherSetupRequest, deps: SetupDeps, ctx: CommandContext): Promise<Plan> {
  const { document: doc, force } = request;
  const rules = deps.rules ?? HOST_PATH_RULES;
  const probe = deps.probe ?? statProbe;
  const state = deps.target.hostState();
  const check = new Checker();
  const changes: SetupChange[] = [];
  const add = (area: SetupArea, key: string, action: SetupChange['action']): void => {
    changes.push({ area, key, action });
  };

  const profiles = await checkProfiles(doc, state, deps, ctx, check);
  for (const step of profiles) add('profile', step.file.name, step.existingId === null ? 'create' : 'update');
  const defaultStep = profiles.find((step) => step.file.default);
  if (defaultStep !== undefined) add('profile', defaultStep.file.name, 'set');

  const pictures = new Map<string, Picture>();
  const favoriteRefs: ProfileRef[] = [];
  for (const list of ['favorites', 'folderIcons'] as const) {
    const entries: readonly SetupFolderIcon[] = doc[list] ?? [];
    checkDuplicates(list, entries, rules, check);
    for (const [index, entry] of entries.entries()) {
      const field = `${list}[${String(index)}]`;
      await checkFolder(`${field}.path`, entry.path, 'folder', rules, probe, check);
      if (entry.image !== null) checkPicture(`${field}.image`, entry.image, request, pictures, check);
    }
  }
  for (const [index, entry] of (doc.favorites ?? []).entries()) {
    favoriteRefs.push(
      resolveProfileRef(entry.profile, `favorites[${String(index)}].profile`, doc, state, check),
    );
  }
  const projectKeys = Object.keys(doc.projects ?? {});
  for (const [index, [key, project]] of Object.entries(doc.projects ?? {}).entries()) {
    const field = `projects[${JSON.stringify(key)}]`;
    // The same repository twice in other spellings (case on Windows, `/` and `\`).
    if (projectKeys.findIndex((other) => rules.key(other) === rules.key(key)) !== index) {
      check.error(field, 'duplicate');
    }
    await checkFolder(field, key, 'project', rules, probe, check);
    checkShell(`${field}.shell`, project.shell, rules, check);
  }
  checkShell('settings.console.defaultShell', doc.settings?.console?.defaultShell ?? null, rules, check);

  // Lists and limits after the merge (ids and pictures do not change the paths).
  const blank = new Map<string, BlobId>();
  const favorites =
    doc.favorites?.map((entry) => favoriteOf(entry, { kind: 'none' }, new Map(), blank)) ?? null;
  const folderIcons = doc.folderIcons?.map((entry) => folderLook(entry, blank)) ?? null;
  const patch = settingsPatch(doc, state.settings, force, rules, favorites, folderIcons);
  if (doc.projects !== undefined) {
    for (const change of mergeProjects(state.settings.projects, doc.projects, force, rules).changes) {
      add('project', change.key, change.action);
    }
  }
  if (favorites !== null) {
    for (const change of mergeFolderList(state.settings.favorites, favorites, force, rules).changes) {
      add('favorite', change.key, change.action);
    }
  }
  if (folderIcons !== null) {
    for (const change of mergeFolderList(state.settings.folderIcons, folderIcons, force, rules).changes) {
      add('folderIcon', change.key, change.action);
    }
  }
  for (const key of SETTING_KEYS) if (patch[key] !== undefined) add('setting', key, 'set');
  const sizes = [
    ['favorites', patch.favorites?.length ?? 0, LIMITS.favoritesMax],
    ['folderIcons', patch.folderIcons?.length ?? 0, LIMITS.folderIconsMax],
    ['projects', Object.keys(patch.projects ?? {}).length, LIMITS.projectsMax],
  ] as const;
  for (const [field, size, max] of sizes) if (size > max) check.error(field, 'too_many');
  if (
    !check.issues.some((issue) => issue.level === 'error') &&
    !settingsPatchSchema.safeParse(patch).success
  ) {
    check.error('settings', 'settings');
  }

  let share: Plan['share'] = null;
  if (doc.share !== undefined) {
    const { enabled, port, bindAddress } = doc.share;
    const role = state.multiHost.role;
    if (enabled && role === 'control') {
      check.error('share.enabled', 'role_conflict', makeError('REMOTE_ROLE_CONFLICT'));
    }
    // "Off" only ends a "Share" that is on: never the role "Control other computers".
    if (enabled || role === 'share') {
      share = {
        name: 'multiHost.configure',
        role: enabled ? 'share' : 'off',
        ...(port === undefined ? {} : { port }),
        ...(bindAddress === undefined ? {} : { bindAddress }),
      };
      add('share', enabled ? 'on' : 'off', 'set');
    }
  }

  return {
    changes,
    issues: check.issues,
    profiles,
    defaultIndex: defaultStep?.index ?? null,
    favoriteRefs,
    pictures,
    share,
  };
}

function response(
  outcome: LauncherSetupResponse['outcome'],
  fields: Partial<Omit<LauncherSetupResponse, 'outcome'>> = {},
): LauncherSetupResponse {
  return {
    outcome,
    appliedAt: fields.appliedAt ?? null,
    sameDocument: fields.sameDocument ?? null,
    changes: (fields.changes ?? []).slice(0, SETUP_CHANGES_MAX),
    issues: (fields.issues ?? []).slice(0, SETUP_ISSUES_MAX),
  };
}

/** One run of `parallax setup` (the route serializes runs). */
export async function runSetup(
  request: LauncherSetupRequest,
  deps: SetupDeps,
): Promise<LauncherSetupResponse> {
  const log = deps.logger ?? rootLogger;
  const hash = setupDocumentHash(request);
  const marker = await readSetupMarker(deps.home, log);
  if (marker !== null && !request.force) {
    return response('already', { appliedAt: marker.appliedAt, sameDocument: marker.documentHash === hash });
  }
  const ctx = deps.context();
  const steps = await plan(request, deps, ctx);
  if (steps.issues.some((issue) => issue.level === 'error')) {
    return response('rejected', { changes: steps.changes, issues: steps.issues });
  }
  if (request.check) return response('checked', { changes: steps.changes, issues: steps.issues });

  const run = (cmd: Command): Promise<unknown> => deps.target.handleCommand(cmd, ctx);
  // "Share" first: it is the step that can fail for reasons no check sees (key store, port taken, an
  // address not on this computer) and undoes itself then – so a failure leaves everything unchanged.
  if (steps.share !== null) await run(steps.share);
  const blobIds = new Map<string, BlobId>();
  for (const [key, picture] of steps.pictures) {
    blobIds.set(key, deps.blobs.put(picture.bytes, PNG_MEDIA_TYPE, picture.name, picture.size).blobId);
  }
  const profileIds = new Map<number, ProfileId>();
  for (const step of steps.profiles) {
    const saved = commandResultSchemas['profile.save'].parse(
      await run({ name: 'profile.save', profile: step.input }),
    );
    profileIds.set(step.index, saved.profileId);
  }
  const defaultId = steps.defaultIndex === null ? undefined : profileIds.get(steps.defaultIndex);
  if (defaultId !== undefined) await run({ name: 'profile.setDefault', profileId: defaultId });

  const doc = request.document;
  const favorites =
    doc.favorites?.map((entry, index) =>
      favoriteOf(entry, steps.favoriteRefs[index] ?? { kind: 'none' }, profileIds, blobIds),
    ) ?? null;
  const folderIcons = doc.folderIcons?.map((entry) => folderLook(entry, blobIds)) ?? null;
  const rules = deps.rules ?? HOST_PATH_RULES;
  const patch = settingsPatch(
    doc,
    deps.target.hostState().settings,
    request.force,
    rules,
    favorites,
    folderIcons,
  );
  if (Object.keys(patch).length > 0) await run({ name: 'settings.update', patch });

  const appliedAt = (deps.now?.() ?? new Date()).toISOString();
  await writeSetupMarker(deps.home, {
    schemaVersion: 1,
    appliedAt,
    appVersion: deps.appVersion,
    documentHash: hash,
    forced: request.force,
  });
  log.info({ changes: steps.changes.length, forced: request.force }, 'setup applied');
  return response('applied', { appliedAt, changes: steps.changes, issues: steps.issues });
}
