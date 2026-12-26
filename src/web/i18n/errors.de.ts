import type { ErrorCode } from '@shared/errors';
import type { errorReasonsEn } from './errors.en';

/** German texts of all error codes (same rules as errors.en.ts). */
export const errorsDe: Record<ErrorCode, string> = {
  INVALID_MESSAGE: 'Die Nachricht konnte nicht verstanden werden.',
  PROTOCOL_VERSION_MISMATCH: 'Fenster und Server laufen mit verschiedenen Versionen. Lade das Fenster neu.',
  NOT_SUBSCRIBED: 'Die Session ist in diesem Fenster nicht abonniert.',
  NOT_IMPLEMENTED: 'Das gibt es noch nicht.',
  PAYLOAD_TOO_LARGE: 'Die Daten sind zu groß.',
  VALIDATION_FAILED: 'Die Eingabe ist ungültig.',
  UNSUPPORTED_MEDIA_TYPE: 'Dieser Dateityp wird nicht unterstützt.',
  AUTH_REQUIRED: 'Anmeldung erforderlich. Öffne Parallax über den Launcher.',
  AUTH_CODE_INVALID: 'Der Anmeldelink ist ungültig oder abgelaufen. Öffne Parallax erneut über den Launcher.',
  LAUNCHER_TOKEN_INVALID: 'Der Launcher konnte sich beim laufenden Server nicht ausweisen.',
  ORIGIN_REJECTED: 'Die Anfrage kam von einer fremden Herkunft und wurde abgelehnt.',
  HOST_HEADER_REJECTED: 'Die Anfrage nutzte einen unerwarteten Hostnamen und wurde abgelehnt.',
  PATH_REJECTED:
    'Dieser Pfad ist nicht erlaubt (Netzwerk- und Gerätepfade sowie reservierte Namen sind gesperrt).',
  PATH_NOT_ALLOWED: 'Der Zugriff auf diesen Pfad ist nicht erlaubt.',
  CWD_NOT_FOUND: 'Der Ordner existiert nicht.',
  CWD_NOT_DIRECTORY: 'Der Pfad ist kein Ordner.',
  ENTRY_NOT_FOUND: 'Die Session gibt es nicht mehr.',
  CONVERSATION_NOT_FOUND: 'Die Unterhaltung gibt es nicht mehr.',
  DECISION_NOT_FOUND: 'Die Entscheidung gibt es nicht mehr.',
  ITEM_NOT_FOUND: 'Der Eintrag existiert nicht mehr.',
  PROFILE_NOT_FOUND: 'Das Profil existiert nicht.',
  BLOB_NOT_FOUND: 'Der Dateiinhalt ist nicht mehr verfügbar.',
  PROFILE_INVALID: 'Das Profil kann nicht verwendet werden.',
  PROFILE_ARG_BLOCKED: 'Das Profil enthält ein Argument, das Parallax selbst steuert.',
  PROFILE_ARG_NOT_ALLOWED: 'Das Profil enthält ein nicht erlaubtes Argument.',
  PROFILE_ARG_INVALID: 'Das Profil enthält ein ungültiges Argument.',
  PROFILE_ENV_REF_UNRESOLVED: 'Das Profil verweist auf eine Umgebungsvariable, die nicht gesetzt ist.',
  PROFILE_ARG_BROAD_ALLOWED_TOOLS: 'Das Profil erlaubt Tools ohne Rückfrage – für sie entfallen Freigaben.',
  PROFILE_BYPASS_ENABLED: 'Das Profil erlaubt, alle Freigaben zu umgehen.',
  PROFILE_ARG_RESUME_NO_EFFECT: 'Diese Profiländerung wirkt nicht auf fortgesetzte Sessions.',
  PROFILE_ARG_PASSED_RAW: 'Ein unbekanntes Argument wird ungeprüft durchgereicht.',
  DECISION_ALREADY_RESOLVED: 'Diese Entscheidung wurde bereits beantwortet.',
  DECISION_EXPIRED: 'Diese Entscheidung ist abgelaufen. Setze die Session fort, um weiterzumachen.',
  DECISION_OPTION_UNAVAILABLE: 'Diese Option steht für die Entscheidung nicht zur Verfügung.',
  SESSION_NOT_RUNNING: 'Die Session läuft nicht.',
  SESSION_BUSY: 'Die Session ist beschäftigt. Versuche es gleich noch einmal.',
  SESSION_EXTERNAL: 'Die Session ist in einer anderen Konsole geöffnet.',
  SESSION_HELD_ELSEWHERE:
    'Die Unterhaltung läuft woanders (zum Beispiel im Hintergrund eines anderen Claude Code).',
  MODE_NOT_ALLOWED: 'Dieser Berechtigungsmodus ist für das Profil nicht erlaubt.',
  PROFILE_CHANGED: 'Das Profil wurde inzwischen an anderer Stelle geändert.',
  PROFILE_IN_USE: 'Das Profil wird noch von Sessions verwendet.',
  SERVER_SHUTTING_DOWN: 'Der Server wird beendet.',
  SESSION_ARCHIVED: 'Diese Session ist archiviert – stelle sie zuerst wieder her.',
  SESSION_NOT_STARTED: 'Diese Session hat noch keine Claude-Unterhaltung – sende zuerst eine Nachricht.',
  EXTERNAL_STILL_RUNNING: 'Die Session ist noch in einer externen Konsole offen – beende claude dort zuerst.',
  PROFILE_NOT_DELETABLE: 'Das eingebaute Profil kann nicht gelöscht werden.',
  CLAUDE_NOT_FOUND:
    'Claude Code wurde nicht gefunden. Installiere es und sorge dafür, dass „claude“ im PATH liegt.',
  CLAUDE_VERSION_TOO_OLD: 'Das installierte Claude Code ist zu alt. Aktualisiere es mit „claude update“.',
  CLAUDE_NOT_LOGGED_IN:
    'Claude Code ist nicht angemeldet. Nutze „Anmelden“ – oder starte „claude“ im Terminal und gib /login ein.',
  CLAUDE_AUTH_FAILED:
    'Claude Code braucht eine neue Anmeldung. Nutze „Anmelden“ – oder starte „claude“ im Terminal und gib /login ein.',
  CLAUDE_ORG_POLICY: 'Eine Richtlinie der Organisation verhindert den Start.',
  CLAUDE_BILLING: 'Für dieses Konto gibt es keinen nutzbaren Plan bzw. kein Guthaben.',
  SHELL_TOOL_MISSING: 'Claude Code findet keine nutzbare Shell (Git Bash oder PowerShell).',
  CWD_UNAVAILABLE: 'Das Arbeitsverzeichnis ist nicht verfügbar.',
  CLAUDE_SPAWN_FAILED: 'Claude Code konnte nicht gestartet werden.',
  CLAUDE_STARTUP_FAILED: 'Claude Code ist beim Start gescheitert.',
  CLAUDE_PROCESS_CRASHED: 'Der Claude-Code-Prozess wurde unerwartet beendet.',
  CLAUDE_CONTROL_FAILED: 'Claude Code hat die Anfrage nicht angenommen.',
  RATE_LIMIT_REJECTED: 'Das Nutzungslimit ist erreicht.',
  API_OVERLOADED: 'Die API ist überlastet. Claude Code versucht es automatisch erneut.',
  API_ERROR: 'Die API hat einen Fehler gemeldet.',
  API_INVALID_REQUEST: 'Die API hat die Anfrage abgelehnt.',
  API_MAX_OUTPUT_TOKENS: 'Die Antwort hat das Ausgabelimit erreicht.',
  MODEL_NOT_FOUND: 'Das Modell ist nicht verfügbar.',
  MODEL_REFUSAL: 'Das Modell hat die Anfrage abgelehnt.',
  MCP_SERVER_NOT_APPROVED: 'Ein MCP-Server wartet in Claude Code auf Freigabe.',
  TURN_FAILED: 'Der Durchlauf ist fehlgeschlagen.',
  EXTERNAL_CONSOLE_FAILED: 'Die externe Konsole konnte nicht geöffnet werden.',
  FOLDER_NOT_READABLE: 'Dieser Ordner kann nicht gelesen werden (keine Berechtigung).',
  FOLDER_EXISTS: 'Ein Ordner oder eine Datei mit diesem Namen existiert bereits.',
  FOLDER_NOT_WRITABLE: 'Hier kann kein Ordner angelegt werden (keine Berechtigung).',
  FILE_NOT_FOUND: 'Die Datei existiert nicht (mehr).',
  FILE_NOT_READABLE:
    'Die Datei kann gerade nicht gelesen werden (keine Berechtigung, in Benutzung oder zu langsam).',
  FILE_TYPE_BLOCKED: 'Dieser Dateityp wird aus Sicherheitsgründen nicht mit dem Standardprogramm geöffnet.',
  EDITOR_NOT_FOUND: 'Der Editor wurde nicht gefunden. Wähle unter Einstellungen → Dateien einen anderen.',
  SHELL_NOT_FOUND:
    'Git Bash wurde nicht gefunden. Installiere Git for Windows oder gib den Ordner unter Einstellungen → Konsole an.',
  SHELL_OPEN_FAILED: 'Die Shell konnte nicht geöffnet werden.',
  TERMINAL_UNAVAILABLE: 'Das Terminal ist auf diesem Rechner nicht verfügbar.',
  TERMINAL_LIMIT_REACHED: 'Es sind zu viele Terminals offen. Schließe zuerst eines.',
  SCHEDULE_NOT_FOUND: 'Diesen Zeitplan gibt es nicht mehr.',
  SCHEDULE_LIMIT_REACHED: 'Dieser Rechner hat schon so viele Zeitpläne wie erlaubt. Lösche zuerst einen.',
  TERMINAL_NOT_FOUND: 'Dieses Terminal gibt es nicht mehr.',
  TERMINAL_START_FAILED: 'Das Terminal konnte nicht gestartet werden.',
  OPEN_FAILED: 'Das Programm konnte nicht gestartet werden.',
  TASK_NOT_FOUND: 'Diese Aufgabe läuft nicht mehr.',
  PLAN_NOT_FOUND: 'Diese Plan-Version ist nicht verfügbar.',
  SESSION_WRITES_LOST:
    'Claude Code konnte nicht alles speichern (Platte voll) – der Verlauf ist eventuell unvollständig.',
  CLAUDE_CONFIG_INVALID: 'Eine Einstellungsdatei von Claude Code ist ungültig. Prüfe sie und starte neu.',
  CLAUDE_PROXY_INVALID: 'Die Proxy-Einstellung ist ungültig. Prüfe HTTPS_PROXY und starte neu.',
  CLAUDE_TERMS_PENDING:
    'Dein Konto hat die aktualisierten Nutzungsbedingungen (Consumer Terms) noch nicht beantwortet; Claude Code startet deshalb nicht.',
  CLAUDE_RESUME_NOT_FOUND:
    'Claude Code findet die Unterhaltung zum Fortsetzen nicht. Sie wurde vielleicht gelöscht, ihr Ordner ist gerade nicht lesbar, oder sie liegt doppelt vor.',
  REMOTE_CONTROL_UNAVAILABLE:
    'Remote Control ist mit dieser Claude-Code-Version nicht verfügbar (zu alt oder zu neu für Parallax).',
  REMOTE_CONTROL_AUTH:
    'Remote Control braucht eine neue Anmeldung. Nutze „Anmelden“ – oder starte „claude“ im Terminal und gib /login ein.',
  REMOTE_CONTROL_POLICY_DISABLED: 'Remote Control ist durch deine Organisation gesperrt.',
  REMOTE_CONTROL_FAILED: 'Die Remote-Control-Verbindung ist fehlgeschlagen oder abgebrochen.',
  LOGIN_UNAVAILABLE:
    'Anmelden aus Parallax ist mit dieser Claude-Code-Version nicht verfügbar – starte „claude“ im Terminal und gib /login ein.',
  LOGIN_FAILED: 'Die Anmeldung wurde nicht abgeschlossen. Starte sie erneut.',
  LOGIN_BLOCKED:
    'Die verwalteten Einstellungen deiner Organisation erlauben diese Anmeldung hier nicht. Details: „claude auth login“ im Terminal.',
  AUTOSTART_FAILED: 'Autostart konnte nicht eingerichtet werden.',
  PROTOCOL_HANDLER_FAILED:
    'Das Öffnen von Sessions aus Windows-Benachrichtigungen konnte nicht eingerichtet werden.',
  STORE_CORRUPT_QUARANTINED: 'Eine beschädigte Datendatei wurde beiseitegelegt und durch eine neue ersetzt.',
  STORE_WRITE_FAILED: 'Daten konnten nicht gespeichert werden.',
  STORE_MIGRATION_FAILED: 'Gespeicherte Daten konnten nicht aktualisiert werden.',
  CONNECTION_LOST: 'Die Verbindung zum Server ist abgebrochen.',
  COMMAND_TIMEOUT: 'Der Server hat nicht rechtzeitig geantwortet.',
  INTERNAL_ERROR: 'Ein unerwarteter Fehler ist aufgetreten.',
  // Contract additions of the R1 server fixes (kept at the end to stay merge-friendly).
  ROUTE_NOT_FOUND: 'Diese Adresse gibt es nicht.',
  PROMPT_NOT_DELIVERED:
    'Die Nachricht wurde nicht zugestellt, weil die Session beendet wurde. Sende sie bei Bedarf erneut.',
  STORE_VERSION_TOO_NEW: 'Die Daten stammen von einer neueren Parallax-Version. Aktualisiere Parallax.',
  UPDATE_CHECK_FAILED: 'Die Suche nach Updates ist fehlgeschlagen.',
  UPDATE_DOWNLOAD_FAILED: 'Das Update konnte nicht geladen werden.',
  UPDATE_INVALID_SIGNATURE: 'Das Update ist nicht richtig signiert und wurde nicht installiert.',
  UPDATE_INVALID_PACKAGE: 'Das ist kein gültiges Parallax-Paket.',
  UPDATE_SDK_FAILED: 'Das Agent SDK für das Update konnte nicht geholt werden.',
  UPDATE_NOT_PACKAGED:
    'Updates gibt es nur in einem installierten Parallax. Diese Kopie aktualisierst du mit git.',
  UPDATE_BUSY: 'Ein anderer Update-Schritt läuft gerade. Versuch es gleich noch einmal.',
  UPDATE_NODE_TOO_OLD: 'Diese Version braucht ein neueres Node.js.',
  UPDATE_DOWNGRADE_BLOCKED:
    'Diese ältere Version speichert Daten anders, und es gibt keine passende Sicherung.',
  UPDATE_RESTART_FAILED: 'Der Wechsel auf die neue Version ist fehlgeschlagen.',
  HOST_UNREACHABLE: 'Der andere Rechner ist nicht erreichbar.',
  HOST_INCOMPATIBLE:
    'Auf dem anderen Rechner läuft eine andere Parallax-Version. Aktualisiere Parallax auf beiden Rechnern.',
  HOST_REVOKED: 'Der andere Rechner nimmt diese Kopplung nicht mehr an. Kopple neu.',
  HOST_NOT_FOUND: 'Dieser Rechner ist nicht mehr in der Liste.',
  PAIRING_INVALID: 'Der Kopplungscode ist falsch, oder die Kopplung ist fehlgeschlagen.',
  PAIRING_EXPIRED: 'Auf dem anderen Rechner ist keine Kopplung offen. Starte sie dort neu.',
  PAIRING_RATE_LIMITED: 'Zu viele Kopplungsversuche. Warte einen Moment.',
  REMOTE_ACCESS_FAILED: 'Der Fernzugang konnte nicht starten.',
  REMOTE_ROLE_CONFLICT: 'In der aktuellen Rolle dieses Rechners nicht möglich.',
  REMOTE_KEYSTORE_UNAVAILABLE:
    'Der Windows-Schlüsselspeicher ist nicht verfügbar, daher lassen sich Schlüssel nicht sicher ablegen (braucht Node.js 26.9 oder neuer).',
  REMOTE_NOT_ALLOWED: 'Das geht nur am Rechner selbst.',
  DRAFT_TOO_LARGE: 'Der Entwurf ist zu groß zum Speichern.',
  GIT_NOT_FOUND: 'Git wurde auf diesem Rechner nicht gefunden. Git installieren und Parallax neu starten.',
  NOT_A_GIT_REPO: 'Der Ordner gehört zu keinem Git-Repository.',
  GIT_FAILED: 'Der Git-Befehl ist fehlgeschlagen.',
  GIT_PUSH_FAILED: 'Push fehlgeschlagen.',
  WORKTREE_EXISTS: 'Ein Worktree mit diesem Namen existiert bereits.',
  BRANCH_EXISTS: 'Ein Branch mit diesem Namen existiert bereits.',
  WORKTREE_DIRTY: 'Der Worktree hat Änderungen, die noch nicht committet oder gepusht sind.',
  SEARCH_FAILED: 'Die Suche konnte nicht abgeschlossen werden.',
  ELICITATION_UNSUPPORTED: 'Dieses Eingabeformular wird nicht unterstützt.',
  PLAN_REVIEW_BUSY: 'Eine Prüfung dieses Plans läuft bereits.',
  PLAN_REVIEW_FAILED: 'Die Prüfung des Plans wurde nicht fertig.',
};

