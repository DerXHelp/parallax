import type { ProfileColor } from '@shared/model';

/**
 * English texts of namespace `profiles` – WP-36 (profile list and editor). Same syntax as the
 * shell dictionaries (`{name}` placeholders, `{ one, other }` plurals); a namespace object never
 * uses the key `other`. Shared profile texts (status, findings, efforts) live in `newSession`.
 */
export const en = {
  description:
    'A profile decides how Claude Code starts: program, config folder, environment and arguments. Every session stays bound to the profile it was created with.',
  list: {
    label: 'Profiles',
    new: 'New profile',
    default: 'Default',
    builtin: 'Built-in',
    sessions: { one: '{count} session', other: '{count} sessions' },
    errors: { one: '{count} error', other: '{count} errors' },
    warnings: { one: '{count} warning', other: '{count} warnings' },
    infos: { one: '{count} note', other: '{count} notes' },
  },
  editor: {
    titleNew: 'New profile',
    loading: 'Loading the profile…',
    loadFailed: 'The profile could not be loaded.',
    unsaved: 'Unsaved changes',
    findings: 'Check:',
    checking: 'Checking…',
    noFindings: 'no findings',
    save: 'Save',
    saving: 'Saving…',
    saveBlocked: 'A profile with errors cannot be saved – fix them first.',
    /** WP-167: the profile was changed elsewhere since the editor loaded it. */
    changedHint: 'Reload shows the new state and drops your changes. Save anyway replaces it with yours.',
    reload: 'Reload',
    saveAnyway: 'Save anyway',
    discardNew: 'Discard',
    setDefault: 'Make default',
    isDefault: 'Default profile',
    test: 'Test profile',
    testing: 'Testing…',
    testSavedOnly: '“Test profile” uses the saved settings, not your unsaved changes.',
    delete: 'Delete…',
    deleteConfirm: 'Delete the profile “{name}”? This cannot be undone.',
    deleteConfirmAction: 'Delete profile',
    deleting: 'Deleting…',
    deleteBuiltin: 'The built-in profile cannot be deleted.',
    deleteInUse: {
      one: 'Cannot be deleted: {count} session uses this profile (archived ones count too).',
      other: 'Cannot be deleted: {count} sessions use this profile (archived ones count too).',
    },
    discardTitle: 'Discard the unsaved changes of this profile?',
    discard: 'Discard changes',
    keepEditing: 'Keep editing',
    /** WP-161 §E: plans that start their runs with this profile. */
    usedBySchedules: {
      one: 'Used by {count} schedule: {names}.',
      other: 'Used by {count} schedules: {names}.',
    },
    openSchedules: 'Open schedules',
    deleteSchedulesWarning: 'Their runs fail until you pick another profile.',
  },
  notices: {
    saved: 'Profile “{name}” saved.',
    deleted: 'Profile “{name}” deleted.',
    defaultSet: '“{name}” is now the default profile for new sessions.',
  },
  sections: {
    general: 'General',
    claude: 'Claude Code',
    environment: 'Environment',
    arguments: 'Arguments',
    defaults: 'Defaults for new sessions',
  },
  fields: {
    name: 'Name',
    namePlaceholder: 'e.g. Work',
    color: 'Color',
    executable: 'Program',
    executableAuto: 'Automatic – the claude installed on this computer',
    /** WP-149: the profiles of another computer. */
    executableAutoRemote: 'Automatic – the claude installed on {name}',
    executablePath: 'Fixed path',
    executablePathLabel: 'Path to claude.exe',
    /** WP-149: the profiles of a Linux computer. */
    executablePathLabelPosix: 'Path to claude',
    executablePlaceholder: 'C:\\Users\\me\\.local\\bin\\claude.exe',
    /** WP-104: the example on a Linux computer. */
    executablePlaceholderPosix: '/home/me/.local/bin/claude',
    configDir: 'Config folder (CLAUDE_CONFIG_DIR)',
    configDirPlaceholder: 'Empty = the default folder of Claude Code',
    configDirBrowse: 'Browse…',
    configDirHint:
      'Every config folder has its own sign-in and its own conversations – e.g. one for private use, one for work.',
    /** WP41-06: shown while a folder is entered (CLI behavior of `--version`/`auth status`). */
    configDirWrites:
      'Claude Code sets the folder up itself: even “Test profile” creates .claude.json and a backups folder in it if they are missing.',
    configDirWarning: {
      one: '{count} session uses this profile. With a different config folder it can no longer be resumed.',
      other:
        '{count} sessions use this profile. With a different config folder they can no longer be resumed.',
    },
    env: 'Environment variables',
    envHint:
      'Values may reference a variable of this computer with {reference}. Values of secret names – with a part such as KEY, TOKEN, SECRET, PASSWORD or CREDENTIALS – are hidden.',
    /** WP-149: the profiles of another computer – its variables count. */
    envHintRemote:
      'Values may reference a variable of {name} with {reference}. Values of secret names – with a part such as KEY, TOKEN, SECRET, PASSWORD or CREDENTIALS – are hidden.',
    envEmpty: 'No variables.',
    envName: 'Name',
    envValue: 'Value',
    envNameRow: 'Name of variable {index}',
    envValueRow: 'Value of variable {index}',
    envShow: 'Show the value of variable {index}',
    envRemove: 'Remove variable {index}',
    envAdd: 'Add variable',
    args: 'Additional arguments',
    argsHint:
      'One argument per line, without quotes – e.g. “--add-dir” and the folder on the next line. Enter adds a line, pasting several lines splits them.',
    argsEmpty: 'No arguments.',
    argRow: 'Argument {index}',
    argBypass: 'Bypass',
    argRemove: 'Remove argument {index}',
    argAdd: 'Add argument',
    passRaw: 'Pass unknown arguments through unchecked',
    passRawHint: 'Off: only arguments Parallax knows are allowed.',
    contextWindow: 'Context window (tokens)',
    contextWindowPlaceholder: 'e.g. 200000',
    contextWindowHint:
      'Empty = as reported by Claude Code. Only for gateway or internal models whose size Claude Code does not know: {min} to {max}.',
    model: 'Model',
    modelPlaceholder: 'e.g. sonnet, opus, haiku',
    mode: 'Permission mode',
    effort: 'Effort',
    notSet: 'Not set – Claude Code decides',
  },
  colors: {
    slate: 'Slate',
    blue: 'Blue',
    green: 'Green',
    amber: 'Amber',
    red: 'Red',
    violet: 'Violet',
    pink: 'Pink',
    teal: 'Teal',
  } satisfies Record<ProfileColor, string>,
  problems: {
    nameRequired: 'Enter a name.',
    tooLong: 'At most {max} characters.',
    executableRequired: 'Enter the path of claude.exe.',
    /** The same for a profile of a Linux computer. */
    executableRequiredPosix: 'Enter the path of claude.',
    envTooMany: 'At most {max} variables.',
    envKeyRequired: 'Enter a name for this value.',
    envKeyInvalid: 'Names cannot contain “=” or start with a space.',
    envKeyDuplicate: 'This name is used twice (Windows ignores upper and lower case).',
    envKeyDuplicatePosix: 'This name is used twice.',
    argsTooMany: 'At most {max} arguments.',
    contextWindow: 'Enter a whole number from {min} to {max}, or leave the field empty.',
    model: 'A model name starts with a letter or digit and has no spaces.',
    bypassNotAllowed: 'Bypass needs “--dangerously-skip-permissions” in the arguments.',
    invalid: 'The profile contains an invalid value.',
  },
  test: {
    title: 'Test result',
    version: 'Version',
    path: 'Program',
    login: 'Sign-in',
    plan: 'Plan',
    checkedAt: 'Checked',
    loggedIn: 'Signed in',
    loggedInVia: 'Signed in ({method})',
    loggedOut: 'Not signed in',
    loginError: 'Could not be checked',
    unknown: 'Unknown',
    tooOld: 'older than the Agent SDK expects',
  },
};
