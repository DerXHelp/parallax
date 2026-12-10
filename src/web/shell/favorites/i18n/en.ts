/**
 * Namespace `favorites` (WP-119): favorite folders – the bar, their menus and entries elsewhere. The
 * texts of the dialog (symbols, colors) are a lazy namespace of their own (`../i18n-lazy`).
 */
export const en = {
  bar: {
    label: 'Favorites',
    start: 'New session in {name}',
    startOn: 'New session in {name} on {host}',
    unavailable: '{name} on {host}: {status}',
    add: 'Add favorite…',
  },
  menu: {
    label: 'Favorite {name}',
    start: 'New session',
    startWith: 'New session with options…',
    earlier: 'Move earlier',
    later: 'Move later',
    remove: 'Remove favorite',
    /** WP-160: the form of a new schedule with the favorite's folder and profile. */
    schedule: 'Run regularly…',
  },
  actions: {
    add: 'Remember as favorite…',
    edit: 'Edit favorite…',
    addPath: 'Remember {path} as favorite…',
    /** WP-128: a look for a folder that is no favorite. */
    icon: 'Folder icon…',
    editIcon: 'Edit folder icon…',
  },
  /** Screen readers: the favorite a row or the header belongs to. */
  badge: 'Favorite {name}',
  /** WP-128: the same for a folder with only a look. */
  badgeIcon: 'Folder {name}',
  /** Screen readers, collapsed sidebar: "Fix login – Done, Shop". */
  railSession: '{label}, {name}',
  newSession: 'Favorites',
  shortcut: 'New session in the n-th favorite',
  notices: {
    unavailable: 'No session started in {name}: {host} is not reachable right now.',
    ready: 'The new session in {name} is ready.',
    choose: 'The new session in {name} needs a choice first.',
    removed: 'Favorite “{name}” removed.',
    undo: 'Undo',
  },
};
