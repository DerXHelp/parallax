import type { en } from './en';

/** Deutsche Texte des Namensraums `favorites` (WP-119). */
export const de: typeof en = {
  bar: {
    label: 'Favoriten',
    start: 'Neue Session in {name}',
    startOn: 'Neue Session in {name} auf {host}',
    unavailable: '{name} auf {host}: {status}',
    add: 'Favorit hinzufügen…',
  },
  menu: {
    label: 'Favorit {name}',
    start: 'Neue Session',
    startWith: 'Neue Session mit Optionen…',
    earlier: 'Weiter nach vorn',
    later: 'Weiter nach hinten',
    remove: 'Favorit entfernen',
    schedule: 'Regelmäßig ausführen…',
  },
  actions: {
    add: 'Als Favorit merken…',
    edit: 'Favorit bearbeiten…',
    addPath: '{path} als Favorit merken…',
    icon: 'Ordner-Icon…',
    editIcon: 'Ordner-Icon bearbeiten…',
  },
  badge: 'Favorit {name}',
  badgeIcon: 'Ordner {name}',
  railSession: '{label}, {name}',
  newSession: 'Favoriten',
  shortcut: 'Neue Session im n-ten Favoriten',
  notices: {
    unavailable: 'Keine Session in {name} gestartet: {host} ist gerade nicht erreichbar.',
    ready: 'Die neue Session in {name} ist bereit.',
    choose: 'Für die neue Session in {name} ist noch etwas zu wählen.',
    removed: 'Favorit „{name}“ entfernt.',
    undo: 'Rückgängig',
  },
};