/** German texts of `errorReasonsEn`. */
export const errorReasonsDe: typeof errorReasonsEn = {
  CLAUDE_TERMS_PENDING: {
    consumer_terms_review_in_terminal:
      'Dein Konto hat die aktualisierten Nutzungsbedingungen (Consumer Terms) noch nicht beantwortet. Starte claude einmal in einem Terminal, prüfe sie dort und starte dann die Session neu.',
    consumer_terms_accept_on_web:
      'Dein Konto hat die aktualisierten Nutzungsbedingungen (Consumer Terms) noch nicht beantwortet. Stimme ihnen auf claude.ai zu und starte dann die Session neu.',
  },
  CLAUDE_STARTUP_FAILED: {
    temp_dir_unusable:
      'Claude Code kann seinen Temp-Ordner nicht nutzen: Er ist unsicher oder lässt sich nicht anlegen. Prüfe den Temp-Ordner dieses Benutzerkontos.',
    bypass_root:
      'Claude Code umgeht die Berechtigungen nicht, solange es als root läuft. Wähle einen anderen Berechtigungsmodus oder starte Parallax als normaler Benutzer.',
    worktree_resume_refused:
      'Claude Code setzt nicht fort, weil der Worktree der Session die Sicherheitsprüfung nicht bestanden hat. Die Einzelheiten stehen unter dem Turn.',
    worktree_unverified: 'Der Worktree der Session ließ sich gerade nicht prüfen. Versuch es noch einmal.',
  },
  SESSION_NOT_RUNNING: {
    stopped:
      'Alle Claude-Arbeit auf diesem Rechner wurde beendet. Starte die Session neu, um weiterzuarbeiten.',
  },
  HOST_UNREACHABLE: {
    key: 'An dieser Adresse antwortet ein Rechner mit einem anderen Schlüssel.',
    store: 'Die Sicherheitsdaten dieser Kopplung lassen sich auf diesem Rechner nicht lesen oder speichern.',
  },
  HOST_REVOKED: {
    misuse: 'Die Kopplung wurde wegen Missbrauchs gelöscht.',
    expired: 'Die Kopplung ist abgelaufen. Kopple neu.',
  },
  PLAN_REVIEW_FAILED: {
    budget: 'Die Prüfung hat ihr Kostenlimit erreicht, bevor sie fertig war.',
    turns: 'Die Prüfung brauchte zu viele Schritte und wurde beendet.',
    timeout: 'Die Prüfung hat zu lange gedauert und wurde beendet.',
    output: 'Der Prüfer hat keine verwertbare Antwort gegeben. Versuch es noch einmal.',
    process: 'Claude ließ sich für die Prüfung nicht starten oder hat vorzeitig aufgehört.',
  },
};
