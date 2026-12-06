import type { en } from './en';

export const de: typeof en = {
  panel: {
    label: 'Terminals',
    connecting: 'Verbindung zum Terminal wird aufgebaut…',
    reconnecting: 'Verbindung zum Terminal unterbrochen – neuer Versuch…',
    entryNotFound: 'Diese Session ist auf diesem Rechner nicht bekannt.',
    protocol: 'Der Terminal-Dienst dieses Rechners spricht eine andere Version. Lade das Fenster neu.',
    starting: '{shell} wird gestartet…',
    dismiss: 'Ausblenden',
    shellMissing: '{shell} ist auf diesem Rechner nicht installiert.',
  },
  shells: {
    cmd: 'Eingabeaufforderung (cmd)',
    powershell: 'PowerShell',
    gitbash: 'Git Bash',
    login: 'Login-Shell',
    bash: 'Bash',
    zsh: 'Zsh',
    fish: 'fish',
    pwsh: 'PowerShell 7',
  },
  short: {
    cmd: 'cmd',
    powershell: 'PowerShell',
    gitbash: 'Git Bash',
    login: 'Shell',
    bash: 'bash',
    zsh: 'zsh',
    fish: 'fish',
    pwsh: 'pwsh',
    claude: 'claude',
  },
  tabs: {
    label: 'Terminals dieser Session',
    name: '{shell} {number}',
    exited: '{name} (beendet)',
    close: '{name} schließen',
    hint: 'Doppelklick oder F2 zum Umbenennen, ziehen zum Verschieben',
    rename: 'Umbenennen',
    nameLabel: 'Name von {name}',
    moveLeft: 'Nach links verschieben',
    moveRight: 'Nach rechts verschieben',
  },
  add: {
    /** Accessible name of the split button "+" with its chevron. */
    label: 'Neues Terminal',
    /** WP-153: "+" starts the default shell at once (`{shell}` = `shells.*`). */
    open: 'Neues Terminal: {shell}',
    /** WP-153: the chevron next to "+" (every shell). */
    choose: 'Shell wählen',
    default: 'Standard',
    limit: 'Höchstens {max} Terminals je Session',
  },
  empty: {
    title: 'Kein Terminal offen',
    hint: 'Starte eine Shell im Ordner dieser Session.',
  },
  exit: {
    code: 'Beendet mit Code {code}',
    unknown: 'Beendet',
    failed: 'Die Shell konnte nicht gestartet werden.',
    restart: 'Neu starten',
    close: 'Schließen',
    claude: 'claude wurde mit Code {code} beendet – die Session geht hier weiter',
    claudeUnknown: 'claude wurde beendet – die Session geht hier weiter',
    claudeFailed: 'claude konnte nicht gestartet werden.',
    shell: '{shell} öffnen',
  },
  menu: {
    copy: 'Kopieren',
    paste: 'Einfügen',
    selectAll: 'Alles auswählen',
    clear: 'Leeren',
    restart: 'Neu starten',
    close: 'Terminal schließen',
    screenReader: 'Screenreader-Modus',
    pasteFailed: 'Parallax darf die Zwischenablage hier nicht lesen. Füge mit Strg+V ein.',
  },
  view: {
    label: 'Terminal {name}',
  },
  ports: {
    chip: 'Ports {from}–{to}',
    hint: 'Dieser Worktree hat die Ports {from}–{to}; {variable} enthält in jedem Terminal den ersten.',
  },
};
