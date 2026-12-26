import type { en } from './en';

/** German texts of namespace `preferences` (same shape as en.ts). */
export const de: typeof en = {
  menuItem: 'Einstellungen…',
  title: 'Einstellungen',
  descriptions: {
    immediate: 'Änderungen werden sofort gespeichert.',
    files:
      'Die Auswahl eines Editors wird sofort gespeichert, ein eigener Pfad oder ein eigenes Programm mit „Editor speichern“.',
    profiles: 'Änderungen an einem Profil werden mit „Speichern“ gespeichert.',
    info: 'Installierte Version, Updates und Angaben zum Server.',
  },
  sections: {
    label: 'Bereiche der Einstellungen',
    general: 'Allgemein',
    notifications: 'Benachrichtigungen',
    sessions: 'Sessions',
    files: 'Dateien',
    console: 'Konsole',
    projects: 'Projekte',
    profiles: 'Profile',
    server: 'Server',
    multiHost: 'Mehrere Rechner',
    updates: 'Updates',
    about: 'Über',
    unsaved: 'ungespeicherte Änderungen',
  },
  closeConfirm: {
    title: 'Ungespeicherte Änderungen verwerfen?',
    description:
      'Noch nicht gespeichert: {sections}. Beim Schließen der Einstellungen gehen diese Änderungen verloren.',
    keep: 'Weiter bearbeiten',
    discard: 'Verwerfen und schließen',
    switchDescription:
      'Noch nicht gespeichert: {sections}. Beim Wechsel zu einem anderen Rechner gehen diese Änderungen verloren.',
    discardSwitch: 'Verwerfen und wechseln',
  },
  dismissError: 'Ausblenden',
  general: {
    languageHint: 'Sprache der App und der Windows-Benachrichtigungen.',
    themeHint: '„System“ folgt der Windows-Einstellung. Das Einstellungsmenü bietet dieselbe Schnellwahl.',
    zoom: 'Zoom',
    zoomHint:
      'Größe der ganzen Oberfläche in jedem Fenster. Strg+Mausrad und Strg+Plus/Minus ändern sie ebenfalls, Strg+0 setzt auf 100 % zurück.',
    zoomValue: '{percent} %',
    transcript: 'Transkript',
    transcriptHint:
      'Kompakt: Die Arbeitsschritte zwischen zwei Nachrichten bilden eine Zeile (Klick öffnet sie), Bilder bleiben als Galerie sichtbar. Alle Schritte: jeder Schritt in einer eigenen Zeile. Gilt für alle Fenster und Browser.',
    transcriptViews: { compact: 'Kompakt', all: 'Alle Schritte' },
    hooks: 'Hook-Läufe',
    hooksHint:
      'Fehlgeschlagene Läufe erscheinen als Fehler mit ihrer Ausgabe. Alle: auch erfolgreiche, als Schritte. Aus: keine – ein fehlgeschlagener Start-Hook bleibt sichtbar.',
    hookDisplays: { all: 'Alle', failed: 'Nur fehlgeschlagene und blockierende', off: 'Aus' },
    limits: 'Abo-Limits',
    limitsHint:
      'Ausgeblendete Anmeldungen erscheinen nicht in der Limit-Anzeige unten in der Seitenleiste. Ausblenden geht im Fenster der Limit-Anzeige über das Menü „…“ einer Anmeldung. Gilt für diesen Browser.',
    presentation: 'Präsentationsmodus',
    presentationHint:
      'Blendet die markierten Projekte in allen Fenstern dieses Rechners aus, während du deinen Bildschirm teilst: ihre Sessions, Favoriten, Zeitpläne, Suchtreffer und Benachrichtigungen. Ein Projekt markierst du per Rechtsklick auf seine Ordnergruppe in der Seitenleiste. Kürzel Alt+Shift+P.',
    presentationNone: 'Kein Projekt markiert.',
    presentationConcealed: {
      one: '{count} Projekt markiert. Die Liste erscheint, sobald der Präsentationsmodus aus ist.',
      other: '{count} Projekte markiert. Die Liste erscheint, sobald der Präsentationsmodus aus ist.',
    },
    presentationList: 'Beim Präsentieren ausgeblendete Projekte',
    presentationUnknownHost: 'Rechner nicht verbunden',
    presentationRemove: 'Entfernen',
    presentationRemoveLabel: '{name} beim Präsentieren zeigen',
  },
  notifications: {
    events: 'Ereignisse',
    eventsHint:
      'Je Ereignis: eine Windows-Benachrichtigung und ein Ton. Parallax zeigt jede Benachrichtigung nur einmal.',
    columns: {
      event: 'Ereignis',
      toast: 'Windows-Benachrichtigung',
      sound: 'Ton',
    },
    kinds: {
      permission: 'Braucht Freigabe',
      question: 'Frage',
      plan: 'Plan prüfen',
      done: 'Fertig',
      error: 'Fehler',
      rate_limit: 'Limit erreicht',
      message: 'Nachricht von Claude',
    },
    toastFor: 'Windows-Benachrichtigung: {event}',
    soundFor: 'Ton: {event}',
    soundIdFor: 'Klang: {event}',
    previewFor: 'Klang für „{event}“ anhören',
    volume: 'Lautstärke',
    volumeValue: '{percent} %',
    doNotDisturb: 'Nicht stören',
    doNotDisturbHint:
      'Keine Windows-Benachrichtigungen und keine Töne. Hinweise im Fenster und die Anzahl im Fenstertitel bleiben.',
    focusedElsewhere: 'Ist ein Parallax-Fenster im Vordergrund und zeigt eine andere Session',
    focusedElsewhereInApp: 'Hinweis im Fenster zeigen',
    focusedElsewhereSystem: 'Windows-Benachrichtigung zeigen',
    doneMinSeconds: 'Mindestdauer für „Fertig“',
    doneMinSecondsHint:
      'Ist ein Parallax-Fenster im Vordergrund, wird „Fertig“ nur für Turns gemeldet, die mindestens so lange gedauert haben. Im Hintergrund zählt jeder fertige Turn.',
    seconds: 'Sekunden',
    openOnClick: 'Klick auf eine Windows-Benachrichtigung öffnet die Session',
    openOnClickHint:
      'Registriert den Linktyp „parallax:“ für deinen Windows-Benutzer; ein Klick öffnet die Session in einem neuen App-Fenster.',
    openOnClickForeign:
      'Für „parallax:“-Links ist bei deinem Windows-Benutzer schon ein anderes Programm registriert. Parallax ersetzt es nicht.',
    linux: {
      eventsHint:
        'Je Ereignis: eine Desktop-Benachrichtigung und ein Ton. Parallax zeigt jede Benachrichtigung nur einmal.',
      eventsHintNoDesktop:
        'Je Ereignis: ein Ton. Dieser Rechner hat keinen Desktop, daher gibt es keine Desktop-Benachrichtigungen.',
      toast: 'Desktop-Benachrichtigung',
      toastFor: 'Desktop-Benachrichtigung: {event}',
      doNotDisturbHint:
        'Keine Desktop-Benachrichtigungen und keine Töne. Hinweise im Fenster und die Anzahl im Fenstertitel bleiben.',
      focusedElsewhereSystem: 'Desktop-Benachrichtigung zeigen',
      openOnClick: 'Klick auf eine Desktop-Benachrichtigung öffnet die Session',
      openOnClickHint:
        'Registriert den Linktyp „parallax:“ für deinen Benutzer; ein Klick öffnet die Session in einem neuen App-Fenster.',
      openOnClickForeign:
        'Für „parallax:“-Links ist bei deinem Benutzer schon ein anderes Programm registriert. Parallax ersetzt es nicht.',
    },
    schedulesHint:
      'Meldungen zu Zeitplänen (verpasste, ausgelassene oder gescheiterte Termine) folgen der Zeile „{event}“.',
  },
  sessions: {
    idleSleep: 'Untätige Sessions schlafen legen',
    idleSleepHint:
      'Beendet den Claude-Prozess einer Session, die so lange auf nichts gewartet hat; der nächste Prompt setzt sie fort. Eine Session, die ein Fenster im Vordergrund zeigt, schläft nie.',
    idleSleepPinned: 'Angeheftete Sessions schlafen nicht ein.',
    idleMinutes: 'Untätig bis zum Schlafen',
    minutes: 'Minuten',
    promptSuggestions: 'Prompt-Vorschläge',
    promptSuggestionsHint:
      'Claude schlägt den nächsten Prompt als grauen Text im Eingabefeld vor (Tab übernimmt ihn). Kostet einen zusätzlichen Request je Turn. Wirkt ab dem nächsten Start einer Session.',
    remoteControl: 'Remote Control für neue Sessions',
    remoteControlHint:
      'Öffnet eine neue Session zusätzlich in der Claude-App (Handy oder claude.ai), damit du sie dort verfolgen und beantworten kannst. Bestehende Sessions behalten ihre eigene Wahl (Menü der Kopfzeile).',
    remoteFollow: 'Wie Claude-Einstellung ({detected})',
    remoteDetectedOn: 'zurzeit an',
    remoteDetectedOff: 'zurzeit aus',
    remoteDetectedUnknown: 'noch nicht gelesen – bekannt nach dem ersten Session-Start',
    remoteOptions: {
      on: 'Immer an',
      off: 'Aus',
    },
    textQuestionDetection: {
      label: 'Fragen im Text erkennen',
      hint: 'Parallax findet die Fragen in Claudes Antworten (Sätze mit „?“, Punkte unter „Offene Fragen“ …) und zeigt sie als „Fragen im Text“ am Eingabefeld. Deine Antworten gehen mit der nächsten Nachricht mit; offene Fragen halten nie etwas auf. Aus leert die Listen; Claudes eigene Fragen sind nicht betroffen.',
    },
  },
  server: {
    port: 'Port',
    portPlaceholder: '{port} (Standard)',
    portHint: 'Leer = Standardport {port}. Wirkt nach „Server beenden“ und einem Neustart von Parallax.',
    currentPort: 'Aktueller Port: {port}',
    autostart: 'Parallax beim Anmelden an Windows starten',
    autostartHint:
      'Startet den Server im Hintergrund; Windows-Benachrichtigungen funktionieren auch ohne Fenster.',
    openWindow: 'Beim Anmelden auch ein Fenster öffnen',
    openWindowNeedsAutostart: 'Nur, solange „Parallax beim Anmelden an Windows starten“ eingeschaltet ist.',
    autostartForeign:
      'Im Autostart-Ordner liegt schon eine „Parallax.lnk“, die nicht von Parallax stammt. Parallax ersetzt sie nicht – benenne sie um oder lösche sie, um diese Einstellung zu nutzen.',
  },
  profiles: {
    unavailable: 'Der Profil-Editor ist in dieser Ansicht nicht verfügbar.',
  },
  updates: {
    unavailable: 'Updates sind in dieser Ansicht nicht verfügbar.',
  },
  multiHost: {
    role: {
      label: 'Rolle dieses Rechners',
      hint: 'Rechner im selben Netz können zusammenarbeiten: Ein freigebender Rechner lässt einen gekoppelten Rechner seine Sessions steuern; ein steuernder Rechner zeigt die Sessions freigebender Rechner. Immer nur eine Rolle.',
      options: {
        off: 'Aus',
        share: 'Freigeben',
        control: 'Andere steuern',
      },
      descriptions: {
        off: 'Dieser Rechner ist im Netz nicht erreichbar. Kopplungen bleiben erhalten.',
        share: 'Ein gekoppelter Rechner im selben Netz darf die Sessions dieses Rechners steuern.',
        control: 'Dieser Rechner zeigt und steuert die Sessions freigebender Rechner im selben Netz.',
      },
      saving: 'Rolle wird gewechselt…',
      failed: 'Die Rolle wurde nicht geändert.',
      conflictShare: 'Hebe zuerst die Kopplung auf – danach kann dieser Rechner andere steuern.',
      conflictControl:
        'Entferne zuerst alle Rechner unter „Andere steuern“ – danach kann dieser Rechner freigeben.',
      unpairAction: 'Kopplung aufheben…',
    },
    off: 'Schalte „Freigeben“ ein, damit ein anderer Rechner im selben Netz diesen steuern kann, oder „Andere steuern“, um von hier einen freigebenden Rechner zu steuern.',
    share: {
      starting: 'Freigeben wird eingerichtet…',
      notices: {
        label: 'Sicherheitshinweise',
        dismiss: 'Verstanden',
        failed: 'Der Hinweis konnte nicht bestätigt werden.',
        unknownName: 'Der gekoppelte Rechner',
        unknownAddress: 'einer unbekannten Adresse',
        misuse: {
          title: 'Kopplung wegen Missbrauchs gelöscht',
          wrong_secret:
            '{name} hat sich am {time} von {address} mit dem richtigen Schlüssel, aber einem falschen Geheimnis verbunden. Die Kopplung wurde sofort gelöscht und laufende Claude-Arbeit beendet. Prüfe {name}, bevor du neu koppelst.',
          two_instances:
            'Am {time} waren zwei Prozesse gleichzeitig als {name} aktiv, zuletzt von {address}: Die Schlüssel wurden kopiert. Die Kopplung wurde sofort gelöscht und laufende Claude-Arbeit beendet. Prüfe {name}, bevor du neu koppelst.',
          reported:
            '{name} hat am {time} gemeldet, dass ein fremder Prozess seine Kopplung benutzt hat. Die Kopplung wurde sofort gelöscht und laufende Claude-Arbeit beendet. Prüfe {name}, bevor du neu koppelst.',
        },
        expired: {
          title: 'Kopplung abgelaufen',
          body: 'Die Kopplung mit {name} ist am {time} abgelaufen. Kopple neu, um diesen Rechner weiter zu steuern.',
        },
        removed_remotely: {
          title: 'Kopplung am anderen Rechner aufgehoben',
          body: '{name} hat die Kopplung am {time} von {address} aus aufgehoben. Warst du das nicht, prüfe {name}, bevor du neu koppelst.',
        },
        address_changed: {
          title: 'Neue Adresse des gekoppelten Rechners',
          body: '{name} verbindet sich seit {time} von {address} (vorher {before}). Gesperrt wurde nichts. Nach einem Netz- oder Adresswechsel ist das normal; sonst hebe die Kopplung auf.',
        },
      },
      status: {
        heading: 'Fernzugang',
        listening: 'Erreichbar',
        stopped: 'Nicht erreichbar',
        listeningOn: 'Lauscht auf Port {port}.',
        addresses: 'Adressen dieses Rechners: {addresses}',
        noAddresses: 'Es wurde keine Netzadresse dieses Rechners gefunden.',
        hostName: 'Rechnername: {name}',
        failedReasons: {
          port_in_use: 'Ein anderes Programm nutzt Port {port}. Wähle unten einen anderen Port.',
          bind: 'Die gewählte Adresse gehört nicht zu diesem Rechner. Wähle unten eine andere Adresse.',
          tls_unsupported:
            'Diesem Node.js fehlt die nötige Verschlüsselung (ML-KEM, ML-DSA). Aktualisiere Node.js, um freizugeben.',
          listen: 'Windows hat das Lauschen auf dem Port nicht erlaubt.',
          store:
            'Die Kopplungsdatei konnte nicht geschrieben werden. Der Fernzugang bleibt aus, bis das gelingt.',
        },
      },
      checks: {
        label: 'Prüfungen',
        recheck: 'Erneut prüfen',
        checking: 'Prüfe…',
        failed: 'Die Prüfungen konnten nicht laufen.',
        status: { ok: 'OK', warning: 'Hinweis', error: 'Problem' },
        names: {
          port: 'Port',
          keys: 'Schlüssel und Zertifikat',
          keystore: 'Windows-Schlüsselspeicher',
          tls: 'Verschlüsselung (TLS 1.3, ML-KEM, ML-DSA)',
          addresses: 'Netzadressen',
        },
        details: {
          port: {
            warning: 'Der Port konnte nicht geprüft werden.',
            error: 'Ein anderes Programm nutzt den Port.',
          },
          keys: {
            warning: 'Der Schlüssel wurde neu erzeugt – kopple den steuernden Rechner erneut.',
            error: 'Der Schlüssel oder sein Zertifikat konnte nicht erzeugt oder geladen werden.',
          },
          keystore: {
            warning: 'Der Windows-Schlüsselspeicher hat langsam geantwortet.',
            error:
              'Der Windows-Schlüsselspeicher ist nicht verfügbar; Schlüssel können nicht sicher gespeichert werden (braucht Node.js 26.9 oder neuer).',
          },
          tls: {
            warning: 'Der Selbsttest der Verschlüsselung hat ein Problem gemeldet.',
            error: 'Der Selbsttest der Verschlüsselung ist fehlgeschlagen.',
          },
          addresses: {
            warning: 'Es wurde keine Adresse in einem lokalen Netz gefunden.',
            error: 'Es wurde keine Netzadresse dieses Rechners gefunden.',
          },
        },
      },
      firewall: {
        title: 'Windows-Firewall',
        body: 'Parallax prüft und ändert die Windows-Firewall nicht – richte sie selbst ein: eingehende Verbindungen für Node.js auf dem Port oben erlauben, nur in privaten Netzwerken. Windows fragt eventuell beim ersten Start des Fernzugangs nach; je nach Rechner braucht das Administratorrechte. Ohne diese Erlaubnis kann sich der andere Rechner nicht verbinden.',
      },
      pairing: {
        heading: 'Rechner koppeln',
        hint: 'Zeigt einen einmaligen Code. Gib ihn innerhalb von {minutes} Minuten am steuernden Rechner unter „Andere steuern“ ein; nach {failures} falschen Eingaben verfällt der Code.',
        start: 'Rechner koppeln',
        starting: 'Code wird erzeugt…',
        codeLabel: 'Kopplungscode',
        validFor: 'Gültig noch {time}',
        minutesLeft: {
          one: 'Der Kopplungscode gilt noch {count} Minute.',
          other: 'Der Kopplungscode gilt noch {count} Minuten.',
        },
        computer: 'Rechnername',
        addresses: 'Adresse',
        port: 'Port',
        cancel: 'Koppeln abbrechen',
        cancelled: 'Das Koppeln wurde abgebrochen.',
        expired: 'Der Code ist abgelaufen. Starte das Koppeln bei Bedarf erneut.',
        closed: 'Das Kopplungsfenster wurde geschlossen (zum Beispiel nach zu vielen falschen Codes).',
        paired: 'Gekoppelt mit {name}.',
        openElsewhere:
          'Ein Kopplungsfenster ist bis {time} offen. Sein Code wurde in einem anderen Fenster angezeigt.',
        newCode: 'Neuen Code anzeigen',
        replaceTitle: 'Kopplung mit {name} ersetzen?',
        replaceBody:
          'Jeder Kopplungscode gehört zu einem neuen Schlüssel dieses Rechners. Die Kopplung mit {name} endet deshalb sofort, auch wenn du danach keinen Rechner koppelst. Was hier läuft, läuft weiter.',
        replaceConfirm: 'Aufheben und neu koppeln',
        keep: 'Kopplung behalten',
        failed: 'Das Koppeln konnte nicht starten.',
        level: 'Zugriff des gekoppelten Rechners',
        levelOnCard: 'Zugriff',
      },
      peer: {
        heading: 'Gekoppelter Rechner',
        none: 'Noch kein Rechner gekoppelt.',
        connected: {
          one: 'Verbunden ({count} Verbindung)',
          other: 'Verbunden ({count} Verbindungen)',
        },
        disconnected: 'Nicht verbunden',
        incompatible: 'Andere Parallax-Version',
        incompatibleHint:
          'Auf dem steuernden Rechner läuft Parallax {version}. Er wird abgelehnt, bis auf beiden Rechnern dieselbe Version läuft.',
        unknownVersion: 'unbekannt',
        pairedAt: 'Gekoppelt seit',
        lastSeen: 'Letzter Kontakt',
        never: 'Noch keiner',
        lastAddress: 'Letzte Adresse',
        noAddress: 'Unbekannt',
        expiresAt: 'Gültig bis',
        expiresSoon: 'Läuft bald ab',
        expiresIn: {
          one: 'Die Kopplung läuft in {count} Tag ab. Danach ist ein neuer Kopplungscode nötig: spätestens {maxDays} Tage nach dem Koppeln oder nach {idleDays} Tagen ohne Verbindung.',
          other:
            'Die Kopplung läuft in {count} Tagen ab. Danach ist ein neuer Kopplungscode nötig: spätestens {maxDays} Tage nach dem Koppeln oder nach {idleDays} Tagen ohne Verbindung.',
        },
        expired: 'Abgelaufen',
        expiredHint: 'Die Kopplung ist abgelaufen; {name} wird abgewiesen. Kopple neu.',
        clock: 'Uhr prüfen',
        clockHint:
          'Die Uhr dieses Rechners liegt vor dem Zeitpunkt der Kopplung. {name} wird abgewiesen, bis sie wieder stimmt.',
        unpair: 'Kopplung aufheben…',
        unpairTitle: 'Kopplung mit {name} aufheben?',
        unpairBody:
          'Seine Verbindungen werden sofort getrennt. Um diesen Rechner wieder zu steuern, muss er neu gekoppelt werden. Was Claude hier gerade tut, läuft weiter, außer du beendest es mit.',
        unpairConfirm: 'Kopplung aufheben',
        unpaired: 'Die Kopplung wurde aufgehoben.',
        unpairedStopped: 'Die Kopplung wurde aufgehoben und die laufende Claude-Arbeit beendet.',
        stopWork: 'Laufende Claude-Arbeit auf diesem Rechner beenden',
        stopWorkHint:
          'Beendet sofort alles, was Claude hier gerade tut – in Sessions, eingebetteten Terminals und Worktree-Skripten, auch deine eigene Arbeit. Sessions lassen sich danach fortsetzen; noch nicht gestartete Nachrichten werden verworfen.',
        renew: 'Schlüssel erneuern…',
        renewTitle: 'Schlüssel dieses Rechners erneuern?',
        renewBodyPaired:
          'Ein neuer Schlüssel hebt auch die Kopplung mit {name} auf; seine Verbindungen werden sofort getrennt. Kopple danach neu.',
        renewBody:
          'Dieser Rechner bekommt einen neuen Schlüssel. Früher gekoppelte Rechner können sich nicht mehr verbinden.',
        renewConfirm: 'Schlüssel erneuern',
        renewed: 'Der Schlüssel wurde erneuert.',
        renewedStopped: 'Der Schlüssel wurde erneuert und die laufende Claude-Arbeit beendet.',
        cancel: 'Abbrechen',
        failed: 'Die Aktion ist fehlgeschlagen.',
        level: 'Zugriff',
        raise: 'Verwalten erlauben…',
        lower: 'Nur steuern…',
        raiseTitle: '{name} diesen Rechner verwalten lassen?',
        raiseBody:
          '{name} darf dann auch Einstellungen, Profile (mit ihren Umgebungswerten), Updates und den Server dieses Rechners ändern. Seine Verbindungen werden einmal getrennt und verbinden sich mit dem neuen Zugriff neu.',
        raiseConfirm: 'Verwalten erlauben',
        lowerTitle: '{name} diesen Rechner nur steuern lassen?',
        lowerBody:
          'Einstellungen, Profile, Updates und der Server lassen sich dann nur an diesem Rechner ändern. Die Verbindungen von {name} werden einmal getrennt und verbinden sich neu.',
        lowerConfirm: 'Nur steuern',
        levelChanged: 'Der Zugriff wurde geändert.',
      },
      listener: {
        heading: 'Port und Adresse',
        port: 'Port',
        portHint:
          'Der steuernde Rechner verbindet sich mit diesem Port. Trage nach einer Änderung den neuen Port auch dort ein.',
        bindAddress: 'Adresse',
        bindAddressHint: 'Alle Adressen oder nur ein Netz dieses Rechners.',
        allAddresses: 'Alle Adressen ({address})',
        failed: 'Die Einstellung wurde nicht gespeichert.',
      },
      log: {
        heading: 'Verbindungsprotokoll',
        hint: 'Jeder Versuch, sich mit diesem Rechner zu verbinden, zusammengefasst je Adresse und Minute. Einträge bleiben {days} Tage erhalten, Sicherheitsereignisse getrennt davon {securityDays} Tage.',
        filter: {
          label: 'Einträge anzeigen',
          all: 'Alle',
          rejected: 'Abgelehnte Versuche',
          security: 'Sicherheit',
        },
        refresh: 'Aktualisieren',
        loading: 'Protokoll wird geladen…',
        failed: 'Das Protokoll konnte nicht geladen werden.',
        retry: 'Erneut versuchen',
        empty: 'Noch keine Einträge.',
        emptyRejected: 'Keine abgelehnten Versuche.',
        emptySecurity: 'Keine Sicherheitsereignisse.',
        details: {
          wrong_secret: 'richtiger Schlüssel, falsches Geheimnis',
          two_instances: 'zwei gleichzeitig aktive Prozesse',
          reported: 'vom gekoppelten Rechner gemeldet',
          mismatch: 'falscher Beweis',
          zero_key: 'Beweis ohne Schlüssel (beim Beenden)',
          timeout: 'kein Beweis in der Zeit',
          excess: 'zu viele Daten',
          addressBefore: 'vorher {address}',
        },
        columns: { time: 'Zeit', address: 'IP-Adresse', kind: 'Ereignis', count: 'Anzahl', name: 'Name' },
        count: '{count}×',
        rejected: 'abgelehnt',
        noName: '–',
        unverified: 'ungeprüft',
        unverifiedHint: 'Die Gegenseite hat diesen Namen selbst angegeben; er ist nicht geprüft.',
        kinds: {
          pair_ok: 'Gekoppelt',
          pair_failed: 'Koppeln fehlgeschlagen',
          pair_expired: 'Kein Kopplungsfenster offen',
          pair_rate_limited: 'Zu viele Kopplungsversuche',
          unknown_key: 'Unbekannter Schlüssel',
          revoked_key: 'Schlüssel einer aufgehobenen Kopplung',
          bad_certificate: 'Unbrauchbares Zertifikat',
          proof_failed: 'Verbindungsbeweis fehlgeschlagen',
          tls_failed: 'Verschlüsselung abgebrochen',
          rate_limited: 'Zu viele Verbindungen',
          browser_rejected: 'Browser-Anfrage abgelehnt',
          version_mismatch: 'Andere Parallax-Version',
          connected: 'Verbunden',
          disconnected: 'Getrennt',
          unpaired: 'Kopplung aufgehoben',
          level_changed: 'Stufe geändert',
          manage_command: 'Verwaltung',
          terminal_opened: 'Terminal geöffnet',
          misuse: 'Missbrauch – Kopplung gelöscht',
          expired: 'Kopplung abgelaufen',
          key_renewed: 'Schlüssel erneuert',
          address_changed: 'Neue Adresse',
        },
      },
    },
    control: {
      heading: 'Rechner',
      hint: 'Füge freigebende Rechner im selben Netz mit ihrem Kopplungscode hinzu. Ihre Sessions erscheinen in der Seitenleiste in dieser Reihenfolge, nach diesem Rechner.',
      empty:
        'Noch kein Rechner hinzugefügt. Wähle auf dem anderen Rechner „Freigeben“ und „Rechner koppeln“ und füge ihn dann hier hinzu.',
      add: 'Rechner hinzufügen…',
      limit: 'Höchstens {max} Rechner lassen sich hinzufügen.',
      list: 'Hinzugefügte Rechner',
      status: {
        connecting: 'Verbinde…',
        connected: 'Verbunden',
        unreachable: 'Nicht erreichbar',
        incompatible: 'Andere Version',
        revoked: 'Kopplung aufgehoben',
      },
      version: 'Parallax {version}',
      versionUnknown: 'Version noch nicht bekannt',
      updateHint: 'Parallax auf {name} auf {version} aktualisieren.',
      updateHintPlain: 'Auf {name} dieselbe Parallax-Version wie auf diesem Rechner verwenden.',
      revokedHint: '{name} nimmt diesen Rechner nicht mehr an. Mit einem neuen Code von {name} neu koppeln.',
      revokedReasons: {
        misuse:
          'Die Kopplung mit {name} wurde wegen Missbrauchs gelöscht. Prüfe beide Rechner, bevor du mit einem neuen Code von {name} neu koppelst.',
        expired: 'Die Kopplung mit {name} ist abgelaufen. Mit einem neuen Code von {name} neu koppeln.',
      },
      unreachableKey:
        'An dieser Adresse antwortet ein Rechner mit einem anderen Schlüssel: Auf {name} wurde neu gekoppelt, oder es ist ein anderer Rechner. Prüfe die Adresse oder kopple neu.',
      unreachableStore:
        'Die Sicherheitsdaten der Kopplung lassen sich auf diesem Rechner nicht lesen oder speichern. Bis das gelingt, verbindet er sich nicht mit {name}.',
      validUntil: 'Kopplung gültig bis {time}',
      expiresIn: {
        one: 'Die Kopplung mit {name} läuft in {count} Tag ab. Kopple vorher mit einem neuen Code von {name} neu.',
        other:
          'Die Kopplung mit {name} läuft in {count} Tagen ab. Kopple vorher mit einem neuen Code von {name} neu.',
      },
      notice: {
        dismiss: 'Verstanden',
        unknownAddress: 'einer unbekannten Adresse',
        misuse: {
          title: 'Kopplung wegen Missbrauchs gelöscht',
          body: '{name} hat die Kopplung am {time} gelöscht: Sie wurde mit einem falschen Geheimnis oder von zwei Prozessen zugleich benutzt. Prüfe diesen Rechner und {name}, bevor du neu koppelst.',
        },
        foreign_instance: {
          title: 'Fremder Prozess in der Kopplung',
          body: 'Ein Prozess, der nicht von diesem Rechner stammt, hat die Kopplung mit {name} benutzt, zuletzt am {time} von {address}. Dieser Rechner hat die Kopplung beendet und meldet es {name}. Prüfe beide Rechner, bevor du neu koppelst.',
        },
        expired: {
          title: 'Kopplung abgelaufen',
          body: 'Die Kopplung mit {name} ist am {time} abgelaufen. Mit einem neuen Code von {name} neu koppeln.',
        },
        address_changed: {
          title: 'Neue Adresse dieses Rechners',
          body: '{name} sieht diesen Rechner seit {time} unter {address}. Gesperrt wurde nichts. Nach einem Netz- oder Adresswechsel ist das normal; sonst hebe die Kopplung auf {name} auf.',
        },
      },
      pending: {
        heading: 'Noch nicht aufgehoben',
        hint: 'Diese Rechner wurden hier entfernt, konnten aber noch nicht gefragt werden. Parallax fragt weiter, bis sie bestätigen oder die Kopplung dort abläuft. Lehnt ein Rechner diesen Schlüssel einen ganzen Tag lang ab, hört Parallax auf: Meist ist die Kopplung dort schon weg – sicher ist es erst, wenn du dort nachsiehst.',
        list: 'Offene Entfernungen',
        since: 'Entfernt am {time} · Versuche bis {until}',
        lastError: 'Letzter Versuch: {error}',
        drop: 'Verwerfen…',
        dropTitle: 'Offenes Entfernen von {name} verwerfen?',
        dropBody:
          'Dieser Rechner löscht seinen Schlüssel und fragt {name} nicht mehr. Auf {name} bleibt die Kopplung stehen, bis sie abläuft oder du sie dort aufhebst.',
        dropConfirm: 'Verwerfen',
        dropCancel: 'Behalten',
        dropFailed: 'Das offene Entfernen wurde nicht verworfen.',
      },
      address: 'Adresse {address}, Port {port}',
      lastConnected: 'Zuletzt verbunden {time}',
      neverConnected: 'Noch nicht verbunden',
      actions: {
        moveUp: '{name} nach oben',
        moveDown: '{name} nach unten',
        reconnect: 'Neu verbinden',
        edit: 'Bearbeiten…',
        pairAgain: 'Neu koppeln…',
        remove: 'Entfernen…',
      },
      failed: 'Die Änderung wurde nicht gespeichert.',
      form: {
        addTitle: 'Rechner hinzufügen',
        addDescription:
          'Öffne auf dem anderen Rechner Einstellungen → Mehrere Rechner, wähle „Freigeben“ und „Rechner koppeln“. Gib hier seine Adresse, den Port und den dort angezeigten Code ein.',
        pairAgainTitle: '{name} neu koppeln',
        pairAgainDescription:
          'Lass dir auf {name} einen neuen Kopplungscode zeigen (Einstellungen → Mehrere Rechner → „Rechner koppeln“) und gib ihn hier ein. Name, Farbe und Platz in der Liste bleiben.',
        editTitle: '{name} bearbeiten',
        name: 'Name',
        nameHint: 'Steht in der Seitenleiste und auf seinem Badge.',
        address: 'Adresse',
        addressHint: 'IP-Adresse oder Rechnername im selben Netz.',
        port: 'Port',
        portHint: 'Der Port, den der andere Rechner anzeigt (Standard {port}).',
        portInvalid: 'Gib einen Port von {min} bis {max} ein.',
        code: 'Kopplungscode',
        codeHint: '28 Zeichen in 7 Gruppen, wie auf dem anderen Rechner angezeigt.',
        codeInvalid: 'Das ist kein vollständiger Kopplungscode – prüfe jedes Zeichen.',
        color: 'Farbe',
        colors: {
          blue: 'Blau',
          green: 'Grün',
          amber: 'Bernstein',
          violet: 'Violett',
          rose: 'Rosa',
          teal: 'Türkis',
          orange: 'Orange',
          slate: 'Schiefer',
        },
        pairing: 'Kopple…',
        submitAdd: 'Koppeln und hinzufügen',
        submitPairAgain: 'Neu koppeln',
        save: 'Speichern',
        saving: 'Speichere…',
        cancel: 'Abbrechen',
        addFailed: 'Der Rechner wurde nicht hinzugefügt.',
        saveFailed: 'Die Änderungen wurden nicht gespeichert.',
        addressInUse:
          'An dieser Adresse und diesem Port ist schon {name} eingetragen. Kopple diesen Eintrag neu, statt ihn ein zweites Mal hinzuzufügen.',
        pairInstead: '{name} neu koppeln',
      },
      remove: {
        title: '{name} entfernen?',
        body: 'Seine Sessions verschwinden aus diesem Fenster. Dieser Rechner bittet {name}, die Kopplung ebenfalls aufzuheben.',
        bodyUnreachable:
          '{name} ist gerade nicht erreichbar. Er wird hier sofort entfernt; die Kopplung dort hebt Parallax auf, sobald {name} wieder erreichbar ist.',
        confirm: 'Entfernen',
        cancel: 'Abbrechen',
        failed: 'Der Rechner wurde nicht entfernt.',
        done: '{name} wurde entfernt.',
        doneUnreachable:
          '{name} wurde hier entfernt, hat das Aufheben aber noch nicht bestätigt. Parallax versucht es weiter (siehe „Noch nicht aufgehoben“).',
      },
    },
    levels: {
      control: 'Steuern',
      controlHint:
        'Sessions, Dateien und das Terminal. Über das Terminal kann der andere Rechner alles, was dein Benutzerkonto hier darf – kopple nur eigene Rechner.',
      manage: 'Verwalten',
      manageHint:
        'Dazu Einstellungen, Profile (mit ihren Umgebungswerten), Updates, der Server und diese Kopplung. Nur nötig, wenn dieser Rechner ohne eigenen Desktop läuft.',
    },
    schedulesAfterUnpair:
      'Zeitpläne, die ein verwaltender Rechner hier angelegt hat, laufen nach dem Aufheben der Kopplung weiter. „{stopWork}“ pausiert alle Zeitpläne dieses Rechners.',
  },
  files: {
    editor: 'Editor für „Im Editor öffnen“',
    editorHint:
      'Parallax öffnet eine Datei in diesem Programm an der genannten Zeile. Standard ist Notepad++; die Änderung gilt ab der nächsten geöffneten Datei.',
    presets: {
      notepadpp: 'Notepad++',
      vscode: 'Visual Studio Code',
      custom: 'Eigenes Programm',
      system: 'Windows-Standardprogramm',
      vscodium: 'VSCodium',
      zed: 'Zed',
      sublime: 'Sublime Text',
      kate: 'Kate',
      gnome_text_editor: 'GNOME Text Editor',
      gedit: 'gedit',
    },
    defaultBadge: 'Standard',
    detecting: 'Programm wird gesucht…',
    found: 'Gefunden: {path}',
    notFound: 'Auf diesem Computer nicht gefunden',
    missing: 'Noch kein Editor gewählt: Der bisherige ist hier nicht installiert. Wähle oben einen aus.',
    detectFailed: 'Es ließ sich nicht prüfen, welche Editoren installiert sind.',
    systemHint:
      'Öffnet eine Datei mit dem Programm, das Windows ihrem Typ zuordnet – nur für harmlose Typen ({extensions}). Andere Dateien lassen sich so nicht öffnen.',
    path: 'Programm (.exe)',
    pathOptional: 'Eigener Pfad (optional)',
    pathOptionalHint:
      'Leer = die Installation, die Parallax gefunden hat. Gib den vollständigen Pfad einer .exe an, um eine andere zu nutzen.',
    customHint: 'Der vollständige lokale Pfad der .exe-Datei des Programms.',
    pathPlaceholder: 'C:\\Programme\\Editor\\editor.exe',
    pathExists: 'Das Programm ist vorhanden.',
    pathMissing: 'Unter diesem Pfad gibt es kein Programm (mehr).',
    args: 'Argumente',
    argsHint: 'Ein Argument pro Zeile. Platzhalter: {file} (Pflicht), {line} und {col} (1, wenn unbekannt).',
    preview: 'Kommandozeile (Beispiel)',
    previewHint: 'Für Zeile {line}, Spalte {col} von {sample}.',
    save: 'Editor speichern',
    unsaved: 'Noch nicht gespeichert',
    issues: {
      path: 'Gib einen vollständigen lokalen Pfad an (etwa C:\\…) – keinen Netzwerk- und keinen relativen Pfad.',
      not_exe: 'Das Programm muss eine .exe-Datei sein.',
      blocked:
        'Dieses Programm kann nicht der Editor sein (Shells, Skript-Hosts und der Explorer sind gesperrt).',
      required: 'Gib den Pfad des Programms an.',
      file_placeholder: 'Ein Argument muss {placeholder} enthalten.',
      too_long: 'Dieser Eintrag ist zu lang.',
      too_many: 'Höchstens {max} Argumente.',
      invalid: 'Dieser Eintrag ist ungültig.',
    },
    posix: {
      system: 'Standardprogramm des Desktops',
      systemHint:
        'Öffnet eine Datei mit dem Programm, das der Desktop ihrem Typ zuordnet – nur für harmlose Typen ({extensions}). Andere Dateien lassen sich so nicht öffnen.',
      path: 'Programm',
      pathOptionalHint:
        'Leer = die Installation, die Parallax gefunden hat. Gib den vollständigen Pfad eines Programms an, um ein anderes zu nutzen.',
      customHint: 'Der vollständige Pfad des Programms auf diesem Rechner.',
      pathPlaceholder: '/usr/bin/editor',
      pathIssue: 'Gib einen vollständigen Pfad an (etwa /usr/bin/…) – keinen relativen Pfad.',
      noEditor: 'Dieser Rechner hat keinen Desktop: Dateien öffnen sich im Viewer von Parallax.',
      editorHint:
        'Parallax öffnet eine Datei in diesem Programm an der genannten Zeile. Standard ist das Standardprogramm des Desktops; die Änderung gilt ab der nächsten geöffneten Datei.',
      blockedIssue:
        'Dieses Programm kann nicht der Editor sein (Shells, Interpreter, Terminal-Emulatoren und Öffner wie xdg-open sind gesperrt).',
    },
  },
  console: {
    defaultShell: 'Standard-Shell',
    defaultShellHint:
      'Startet im Terminal-Tab des Seitenpanels (Terminal-Knopf in der Kopfzeile der Session, Alt+T) und als Fenster mit Alt+K. Der Pfeil neben dem Terminal-Knopf bietet jede Shell an.',
    shells: {
      cmd: 'Eingabeaufforderung (cmd)',
      powershell: 'Windows PowerShell',
      gitbash: 'Git Bash',
      login: 'Login-Shell',
      bash: 'Bash',
      zsh: 'Zsh',
      fish: 'fish',
      pwsh: 'PowerShell 7',
    },
    defaultBadge: 'Standard',
    gitBashWindow: 'Fenster für Git Bash',
    gitBashWindowHint:
      'mintty ist das Fenster des Startmenü-Eintrags „Git Bash“. Das Standard-Terminal ist das, welches Windows für Konsolen verwendet, zum Beispiel Windows Terminal.',
    windows: {
      mintty: 'mintty (wie „Git Bash“)',
      terminal: 'Standard-Terminal von Windows',
    },
    gitDir: 'Ordner von Git for Windows (optional)',
    gitDirHint:
      'Leer = die Installation, die Parallax gefunden hat. Gib den Ordner mit git-bash.exe an, um eine andere zu verwenden.',
    gitDirPlaceholder: 'C:\\Program Files\\Git',
    gitDirInvalid:
      'Gib einen vollständigen lokalen Pfad an (wie C:\\…) – keinen Netzwerkpfad, keinen relativen Pfad.',
    detecting: 'Suche Git for Windows…',
    found: 'Git Bash gefunden: {path}',
    notFound: 'Git for Windows wurde auf diesem Rechner nicht gefunden.',
    detectFailed: 'Konnte nicht prüfen, ob Git for Windows installiert ist.',
    environment:
      'Shells starten im Ordner der Session mit deiner normalen Umgebung – ohne das Profil der Session, ein dort getipptes claude nutzt also dein Standardkonto.',
  },
  systemIntegrationOff:
    'Nur beim installierten Parallax-Server verfügbar (Standard-Datenordner, echtes Claude Code, kein Entwicklungsmodus).',
  validation: {
    range: 'Gib eine ganze Zahl von {min} bis {max} ein.',
    rangeOrEmpty: 'Lass das Feld leer oder gib eine ganze Zahl von {min} bis {max} ein.',
  },
  sounds: {
    names: {
      chime: 'Glockenspiel',
      ping: 'Ping',
      pop: 'Plopp',
      bell: 'Glocke',
      alert: 'Warnton',
    },
    locked:
      'Töne aktivieren: Klicke irgendwo in dieses Fenster oder drücke eine Taste – Browser spielen Töne erst danach ab.',
  },
  manage: {
    computer: 'Rechner',
    thisComputer: 'Dieser Rechner',
    managed: '{name} (verwaltet)',
    hint: 'Einstellungen, Profile und Updates von {name}: Jede Änderung wird dort gespeichert.',
  },
  projects: {
    unavailable:
      'Einstellungen je Projekt brauchen den Git-Dienst eines neueren Parallax auf diesem Rechner.',
    intro:
      'Alles optional: Ohne Einstellungen legt Parallax von sich aus keinen Worktree an, startet keinen Befehl und belegt keine Ports. Ein Projekt ist ein Git-Repository; seine Einstellungen gelten für Sessions im eigenen Worktree („Neue Session“ → „In eigenem Worktree“).',
    commandsNote:
      'Die Befehle kommen nur von dir – nie aus dem Repository – und laufen sichtbar in einem Terminal-Tab der Session, wo du sie abbrechen kannst.',
    portsNote:
      'Portbereich: Jeder neue Worktree bekommt 10 freie Ports ab 41000. Der erste steht in der Variablen PARALLAX_WORKTREE_PORT – in Claude Code, in Setup und Teardown und in den Terminals der Session. Dein Projekt muss sie selbst nutzen, z. B. als Port seines Dev-Servers.',
    list: 'Projekte',
    scanning: 'Repositories deiner Sessions werden gesucht…',
    empty: 'Noch keine Projekte. Ein Git-Repository erscheint hier, sobald eine Session darin läuft.',
    badges: {
      setup: 'Setup',
      teardown: 'Teardown',
      ports: 'Ports',
      worktreeDefault: 'Worktree als Standard',
    },
    setup: 'Setup-Befehl',
    setupHint:
      'Läuft in einem neuen Worktree direkt nach dem Anlegen, z. B. Abhängigkeiten installieren. Eine erste Nachricht wartet darauf. Leer = nichts.',
    setupPlaceholder: 'pnpm install --frozen-lockfile',
    teardown: 'Teardown-Befehl',
    teardownHint: 'Läuft im Worktree, bevor Parallax ihn löscht, z. B. Container stoppen. Leer = nichts.',
    teardownPlaceholder: 'docker compose down',
    shell: 'Shell für beide Befehle',
    shellDefault: 'Wie „Konsole“ ({shell})',
    ports: 'Portbereich je Worktree',
    portsHint: 'Zehn freie Ports je Worktree; der erste in PARALLAX_WORKTREE_PORT.',
    worktreeDefault: 'Neue Sessions im eigenen Worktree starten',
    worktreeDefaultHint: '„In eigenem Worktree“ ist in „Neue Session“ für dieses Projekt eingeschaltet.',
    reset: 'Einstellungen dieses Projekts entfernen',
  },
};
