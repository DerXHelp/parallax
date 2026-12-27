# Parallax

Mission Control für viele parallele Claude-Code-Sessions. Parallax läuft lokal unter Windows und Ubuntu: Ein kleiner
Server auf `127.0.0.1` steuert für jede Session das installierte Claude Code, die Oberfläche ist ein Chrome-Fenster.
Du siehst auf einen Blick, welche Session arbeitet, welche auf dich wartet und was fertig ist, gibst Freigaben und Pläne
frei, ohne den Faden zu verlieren, prüfst die Änderungen jeder Session und committest sie. Wiederkehrende Aufgaben
starten nach Plan zu festen Zeiten als eigene Session. Auf Wunsch steuert ein
Parallax auch die Sessions anderer Rechner im selben Netz.

[Installieren](#installieren) · [Was Parallax kann](#was-parallax-kann) · [Mehrere Rechner](#mehrere-rechner) ·
[Datenschutz und Sicherheit](#datenschutz-und-sicherheit) · [Fehlerbehebung](#fehlerbehebung)

## So sieht Parallax aus

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img src="docs/screenshots/overview-light.png" alt="Parallax mit neun Sessions in vier Projekten: links die Seitenleiste mit vier Favoriten und Filter, nach Projekt gruppiert, mit dem Zustand jeder Session (auch „Fragen im Text“), einer Worktree-Session und einem stummgeschalteten Projekt; rechts das Transkript einer arbeitenden Session mit Schrittgruppe, neuer Datei, Diff und laufendem Testlauf, darunter Aufgabenleiste und Eingabefeld">
</picture>

**Viele Sessions auf einen Blick.** Ganz oben stehen deine Favoriten: Ein Klick startet dort eine neue Session, ihr Icon
kennzeichnet das Projekt überall. Die Seitenleiste ordnet die Sessions nach Projekt und zeigt je Session, ob sie
arbeitet (mit dem aktuellen Schritt), auf eine Freigabe oder einen Plan wartet, Fragen im Text hat, fertig und noch
ungelesen ist oder schläft – dazu Branch, Modell, Kontext und die Abo-Limits. Der Filter darüber zeigt nur Wartende, Arbeitende oder
Ungelesene; eine Session im eigenen Worktree steht unter ihrem Repository. Rechts das Transkript: kompakte
Schrittgruppen, eine neue Datei, ein Diff und ein laufender Testlauf, der sich in den Hintergrund schicken lässt.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/plan-dark.png">
  <img src="docs/screenshots/plan-light.png" alt="Plan-Freigabe in Parallax: Plan v2 wartet in der Leiste über dem Eingabefeld mit einer offenen Frage und einem Risiko, im Transkript Plan v1 mit dem Feedback des Nutzers, im Seitenpanel oben die Prüfpunkte, darunter der Plan mit Gliederung, Änderungsbalken zu v1 und einem Ersetzungsvorschlag">
</picture>

**Pläne prüfen, ohne den Faden zu verlieren.** Plan v2 wartet in der Leiste über dem Eingabefeld – kein Dialog, der
alles andere blockiert; die Karte nennt die offenen Prüfpunkte. Das Seitenpanel zeigt oben die offene Frage und das
Risiko, darunter den Plan mit Gliederung. Balken am Rand markieren, was sich seit v1 geändert hat, „+28 −5“ nennt den
Umfang. Eine Anmerkung schlägt vor, das Standardlimit auf 100 Anfragen pro Minute anzuheben. Im Transkript steht v1 mit
dem Feedback, das zu v2 geführt hat.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/questions-dark.png">
  <img src="docs/screenshots/questions-light.png" alt="Fragen im Text: Claudes Antwort mit sechs markierten und nummerierten Fragen, zwei davon schon beantwortet; über dem Eingabefeld die Karte mit Parallax-Kennung, Fortschritt „2 von 6 beantwortet“, einer Zeile je Frage und dem offenen Antwortfeld mit Schnellantworten; im Senden-Knopf „Mit 2 Antworten senden“; oben die Leiste „Durchgehen · 2 von 4“, in der Seitenleiste die türkise Zeile „6 Fragen im Text“">
</picture>

**Fragen im Text beantworten, alles Wartende durchgehen.** Claude hat seine Fragen mitten in die Antwort geschrieben –
in einen Zwischentext, in eine Liste und unter „Offen für dich“. Parallax findet sie, nummeriert sie im Transkript und
sammelt sie in einer Karte über dem Eingabefeld: eine Zeile je Frage, die aktuelle mit Antwortfeld, „Ja“, „Nein“ und
„Entscheide du“, ✕ für alles, was keine Frage ist. Enter führt von Frage zu Frage und schickt am Ende alle Antworten mit
Zitaten als eine Nachricht. Wer lieber etwas anderes schreibt, schreibt es einfach und drückt Enter. Die Karte
trägt die Kennung „Parallax“, denn Claude wartet nicht darauf – das unterscheidet sie von Claudes eigenen Fragen in
der Leiste. Oben läuft „Durchgehen“: eine Runde durch alle Sessions, die auf dich warten, hier Station 2 von 4.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/review-dark.png">
  <img src="docs/screenshots/review-light.png" alt="Tab „Änderungen“ einer Worktree-Session: Branch mit zwei Commits zum Pushen, Vergleich seit dem Start der Session, Diff einer Datei mit einem offenen und einem gesendeten Zeilenkommentar, darunter „An Claude senden“ und das Commit-Feld; im Transkript die Review-Nachricht und Claudes Antwort">
</picture>

**Änderungen prüfen und committen.** Der Tab „Änderungen“ zeigt alles, was die Session seit ihrem Start geändert hat,
Datei für Datei. Zeilen lassen sich kommentieren; „An Claude senden“ legt alle offenen Kommentare als einen Block ins
Eingabefeld. Gesendete Kommentare klappen sich ein, die Antwort steht im Transkript. Die Git-Leiste committet, legt
Branches an und pusht. Diese Session arbeitet in einem eigenen Worktree und stört so keine andere.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/files-dark.png">
  <img src="docs/screenshots/files-light.png" alt="Datei-Viewer im Seitenpanel mit Syntax-Highlighting, im Transkript ein Explore-Agent im Hintergrund, eine Seitenfrage außerhalb des Kontexts, Dateiverweise und ein Diff">
</picture>

**Dateien, Seitenfragen, Hintergrund-Agenten.** Dateiverweise im Transkript öffnen die Datei im Seitenpanel (mit
Syntax-Highlighting, auf Wunsch im Editor oder Explorer). Ein Explore-Agent läuft im Hintergrund weiter und meldet
seinen Fortschritt, eine Seitenfrage wird beantwortet, ohne im Kontext zu landen.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/search-dark.png">
  <img src="docs/screenshots/search-light.png" alt="Volltextsuche nach „Zeitzone“: Treffer aus vier Sessions, gruppiert je Session mit Projekt, Art des Treffers (Prompt, Antwort, Fazit) und markiertem Suchwort, darunter zwei archivierte Sessions">
</picture>

**Alles wiederfinden.** Strg+Umschalt+F durchsucht Prompts, Antworten, Titel, Fazits und Pläne aller Sessions – auch
der archivierten. Ein Treffer öffnet die Session an genau dieser Stelle.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/schedules-dark.png">
  <img src="docs/screenshots/schedules-light.png" alt="Dialog „Zeitpläne“: ein Lighthouse-Check werktags um 14:00, dessen Lauf auf eine Freigabe wartet, ein einmaliger Zeitplan „Release 2.4 vorbereiten“ für morgen 07:30 mit neuem Worktree je Lauf und ein Wochenbericht mit einem verpassten Termin; je Zeitplan der Rhythmus, der nächste Termin und der letzte Lauf mit Link zur Session und ihrem Status; in der Seitenleiste die Zeile „Geplant (5) · nächster Fr 07:30“ und Sessions mit dem Abzeichen „Geplant · 14:00“">
</picture>

**Später und regelmäßig.** Ein Plan startet zu festen Zeiten eine neue Session, etwa werktags um 14:00 einen
Lighthouse-Check, mittwochs ein Update der Abhängigkeiten oder einmalig morgen früh die Vorbereitung eines Releases.
Jeder Lauf ist eine normale Session mit dem Abzeichen „Geplant“; verpasste Termine holt Parallax nicht nach, sondern
meldet sie. Eine Nachricht an eine laufende Session lässt sich ebenso für später planen, etwa für die Zeit nach dem
Limit-Reset.

<sub>Projekte und Daten in den Bildern sind erfunden.</sub>

## Was Parallax kann

### Sessions im Blick
- **Seitenleiste** nach Projekt gruppiert oder als flache Liste. Je Session: Zustand, was sie gerade tut („Führt aus:
  Tests ausführen“, „Wartet auf Freigabe: …“, „Hat eine Frage: …“) oder das Fazit des letzten Turns, Branch und Modell; rechts der Kontext in Prozent bis zum
  Autocompact, darunter sein Füllstand als feine Linie. Die Zahl wartender Sessions steht auch im Fenstertitel.
- **„Wartet“** über der Liste zählt die Sessions, die eine Antwort brauchen; jeder Klick führt zur nächsten (auch mit
  Alt+N). Alt+1…9 wählt die Sessions der Reihe nach, Strg+K sucht eine Session nach Titel, Ordner oder Branch.
  Danach steht der Cursor gleich im Eingabefeld oder auf der offenen Entscheidung.
- **Durchgehen** (Knopf neben „Wartet“ oder Alt+Umschalt+N): eine Runde durch alles, was auf dich wartet – die am
  längsten wartende Session zuerst, danach die ungelesenen. Die Leiste oben zeigt „2 von 5“, Zurück und Weiter (Alt+N).
  Nach deiner Antwort, einer gesendeten Nachricht oder `/exit` geht es von selbst zur nächsten; beim Ankommen steht der
  Fokus schon auf der Freigabe, der ersten offenen Frage oder dem Sprung zum Neuen. Ob ungelesene Sessions dazugehören,
  stellst du im Menü der Leiste ein.
- **Favoriten** für die Verzeichnisse, aus denen du am meisten arbeitest: mit Symbol, zwei Buchstaben oder einem
  eigenen Bild (PNG, JPEG, ICO, SVG …, wird passend verkleinert), Farbe und Name, oben in der Seitenleiste. Ein Klick
  (oder Alt+Umschalt+1…9) startet dort sofort eine Session, auf Wunsch mit einem eigenen Profil; das Icon steht überall,
  wo der Ordner vorkommt. Anlegen: Rechtsklick auf den Projektkopf oder die Session, der Stern in „Neue Session“ oder „+“
  neben den Kacheln.
- **Ordner-Icons** für jedes andere Verzeichnis: Rechtsklick auf den Projektkopf oder die Session, „Ordner-Icon…“ –
  Icon, Farbe und Name wie bei einem Favoriten, nur ohne Kachel oben. Der Schalter „In der Favoritenleiste“ im selben
  Dialog macht daraus jederzeit einen Favoriten und zurück.
- **Filter** über der Liste: „Alle“, „Wartet“, „Arbeitet“, „Ungelesen“ mit Zählern; nach Text (Titel, Ordner, Favorit,
  Branch) über die Lupe oben oder indem du in der Liste einfach lostippst.
- **Ordnung halten:** anheften, archivieren (das Archiv bleibt durchsuchbar), „Als ungelesen markieren“ und je Projekt
  „Benachrichtigungen stummschalten“ (Rechtsklick auf den Projektkopf).
- **Präsentationsmodus** für geteilte Bildschirme: Projekte per Rechtsklick auf den Projektkopf „Beim Präsentieren
  ausblenden“ markieren. Ist der Modus an (Zahnrad-Menü oder Alt+Umschalt+P), verschwinden ihre Sessions, Favoriten,
  Zeitpläne und Suchtreffer, und ihre Benachrichtigungen bleiben aus; eine Zeile oben in der Seitenleiste sagt, dass er an
  ist, und zählt ausgeblendete Sessions, die warten – ohne Namen.
- **Fertig mit einer Aufgabe:** `/exit` (oder `/quit`) im Eingabefeld archiviert die Session und wechselt zur nächsten
  in der Seitenleiste.
- **Schlafen legen:** Untätige Sessions schlafen nach einer einstellbaren Zeit ein und geben ihren Claude-Prozess frei;
  die nächste Nachricht setzt sie fort. Angeheftete Sessions und eine Session, die ein Fenster im Vordergrund zeigt,
  schlafen nie.
- **„Seit du zuletzt hier warst“** markiert, was neu ist, mit Sprung zur ersten neuen Nachricht.
- **Abo-Limits** unten in der Seitenleiste: je Anmeldung eine Zeile mit dem Fenster, das am vollsten ist – über alle
  verbundenen Rechner, dieselbe Anmeldung nur einmal, egal auf wie vielen Profilen und Rechnern sie läuft. Profile mit
  API-Key oder eigenem Endpunkt haben keine Zeile. Ein Klick zeigt alle Fenster mit Reset-Zeit, wo eine Anmeldung läuft,
  und lässt sie umbenennen oder ausblenden (zurück über Einstellungen → Allgemein). Mit mehreren Anmeldungen klappt der Pfeil die Leiste auf eine Zeile zu – die angeheftete
  Anmeldung oder die vollste. Ist ein Limit erreicht, setzt „Fortsetzen um …“ die Session nach dem Zurücksetzen von selbst
  fort.
- **Remote Control:** eine Session zusätzlich in der Claude-App (Handy oder claude.ai) verfolgen und beantworten.
  Von dort startet Claude auf Wunsch auch eine neue, eigenständige Session: „Leg ein neues Projekt für den Garten an und
  starte dort eine Session.“ Claude sucht den passenden Ordner unter deinen bisherigen Projekten, du bestätigst Ordner und
  erste Nachricht, und die neue Session steht in der Claude-App und in Parallax. Geht auch mit vorhandenen Ordnern.
- Die Seitenleiste lässt sich breiter ziehen und mit Alt+B zu einer schmalen Leiste einklappen; jede Session kann in
  einem eigenen Fenster laufen.

### Mit einer Session arbeiten
- **Kopfzeile:** Zustand, Titel, Ordner und Kontext; dazu jeder laufende Subagent und Hintergrundbefehl als Chip mit
  Namen und Laufzeit. Überfahren zeigt, was er gerade tut („Gerade: Running …“, vor wie vielen Sekunden), Tokens,
  Fortschritt und „Verlauf“. Ein Klick zeigt ihn im Tab „Aufgaben“; stoppen lässt er sich dort über „…“ an seiner
  Karte. Fehlgeschlagene stehen rot vorn, bis du
  sie dort gesehen hast. Ist es eng, rücken die übrigen hinter „+N“ oder in eine Zähler-Pille. Der Modus steht nur da,
  wenn er vom gewohnten abweicht; die Claude-Code-Version nur, wenn sie zu alt ist.
- **Transkript** kompakt (Schritte gruppiert) oder mit allen Schritten; Diffs jeder Änderung, Ausgaben von Befehlen,
  Karten für Subagenten mit Fortschritt und ihrem Verlauf. Laufende Befehle und Subagenten schickt
  „In den Hintergrund“ (Strg+B) weg, damit Claude weiterarbeitet.
- **Eingabefeld:** Nachrichten einreihen, während Claude arbeitet („Einreihen“, „Jetzt senden“); Bilder, PDFs und
  Dateien anhängen oder hineinziehen; lange eingefügte Texte als Chips; `@` für Projektdateien, `/` für alle Befehle der
  Konsole (was nur dort geht, führt ins Terminal);
  Umschalt+Tab wechselt den Berechtigungsmodus; Modell, Aufwand und eine Kontextanzeige mit „Jetzt komprimieren“.
  Entwürfe bleiben je Session erhalten, auch in anderen Fenstern.
- **Seitenfragen** („Kurz fragen…“ in der Seitenleiste oder `/btw`): Claude antwortet aus der Unterhaltung, ohne dass
  die Frage im Kontext landet.
- **Frühere Unterhaltungen** einer Session wieder aufnehmen; **Session-Info** mit MCP-Servern (neu verbinden, an/aus),
  Berechtigungen, Skills, CLAUDE.md, Hooks, Status und Export. Titel vergibt Parallax selbst, F2 benennt um.
- **Profile** legen fest, wie Claude Code startet: Programm, Konfigurationsordner (`CLAUDE_CONFIG_DIR`, z. B. für ein
  zweites Konto), Umgebungsvariablen, Argumente und Vorgaben für Modell, Modus und Aufwand. „Profil testen“ zeigt
  Version, Anmeldung und Abo.

### Freigaben, Fragen und Pläne
- **Nicht-modal:** Freigaben, Fragen von Claude und Eingabe-Anfragen von MCP-Servern (Formular oder Link) warten in
  einer Leiste über dem Eingabefeld, die übrigen Sessions laufen weiter. Geantwortet wird per Klick oder Strg+Enter –
  „Einmal erlauben“, „Immer erlauben“, „Ablehnen“, auch mit Begründung.
- **Fragen von Claude:** Jede Antwortmöglichkeit ist eine ganze Zeile mit Nummer, die Empfehlung trägt das Abzeichen
  „Empfohlen“, „Andere“ ist die letzte Zeile mit eigenem Textfeld, eine Notiz für Claude bleibt eingeklappt, bis man
  sie braucht. Bringt Claude Vorschauen mit (Code, Layout), stehen sie neben den Optionen und wechseln beim Überfahren.
  Mehrere Fragen sind Reiter, die die gewählte Antwort zeigen; „Weiter“ führt zur nächsten offenen Frage.
- **Fragen im Text:** Stellt Claude Fragen einfach in seiner Antwort statt über sein Fragen-Werkzeug, findet Parallax
  sie: Die Session zeigt „Fragen im Text“, im Transkript sind die Fragen markiert und nummeriert, und über dem
  Eingabefeld steht eine Karte mit einer Zeile je Frage; die aktuelle hat ein Antwortfeld (Schnellantworten „Ja“,
  „Nein“, „Entscheide du“; ✕ für alles, was keine Frage ist). ↑ im leeren Eingabefeld springt in die Karte, Enter geht
  zur nächsten offenen Frage (leer = überspringen) und schickt nach der letzten alle Antworten mit Zitaten als eine
  normale Nachricht; Strg+Enter schickt sofort. Du kannst die Fragen auch übergehen und einfach etwas anderes schreiben;
  schon geschriebene Antworten gehen dann mit. Nur wenn sie verloren gingen (Befehl, `/exit`), fragt Parallax nach.
  Jede andere Stelle der Antwort lässt sich markieren und ebenso beantworten (Taste C). Die Karte trägt die Kennung „Parallax“: Claude wartet nicht darauf, es ist ein
  Aufsatz von Parallax. Abschalten unter Einstellungen → Sessions. Die Vorlage
  [docs/rueckfragen-vorlage.md](docs/rueckfragen-vorlage.md) für die eigene `CLAUDE.md` lässt Claude seine Fragen am
  Ende der Antwort bündeln.
- **Pläne:** Der Tab „Plan“ zeigt alle Versionen mit Gliederung; Abschnitte lassen sich einklappen. Offene Fragen,
  Entscheidungen und Risiken stehen als Prüfpunkte oben, eine offene Frage lässt sich direkt beantworten. Ab v2 markieren
  Balken am Rand, was neu, geändert oder verschoben ist, „Änderungen hervorheben“ färbt neue Wörter; der Vergleich geht
  gegen jede ältere Version. Zu jeder Anmerkung der Vorversion steht, ob die Stelle geändert wurde.
- **Anmerken:** Text markieren und kommentieren (Taste C), streichen oder ersetzen; Etiketten wie „Tests fehlen“ fügen
  einen fertigen Kommentar ein, das „+“ am Rand kommentiert oder streicht einen ganzen Abschnitt. J/K springt zwischen
  den Anmerkungen, `?` zeigt alle Tasten. „Weiter planen“ schickt alles mit Stelle und Zitat an Claude, „Rückmeldung
  ansehen“ zeigt den Text vorher. Im neuen Plan steht unter dem Titel „Zu deinen Anmerkungen“: je Nummer, ob Claude
  sie umgesetzt hat.
- **Gegenprüfen:** Ein frischer Claude ohne den Verlauf der Session prüft den Plan gegen den Code – er darf nur lesen,
  hat ein Kostenlimit, das Modell ist wählbar (Standard: das der Session). Seine Befunde stehen mit Schwere und
  Begründung am Plan und sind dort markiert; „Übernehmen“ macht eine Anmerkung daraus, „Verwerfen“ blendet sie aus.
- **Umsetzen:** Liegen noch Anmerkungen oder Text im Nachrichtenfeld, fragt Parallax nach: weiter planen, „Umsetzen mit
  Hinweisen“ (die Anmerkungen gehen als Abschnitt „Hinweise zur Umsetzung“ mit dem Plan an Claude) oder verwerfen.
  „Umsetzen“ geht auch „Mit frischem Kontext“.
- **Plan-Vorlage:** Ein kurzer Baustein für die eigene `CLAUDE.md` ([docs/plan-vorlage.md](docs/plan-vorlage.md)) lässt
  Claude Entscheidungen, offene Fragen und Risiken in festen Abschnitten schreiben – daraus entstehen die Prüfpunkte.

### Änderungen prüfen und Git
- **Tab „Änderungen“:** alle Änderungen seit dem Start der Session (auch neue Dateien) oder nur die nicht committeten
  bzw. vorgemerkten, mit Diff je Datei. Ohne eigenen Worktree zeigt er nur die Dateien dieser Session, weil andere
  Sessions im selben Ordner mitschreiben können.
- **Zeilenkommentare:** „+“ am Rand oder Zeilen markieren und C drücken; „An Claude senden“ legt alle offenen
  Kommentare als einen Block ins Eingabefeld, wo du ergänzt und sendest. Verschiebt sich der Code, wandern die
  Kommentare mit.
- **Git-Leiste:** committen (alle Dateien, die die Liste zeigt, oder ausgewählte), Branch anlegen oder aus der Liste der Branches wechseln
  (Tippen filtert; ein Branch, der in einem anderen Worktree ausgecheckt ist, bleibt gesperrt), pushen mit der Zahl der
  offenen Commits. Fehlt Git eine Anmeldung, bietet Parallax „Im Terminal pushen“ an.

### Worktrees (optional)
- **„Neue Session“ → „In eigenem Worktree“:** neuer Branch von einer Basis oder ein vorhandener Worktree. Der Ordner
  liegt wie bei `claude --worktree` unter `<repo>\.claude\worktrees\`; Parallax trägt ihn nur lokal in
  `.git/info/exclude` ein und kopiert Dateien aus `.worktreeinclude` (z. B. `.env`) hinüber.
- In der Seitenleiste stehen Worktree-Sessions unter ihrem Repository, mit Worktree-Symbol am Branch. Hat der Worktree
  einen Portbereich, zeigen Kopfzeile und Terminal-Tab ihn an.
- **Neustart während des Setups:** Startet der Server neu, während der Setup-Befehl läuft, bleibt die erste Nachricht
  erhalten; „Setup unterbrochen“ bietet dann „Trotzdem starten“ an.
- **Aufräumen:** Beim Archivieren oder Entfernen prüft Parallax ungesicherte Dateien und nicht gepushte Commits und
  fragt: „Worktree behalten“, „Worktree löschen, Branch behalten“ oder „Worktree und Branch löschen“.
- Je Projekt lassen sich ein Setup- und ein Teardown-Befehl und ein Portbereich einstellen
  ([Einstellungen](#einstellungen)). Ohne Einstellung legt Parallax nur dann einen Worktree an, wenn du „In eigenem
  Worktree“ wählst, und startet keine Befehle.
- **Wechselt Claude selbst in einen Worktree** (`EnterWorktree`), zeigt die Kopfzeile „Claude arbeitet in …“. Dateien,
  Änderungen, Branch und neue Shells folgen dem Worktree, bis Claude ihn wieder verlässt; die Session bleibt in der
  Seitenleiste bei ihrem Projekt.

### Dateien, Terminal und Konsole
- **Dateiverweise** im Transkript öffnen die Datei im Seitenpanel: Code mit Syntax-Highlighting, Markdown gerendert,
  Bilder und PDFs; dazu „Im Editor öffnen“ (bei Textdateien), „Im Explorer zeigen“, „Pfad kopieren“. Der Tab „Dateien“
  listet alles, was die Session gelesen, geändert oder dir geschickt hat, der Tab „Aufgaben“ To-dos, Agenten und
  Hintergrund-Befehle der ganzen Unterhaltung: oben, was läuft (mit dem aktuellen Schritt jedes Agenten), darunter die beendeten, einklappbar.
  Filter nach Status (laufend, Fehler, fertig) und Art; jede Karte springt per Klick an ihre Stelle im Transkript.
  Befehle, die Claude direkt im Turn ausführt, stehen nur im Transkript.
- **Dateien, die Claude dir schickt** (auch HTML-Seiten), stehen als eigene Karte im Transkript, Bilder mit Vorschau.
  Ein Klick öffnet sie im Seitenpanel; HTML erscheint dort als Seite mit ihren Skripten – abgeschottet von Parallax und
  ohne Zugriff auf das Internet –, umschaltbar auf den Quelltext. „Mit Standardprogramm öffnen“ zeigt die ganze Seite
  im Browser. Veröffentlichte Seiten zeigen ihren Link.
- **Befunde eines Code-Reviews** stehen als Karte im Transkript: Schwere, Kurzfassung, Datei mit Zeile zum Anklicken und
  der Fehlerfall – nach Korrekturen auch, was behoben wurde.
- **Tab „Terminal“**: cmd, PowerShell oder Git Bash, unter Linux die Login-Shell, bash, zsh oder fish – bis zu vier je
  Session, im Ordner der Session. Der Terminal-Knopf in der Kopfzeile (Alt+T) blendet den Tab ein und aus und startet
  beim ersten Mal die Standard-Shell aus Einstellungen → „Konsole“. „+“ bzw. Alt+Umschalt+T öffnet ein weiteres
  Terminal; der Pfeil daneben bietet die anderen Shells an. Die Shells laufen weiter, wenn das Panel schließt.
- **„Als Fenster öffnen“** im Pfeil-Menü des Terminal-Knopfs (Alt+K) startet die Shell als eigenes Fenster.
- **„In externer Konsole öffnen“** übergibt eine Session an `claude` in einem Konsolenfenster, **„Im Terminal
  fortsetzen“** an den Terminal-Tab; Parallax holt sie zurück, sobald `claude` dort endet.

### Suche
- **Strg+Umschalt+F** durchsucht die Inhalte aller Sessions: Prompts, Antworten, Titel, Fazits und Pläne, auf Wunsch
  nur in einem Projekt, ohne Archiv oder mit Werkzeugausgaben. Enter öffnet die Session an der Fundstelle, einen
  Plan-Treffer im Tab „Plan“ bei seiner Version. Strg+K bietet „In Inhalten
  suchen“ für den eingegebenen Text an.

### Geplante Sessions
- **Zeitpläne** starten zu festen Zeiten eine neue Session in einem Ordner: einmalig an einem Datum zu einer Uhrzeit, an
  gewählten Wochentagen zu ein bis vier Uhrzeiten (mindestens eine Stunde auseinander) oder alle 1–12 Stunden in einem
  Zeitfenster desselben Tages, etwa „alle 2 Stunden von 08:00 bis 18:00, werktags“. Die Zeiten gelten in der Zeitzone
  des Rechners, der den Zeitplan ausführt.
- **Anlegen:** Zahnrad → „Zeitpläne…“ → „Neuer Zeitplan“, im Dialog „Neue Session“ über „Später oder regelmäßig starten…“ (mit
  Ordner, Profil und Worktree-Wahl des Dialogs; vorgewählt ist „Einmalig“ in einer Stunde) oder im Menü eines
  Favoriten. Je Zeitplan wählst du Name, Ordner, Profil, Prompt, Modell und Modus; auf Wunsch startet jeder Lauf in einem
  neuen Worktree auf dem Branch `scheduled/<name>-<datum>-<uhrzeit>`. Für einmalige Termine gibt es die Kurzwahl „In
  1 h“, „Morgen 9:00“ und, wenn das Limit des Profils erreicht ist, „Nach dem Limit-Reset (≈ 17:42)“. Das Formular zeigt
  die nächsten Termine. „Speichern und jetzt testen“ startet sofort einen Lauf.
- **Modus:** vorgewählt ist „Auto“. Fragt ein Lauf trotzdem nach (Freigabe, Frage, Plan, Fragen im Text), wartet er
  wie jede Session und meldet sich. Was du dabei mit „Regel merken“ für das Projekt oder dich erlaubst, gilt auch für
  spätere Läufe.
- **Lauf höchstens** (15 min bis 8 h, Standard aus) begrenzt einen Lauf, der ohne dich arbeitet, etwa einen
  `/loop`, der nie endet: Ist die Zeit um, beendet Parallax seine Arbeit wie der Notaus für diese eine Session; sie
  bleibt stehen, zeigt „Von Parallax gestoppt“ und lässt sich fortsetzen. Hast du in den Lauf eingegriffen (Antwort,
  eigener Prompt, Freigabe), stoppt Parallax ihn nie.
- **Läufe** sind normale Sessions mit dem Namen des Zeitplans als Titel und dem Abzeichen „Geplant · 09:00“ (an einem
  anderen Tag „Geplant · Mo 09:00“). Sie zählen bei „Wartet“, „Ungelesen“ und im Durchgehen mit; archiviert wird von
  Hand. Oben in der Seitenleiste zeigt die Zeile „Geplant (3) · nächster 09:00“ den nächsten Termin und Probleme seit
  dem letzten Ansehen („1 verpasst“); ein Klick öffnet die Zeitpläne.
- **Dialog „Zeitpläne“:** je Zeitplan Rhythmus, nächster Termin, letzter Lauf mit Link zur Session und ihrem Status, dazu
  „Jetzt ausführen“, Pausieren, Bearbeiten, Löschen (die Sessions bleiben) und der Verlauf der letzten 50 Termine.
  „Alle pausieren“ hält alle an. Ein einmaliger Zeitplan heißt nach seinem Termin „Erledigt“ (bzw. „Verpasst“),
  zählt nicht mehr mit und lässt sich mit „Erneut planen“ für einen neuen Termin verwenden. Laufen die Läufe eines
  Zeitplans in eigenen Worktrees, zeigt seine Zeile „3 Worktrees von Läufen“; „Aufräumen…“ prüft jeden (gemergt, geänderte
  Dateien, nicht gepushte Commits), wählt die gemergten, sauberen und beendeten vor, entfernt Worktree und Branch nach
  den üblichen Regeln und archiviert die Session.
- **Nur solange Parallax läuft und der Rechner wach ist.** Parallax weckt den Rechner nicht und holt nichts nach: Ein
  Termin, der mehr als 5 Minuten zurückliegt (Rechner aus, im Ruhezustand oder Parallax nicht gestartet), gilt als
  verpasst und wird gemeldet.
- **Nichts stapelt sich, nichts kostet extra:** Arbeitet der vorige Lauf noch oder wartet er auf dich, lässt Parallax
  den Termin aus und meldet das einmal. Ist ein Limit des Abos bekannt erreicht – auch wenn die Extra-Nutzung weiter
  arbeiten ließe –, verschiebt es den Start bis kurz nach dem Reset, wenn das vor dem nächsten Termin liegt, sonst lässt
  es ihn aus; einmalige Termine werden immer verschoben. Auf Wunsch startet ein Zeitplan nur, wenn das 5-Stunden-Fenster
  unter einer Schwelle liegt (50–95 %). Gerät ein Lauf ins Limit, setzt Parallax ihn nach dem Reset von selbst fort
  (höchstens dreimal, nicht bei mehr als 24 Stunden bis zum Reset); ein eigener Prompt beendet das.
- **Nachricht später senden:** Der Pfeil neben „Senden“ bietet „Später senden…“ mit Datum und Uhrzeit, „In 1 h“,
  „Morgen 9:00“ und, bei erreichtem Limit, „Nach dem Limit-Reset“ (auch im Limit-Banner). Text, Anhänge und eingefügte
  Texte warten über dem Eingabefeld („Geplante Nachricht · Mo 09:00“, höchstens fünf je Session) mit „Jetzt senden“,
  „Bearbeiten“ und „Verwerfen“; die Seitenleiste zeigt „Nachricht · 09:00“. Zum Termin sendet Parallax sie wie
  „Senden“ und weckt eine schlafende Session. War Parallax aus, geht sie bis zu einer Stunde später noch raus; danach,
  nach dem Notaus oder wenn das Senden scheitert, wartet sie angehalten auf dich und Parallax meldet das.
- **Meldungen** zu verpassten, ausgelassenen, gescheiterten oder gestoppten Läufen folgen der Benachrichtigung „Fehler“
  (Ton, Ein/Aus, „Nicht stören“); ein Klick auf die Windows- bzw. Desktop-Benachrichtigung öffnet die Zeitpläne.
  „Laufende Claude-Arbeit auf diesem Rechner beenden“ pausiert alle Zeitpläne; fortgesetzt werden sie nur von Hand. Das
  Profil-Fenster zeigt, welche Zeitpläne ein Profil nutzen.
- **Mehrere Rechner:** Ein Plan läuft auf dem Rechner seines Ordners, auch wenn der steuernde Rechner aus ist. Ansehen
  und „Jetzt ausführen“ gehen mit der Stufe „Steuern“, Anlegen, Ändern und Pausieren brauchen „Verwalten“ – ebenso eine
  Nachricht für später planen.

### Benachrichtigungen
- Je Ereignis („Braucht Freigabe“, „Frage“, „Plan prüfen“, „Fertig“, „Fehler“, „Limit erreicht“, „Nachricht von
  Claude“) eine Windows- bzw. Desktop-Benachrichtigung und ein Ton; dazu „Nicht stören“ und stumme Projekte.
  „Nachricht von Claude“ kommt, wenn Claude dich von sich aus benachrichtigt oder dir unaufgefordert eine Datei
  schickt – mit dem Text in der Benachrichtigung. Ist Parallax offen, erscheint sie unter Windows als Popup unten
  rechts; ein Klick holt das Fenster mit der Session nach vorn. Ohne offenes Fenster kommt eine
  Windows-Benachrichtigung; ihr Klick öffnet die Session, wenn „Klick auf eine Windows-Benachrichtigung öffnet die
  Session“ eingeschaltet ist.
- Kommen mehrere auf einmal, spielt nur ein Ton, der des wichtigsten Ereignisses. Chrome zeigt höchstens drei Popups;
  eine Freigabe, Frage oder ein Plan verdrängt dann ein älteres „Fertig“, statt dahinter zu warten.
- „Fragen im Text“ meldet sich wie eine Frage, aber mit eigenem Text: „<Session> – Parallax: 3 Fragen in Claudes
  Antwort“, darunter die erste Frage – und nur, wenn neue Fragen dazugekommen sind.

### Mehrere Rechner, Updates
- **Mehrere Rechner:** Sessions anderer Rechner im selben Netz sehen und steuern, als liefen sie lokal (ab Werk aus,
  [Mehrere Rechner](#mehrere-rechner)).
- **Updates in der App:** Parallax findet neue Versionen, prüft Signatur und Dateien, wechselt mit einem Neustart und
  kann zur vorigen Version zurück ([Aktualisieren](#aktualisieren)).

### Tastenkürzel
`?` zeigt alle Tastenkürzel. Die wichtigsten:

| Taste | Wirkung |
|---|---|
| Alt+N | Nächste Session, die auf dich wartet (beim Durchgehen: weiter) |
| Alt+Umschalt+N | Alles Wartende durchgehen |
| Alt+1 … Alt+9 | Session 1–9 der Seitenleiste |
| Alt+Umschalt+1 … Alt+Umschalt+9 | Neue Session im 1.–9. Favoriten |
| Alt+C | Neue Session |
| Alt+I | Zum Eingabefeld der Session |
| Strg+K | Session suchen und öffnen, in einem Favoriten starten |
| Strg+Umschalt+F | In den Inhalten aller Sessions suchen |
| Strg+Enter | In der Entscheidungsleiste antworten |
| 1 … 9 | In einer Frage von Claude die Option wählen (antwortet nicht) |
| Umschalt+Tab | Nächster Berechtigungsmodus (im Nachrichtenfeld) |
| Strg+B | Laufende Befehle und Subagenten in den Hintergrund |
| Alt+T / Alt+K | Terminal im Seitenpanel / Shell im Ordner als Fenster |
| Alt+Umschalt+T | Neues Terminal mit der Standard-Shell |
| Alt+B | Seitenleiste ein- oder ausklappen |
| Alt+Umschalt+P | Präsentationsmodus ein oder aus |
| F2 | Session umbenennen |
| Strg+Plus / Strg+Minus / Strg+0 | Zoom |

## Voraussetzungen
- **Windows** oder **Ubuntu 24.04 / 26.04 LTS (x64)**, mit Desktop oder als Server ohne Desktop ([Ubuntu](#ubuntu)).
- **Node.js 26.9 oder neuer.**
- **Claude Code** (`claude`), installiert und angemeldet. Parallax bringt kein eigenes Claude mit und sieht deine
  Zugangsdaten nie.
- **Google Chrome** für das App-Fenster (unter Ubuntu auch Chromium). Parallax nutzt nur Chrome.

## Installieren
Fertige Pakete stehen auf der [Release-Seite](https://github.com/DerXHelp/parallax/releases); ein Klon, pnpm oder ein
Build sind nicht nötig.

### Windows
1. `parallax-<version>-win.zip` laden, entpacken und `install.cmd` doppelklicken. Sperren SmartScreen oder AppLocker die
   `.cmd`, ist `node dist\install.js` im entpackten Ordner gleichwertig.
2. Der Installer prüft die Signatur von `release.json` und jede Datei, kopiert das Paket nach
   `%LOCALAPPDATA%\Programs\Parallax\versions\<version>` (anderer Ordner: `--dir <ordner>`) und legt den
   Startmenü-Eintrag „Parallax“ an.
3. Das Claude Agent SDK lädt er aus der npm-Registry, weil es nicht weitergegeben werden darf, und prüft es gegen den
   Hash aus `release.json`. Eine Firmen-Registry aus `~/.npmrc` gilt auch hier; ohne erreichbare Registry helfen
   `--registry <url>` oder `--sdk-tarball <datei>` ([Firmen-Registry](#firmen-registry-npm-mirror)).
4. **Starten** über das Startmenü oder `%LOCALAPPDATA%\Programs\Parallax\parallax.cmd`. Die Daten liegen getrennt vom
   Programm in `%LOCALAPPDATA%\Parallax`.

`install.cmd --help` zeigt alle Optionen. **Deinstallieren:** Parallax über Zahnrad → „Server beenden…“ schließen,
dann `%LOCALAPPDATA%\Programs\Parallax\parallax.cmd --uninstall`. Das entfernt Programm, Startmenü-Eintrag, Autostart
und den `parallax:`-Eintrag; die Daten bleiben, die Meldung nennt ihren Ordner.

### Ubuntu
Unterstützt sind Ubuntu 24.04 LTS und 26.04 LTS (x64), mit Desktop oder als Server ohne Desktop, den ein anderer
Rechner über [Mehrere Rechner](#mehrere-rechner) steuert. Andere Distributionen sollten gehen, ohne Zusage; WSL ist
kein eigenes Ziel.

- **Voraussetzungen:**
  - **Node.js 26.9 oder neuer als offizieller Build** von nodejs.org oder über fnm/nvm; das Node aus den
    Ubuntu-Paketquellen ist zu alt. Ein minimales Ubuntu braucht dazu `libatomic1` (`sudo apt install libatomic1`).
  - **Claude Code** über den nativen Installer, angemeldet. Parallax nimmt `~/.local/bin/claude` oder ein `claude` auf
    dem `PATH`; die npm-Variante (`cli.js`) wird abgelehnt.
  - Mit Desktop zusätzlich **Google Chrome oder Chromium** (auch als Snap, mit eigenem Profil).
- **Installieren:** `parallax-<version>-linux-x64.tar.gz` laden, entpacken (`tar -xzf …`) und im Ordner
  `sh install.sh` ausführen – ohne `sudo`. Das Programm liegt danach in `~/.local/lib/parallax/versions/<version>`, der
  Befehl `parallax` in `~/.local/bin`, die Daten in `~/.local/share/parallax` (bzw. `$XDG_DATA_HOME/parallax`).
  Signatur, Dateiprüfung und Agent SDK wie unter Windows; `sh install.sh --help` zeigt alle Optionen. Liegt
  `~/.local/bin` nicht im `PATH`, sagt der Installer das.
- **Mit Desktop** öffnet `parallax` das App-Fenster wie unter Windows. Programmmenü, Autostart und „Klick öffnet die
  Session“ (`parallax:`-Links) richten die Einstellungen ein, Benachrichtigungen kommen vom Desktop. Konsolen- und
  Shell-Fenster öffnen im Terminal-Emulator aus Einstellungen → „Konsole“ (sonst `xdg-terminal-exec`,
  `x-terminal-emulator` oder ein bekannter wie GNOME Terminal, Ptyxis, Konsole, kitty). Editor und „Im Dateimanager
  zeigen“ gehen über `xdg-open`.
- **Deinstallieren:** `parallax --uninstall` entfernt Programm, Befehl, `.desktop`-Einträge, `parallax:`-Eintrag und
  den Benutzerdienst dieser Installation; die Daten bleiben.

#### Server-Modus ohne Desktop
- `parallax --server` startet den Server im Vordergrund, ohne Fenster und ohne Desktop-Aktionen. Als Dienst beim
  Systemstart: `parallax service install` (systemd-Benutzerdienst; `parallax service status`,
  `parallax service uninstall`). Der Befehl wartet bis zu 60 Sekunden, bis der Server antwortet, und meldet Version
  und Port – oder wo der Grund steht, wenn er nicht startet. Damit der Dienst ohne Anmeldung läuft, einmal
  `sudo loginctl enable-linger <benutzer>`.
- **Für Skripte:** `parallax --version` nennt die installierte Version, `parallax status` sagt, ob für den Datenordner
  ein Server läuft (Exit-Code 0 = ja, 3 = nein). `--wait=<sekunden>` lässt `status`, `setup` und `remote` auf einen
  Server warten, der gerade startet.
- Läuft für den Datenordner schon ein Server, übernimmt `parallax --server` ihn, statt einen zweiten zu starten. Ein
  Update in der App wechselt die Version, ohne dass der Dienst endet.
- **Vom anderen Rechner steuern:** auf dem Server `parallax remote enable`, dann `parallax remote pair --level manage`.
  Der Kopplungscode erscheint nur in diesem Terminal. Auf dem steuernden Rechner unter „Andere steuern“ → „Rechner
  hinzufügen…“ Adresse, Port (Standard 4713) und Code eintragen. Port und Adresse der Freigabe setzt
  `parallax remote enable --port <n> --bind <ipv4>` (Standard 4713 auf allen Adressen). Die Stufe **„Verwalten“** erlaubt zusätzlich
  Einstellungen und Server dieses Rechners, **„Steuern“** nur die Sessions; hinauf geht die Stufe nur vor Ort
  (`parallax remote level manage`). Weitere Befehle: `parallax remote status`, `disable`, `cancel`,
  `unpair [--stop-work]` und für eine neue Kopplung anstelle der bestehenden `pair --replace`. Eine Firewall (`ufw`)
  muss den Port im lokalen Netz zulassen; Parallax ändert sie nicht.
- **Schlüssel für „Mehrere Rechner“:** mit Desktop im Schlüsselbund (Secret Service), ohne Desktop ab Ubuntu 26.04 über
  `systemd-creds --user`. Unter 24.04 ohne Desktop gibt es keinen geschützten Speicher; dort legt Parallax die
  Schlüssel nur mit `parallax --server --key-store=file` in einer Datei ab, die nur der eigene Benutzer lesen kann – wer
  den Datenordner kopiert, hat dann auch die Schlüssel.
- **Ohne Kopplung, per SSH-Tunnel:** `ssh -L 4711:127.0.0.1:4711 <server>` und auf dem Server
  `parallax --server --print-url`; die ausgegebene Adresse innerhalb von 60 Sekunden lokal in Chrome öffnen. Der lokale
  Port muss dem des Servers gleichen, weil Parallax den `Host`-Header prüft.

##### Einrichtung per Datei
`parallax setup <datei.json>` richtet einen neuen Server in einem Schritt ein: Profile, Projekte, Favoriten,
Ordner-Symbole, die Einstellungen, die ohne Desktop zählen, und die Freigabe für „Mehrere Rechner“. Gedacht für
Konfigurationswerkzeuge wie Ansible, die bei jedem Lauf denselben Befehl aufrufen.

```sh
sh install.sh
parallax service install
parallax setup ~/parallax-einrichtung.json --wait=60
```

Danach bleiben nur die Schritte, die eine Person braucht: einmal `claude` anmelden und
`parallax remote pair --level manage`.

```json
{
  "schemaVersion": 1,
  "profiles": [
    {
      "name": "Arbeit",
      "color": "blue",
      "default": true,
      "defaults": { "model": "sonnet", "permissionMode": "acceptEdits", "effort": "high" }
    }
  ],
  "projects": {
    "/srv/projekte/shop": {
      "setup": "pnpm install --frozen-lockfile",
      "teardown": "docker compose down",
      "ports": true,
      "worktreeDefault": true
    }
  },
  "favorites": [
    { "path": "/srv/projekte/shop", "name": "Shop", "symbol": "store", "color": "green", "profile": "Arbeit" },
    { "path": "/srv/projekte/api", "image": "symbole/api.png" }
  ],
  "folderIcons": [{ "path": "/srv/projekte/alt", "text": "A", "color": "amber" }],
  "settings": {
    "idleSleep": { "minutes": 60 },
    "remoteControl": { "newSessions": "off" },
    "updates": { "check": true },
    "console": { "defaultShell": "bash" }
  },
  "share": { "port": 4713 }
}
```

- **Abschnitte:** Nur `schemaVersion` (immer 1) ist Pflicht, jeder andere Abschnitt und jedes Feld darin optional.
  Ein unbekannter oder falsch geschriebener Schlüssel ist ein Fehler mit Fundstelle, er wird nicht still übergangen.
  - `profiles` – wie im Profil-Editor: `name`, `color` (`slate`, `blue`, `green`, `amber`, `red`, `violet`, `pink`,
    `teal`), `default` (höchstens ein Profil), `executable` (absoluter Pfad zu `claude`), `configDir`
    (`CLAUDE_CONFIG_DIR`), `env` (Klartext, `${env:NAME}` erlaubt), `contextWindow`, `args`, `passRawArgs` und
    `defaults` mit `model`, `permissionMode`, `effort` für „Neue Session“. Ein vorhandenes Profil gleichen Namens
    ersetzt die Datei ganz: Was sie nicht nennt, bekommt seinen Standardwert.
  - `projects` – je Git-Repository wie unter Einstellungen → „Projekte“: `setup`, `teardown`, `shell`, `ports`,
    `worktreeDefault`. Schlüssel ist die Wurzel des Repositorys; Parallax gleicht sie nach den Pfadregeln des
    Servers ab, unter Windows ohne Rücksicht auf Groß- und Kleinschreibung und auf `/` oder `\`.
  - `favorites` (höchstens 30, in der Reihenfolge der Leiste) und `folderIcons` (höchstens 100): `path` genau wie das
    Arbeitsverzeichnis einer Session, `name`, `symbol` (die Namen aus dem Auswahlfeld, z. B. `folder`, `code`,
    `terminal`, `server`, `database`, `store`; ein unbekannter Name zeigt das Ordnersymbol), `text` (ein, zwei
    Zeichen statt des Symbols), `color` und `image`.
    Favoriten zusätzlich `profile`: der Name eines Profils aus der Datei oder auf dem Server; ohne gilt das
    Standardprofil.
  - `image` – ein Bild in jedem Format, das auch die App nimmt (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG), bis 25 MB,
    relativ zur Einrichtungsdatei oder absolut. Parallax speichert es wie ein Bild aus der App mit höchstens
    256 × 256 Pixeln. Größere Bilder verkleinert es mit einem Lanczos-Filter im linearen Farbraum, so bleiben feine
    Linien und weiche Ränder erhalten; kleine Icons vergrößert es ohne Weichzeichnen, ein SVG zeichnet es gleich in
    der Zielgröße. Wie im Browser zählt bei Animationen das erste Bild und bei Fotos die EXIF-Drehung. Nur
    JPEGs im CMYK-Farbraum (aus der Druckvorstufe) vorher in RGB speichern.
  - `settings` – `idleSleep` (`enabled`, `minutes`), `promptSuggestions`, `remoteControl.newSessions`
    (`follow_claude`, `on`, `off`), `updates` (`check`, `registry`) und `console.defaultShell` (`login`, `bash`,
    `zsh`, `fish`, `pwsh`). Die Standard-Shell kann nur dieser Rechner selbst setzen, ein steuernder Rechner nicht.
    Sprache, Design, Benachrichtigungen und Editor gehören zum Fenster und bleiben beim steuernden Rechner; den Port
    des Servers setzt `parallax service install --port=<n>`.
  - `share` – Freigabe für „Mehrere Rechner“ wie `parallax remote enable`: `enabled` (Standard an), `port`,
    `bindAddress`. Unter 24.04 ohne Desktop braucht sie wie dort `--key-store=file`.
- **Erst prüfen, dann ändern:** Parallax prüft die ganze Datei – Pfade nach den Regeln des Servers, Profile wie der
  Profil-Editor, Bilder und Verweise auf Profile. Findet es einen Fehler, ändert es nichts und nennt jede Fundstelle
  (`favorites[1].profile: …`). Warnungen halten nicht auf, etwa ein Ordner, den es noch nicht gibt, oder ein Projekt
  ohne `.git`. `--check` zeigt nur, was sich ändern würde.
- **Beim Anwenden** richtet Parallax zuerst die Freigabe ein. Scheitert sie (Port belegt, kein Schlüsselspeicher), ist
  nichts geändert. Scheitert ein späterer Schritt, kann ein Teil schon übernommen sein. Die Einrichtung gilt dann
  nicht als erledigt, und der nächste Lauf wendet die Datei erneut an.
- **Einmal je Datenordner:** Ein erfolgreicher Lauf trägt sich in `setup.json` im Datenordner ein. Spätere Läufe ändern
  nichts – auch nicht, was inzwischen in der App geändert wurde – und sagen nur, ob die Datei noch dieselbe ist.
- **Ergänzen statt ersetzen:** Die Einträge der Datei kommen zu den vorhandenen dazu. Bei gleichem Pfad oder gleichem
  Profilnamen (Groß- und Kleinschreibung egal) gewinnt die Datei.
- **`--force` für den Notfall:** wendet die Datei erneut an. Dann ersetzen die Listen, die die Datei nennt (`projects`,
  `favorites`, `folderIcons`), die vorhandenen ganz; Profile löscht Parallax nie. `"share": {"enabled": false}`
  schaltet nur eine eingeschaltete Freigabe ab, nie die Rolle „Andere steuern“.
- **Exit-Code** 0, wenn die Datei angewandt, geprüft oder schon eingerichtet war, sonst 1. Der Server muss laufen;
  `--wait=<sekunden>` wartet auf einen Dienst, der gerade startet.

## Starten und beenden
- **Fenster schließen beendet Parallax nicht:** Der Server läuft unsichtbar weiter, die Sessions auch. Ein weiterer
  Start öffnet nur ein neues Fenster.
- **Beenden** über Zahnrad → „Server beenden…“. Die Rückfrage nennt arbeitende und wartende Sessions; jede bekommt bis
  zu 5 Sekunden für ein sauberes Ende. Eine Nachricht, die noch in der Warteschlange stand, erscheint danach als „nicht
  zugestellt“.
- **Optionen** von `parallax.cmd` bzw. `parallax`: `--port=<n>` (Standard 4711, auch Einstellungen → „Server“),
  `--print-url` (Adresse mit Einmal-Code statt Fenster), `--toasts=off`, `--help` für alle.
- **Autostart:** Einstellungen → „Server“ → „Parallax beim Anmelden an Windows starten“, auf Wunsch auch mit Fenster.

## Aktualisieren
- **In der App:** Parallax sucht kurz nach dem Start und dann alle 12 Stunden nach einer neuen Version (abschaltbar
  unter Einstellungen → „Updates“; Vorabversionen nie). Der Hinweis erscheint oben in der Seitenleiste. „Jetzt
  aktualisieren“ lädt das Paket im Hintergrund, prüft Signatur und Dateien und holt das Agent SDK; die Sessions laufen
  dabei weiter. „Neu starten“ beendet die Sessions wie „Server beenden…“, wechselt die Version, und das Fenster
  verbindet sich von selbst wieder – mit „Was ist neu“.
- **Startet die neue Version nicht,** kehrt Parallax mit den gesicherten Daten zur alten zurück und nennt das Protokoll
  (`%LOCALAPPDATA%\Parallax\logs\update-<zeit>.log`).
- **Node.js:** Braucht eine neue Version ein neueres Node.js, lehnt Parallax das Update ab und nennt die nötige und die
  installierte Version. Node.js aktualisieren, dann erneut „Jetzt aktualisieren“.
- **Agent SDK** über die npm-Konfiguration (`~/.npmrc`, `NPM_CONFIG_REGISTRY`) oder die Registry unter Einstellungen →
  „Updates“ → „npm-Registry für das Agent SDK“ (z. B. ein Firmen-Mirror; Anmeldedaten bleiben in `~/.npmrc`).
- **Aus Datei:** Einstellungen → „Updates“ → „Aus Datei installieren…“ nimmt ein geladenes Paket an, etwa ohne Zugang
  zu GitHub. Geprüft wird es mit dem Code und den Schlüsseln der laufenden Version.
- **Ohne die App:** das neue Paket laden und `install.cmd` bzw. `install.sh` starten. Die installierte Version prüft es
  mit ihrem eigenen Code und Schlüssel und installiert es neben der alten; ein laufendes Parallax wechselt nach „Server
  beenden…“ und einem neuen Start.
- **Sicherung:** Beim ersten Start einer neuen Version sichert Parallax Einstellungen, Sessions und Entscheidungen nach
  `%LOCALAPPDATA%\Parallax\backups\<alt>-zu-<neu>-<zeit>\`; die drei jüngsten Sicherungen bleiben.
- **Zurück:** Die vorige Version bleibt installiert: Einstellungen → „Updates“ → „Zurück zu <version>“. Speichert die
  ältere Version Daten anders, spielt Parallax nach Rückfrage die Sicherung vom Wechsel ein. Ohne die App:
  `parallax.cmd --use <version>`; speichert sie Daten anders, verlangt das zusätzlich `--allow-downgrade`.
- **Beschädigte Installation:** Den Installer einfach noch einmal ausführen, er repariert sie.

## Einstellungen
Zahnrad → „Einstellungen…“ öffnet die Einstellungen in diesen Bereichen:

- **Allgemein:** Sprache (Deutsch, Englisch), Design (hell, dunkel, System), Zoom, Transkript kompakt oder mit allen
  Schritten, Präsentationsmodus mit der Liste der markierten Projekte.
- **Benachrichtigungen:** Benachrichtigung und Ton je Ereignis, Lautstärke, „Nicht stören“, Mindestdauer für „Fertig“,
  Klick öffnet die Session.
- **Sessions:** „Untätige Sessions schlafen legen“, Prompt-Vorschläge, „Fragen im Text erkennen“, Remote Control für
  neue Sessions.
- **Dateien** (Editor für „Im Editor öffnen“), **Konsole** (Standard-Shell, Git Bash), **Profile**, **Server** (Port,
  Autostart), **Mehrere Rechner**, **Updates**.
- **Projekte** – alles optional, je Git-Repository und Rechner:
  - **Setup-Befehl** läuft in einem neuen Worktree direkt nach dem Anlegen (z. B. `pnpm install --frozen-lockfile`),
    sichtbar in einem Terminal-Tab der Session; die erste Nachricht wartet darauf. Schlägt er fehl, bietet Parallax
    „Ausgabe ansehen“ und „Trotzdem starten“ an.
  - **Teardown-Befehl** läuft, bevor Parallax den Worktree löscht (z. B. `docker compose down`).
  - **Portbereich:** Jeder neue Worktree bekommt 10 freie Ports ab 41000; der erste steht in `PARALLAX_WORKTREE_PORT`
    (in Claude Code, Setup, Teardown und den Terminals der Session). Das Projekt muss die Variable selbst nutzen, etwa
    als Port seines Dev-Servers.
  - **„Neue Sessions im eigenen Worktree starten“** schaltet „In eigenem Worktree“ für dieses Projekt vor.

  Die Befehle kommen nur aus diesen Einstellungen, nie aus dem Repository.

## Mehrere Rechner
Ein Parallax kann die Sessions anderer Rechner im selben Netz anzeigen und steuern, als liefen sie lokal: Transkript,
Entscheidungen, Pläne, Änderungen, Dateien, Terminal, Anhänge und Entwürfe. Die Sessions laufen weiter auf ihrem
Rechner, mit dessen Claude Code, Profilen und Ordnern. **Ab Werk ist das aus.**

- **Rollen** (Einstellungen → „Mehrere Rechner“): **Aus**, **Freigeben** oder **Andere steuern**. Ein freigebender
  Rechner ist mit genau einem steuernden gekoppelt; ein steuernder bindet bis zu 16 freigebende ein. Windows und Ubuntu
  lassen sich in beide Richtungen koppeln.
- **Freigeben:** Parallax prüft Port (Standard 4713), Schlüssel, Schlüsselspeicher, Verschlüsselung und Netzadressen und
  zeigt das Ergebnis. Die **Firewall** richtest du selbst ein: unter Windows eingehende Verbindungen für Node.js auf dem
  Port nur in privaten Netzwerken erlauben, unter Ubuntu den Port mit `ufw` nur für das lokale Netz.
- **Koppeln:** Auf dem freigebenden Rechner „Rechner koppeln“ wählen; er zeigt Name, Adressen, Port und einen
  einmaligen Kopplungscode (10 Minuten gültig, nach drei falschen Eingaben verfallen). Auf dem steuernden Rechner
  „Andere steuern“ → „Rechner hinzufügen…“ und Adresse, Port, Code und Anzeigenamen eintragen.
- **Arbeiten:** Die Sessions des anderen Rechners tragen ein farbiges Rechner-Badge; „Gruppieren nach“ ordnet nach
  Rechner und/oder Verzeichnis. „Neue Session“ fragt zuerst nach dem Rechner. Benachrichtigungen erscheinen dort, wo
  zuletzt gearbeitet wurde, ein Klick öffnet die Session; hat ein Fenster sie schon gemeldet, bleibt die Meldung des
  steuernden Rechners still. Editor und Explorer öffnen nur Dateien eigener Sessions.
- **Verwalten:** Mit der Stufe „Verwalten“ wählt die Einstellungsseite oben den Rechner. Dann bearbeitest du dort seine
  Sessions-, Projekt- und Server-Einstellungen, seine Profile und seine Updates. Editor, Konsole und „Aus Datei
  installieren“ gibt es nur auf dem Rechner selbst. Hast du ein Profil noch nicht gespeichert, fragt die Seite vor dem
  Wechsel.
- **Gültigkeit:** Eine Kopplung endet 90 Tage nach dem Koppeln, außerdem nach 30 Tagen ohne Verbindung. Beide Rechner
  zeigen, bis wann sie gilt, und erinnern in den letzten sieben Tagen. Danach – und nach jedem Aufheben – braucht es einen
  neuen Code. Ein Neustart, ein Update oder eine neue IP-Adresse brauchen keinen. Jede Kopplung bekommt auf beiden Seiten
  neue Schlüssel; „Rechner koppeln“ hebt deshalb eine bestehende Kopplung auf und fragt vorher nach.
- **Trennen:** „Kopplung aufheben“ auf dem freigebenden Rechner trennt sofort und beendet auf Wunsch auch alle laufenden
  Claude-Aufgaben dieses Rechners (die Sessions lassen sich danach fortsetzen). „Aus“ schließt den Port. „Entfernen“ auf
  dem steuernden Rechner hebt die Kopplung auch drüben auf; ist der andere Rechner nicht erreichbar, holt Parallax das
  nach, längstens bis die Kopplung dort abläuft, und zeigt den Rechner bis dahin unter „Noch nicht aufgehoben“. Lehnt der
  andere Rechner den Schlüssel einen ganzen Tag lang ab, gilt sie als aufgehoben; sicher ist das erst mit einem Blick dort.
- **Kopie der Schlüssel:** Parallax erkennt, wenn zwei Prozesse dieselbe Kopplung benutzen, etwa weil der Datenordner
  kopiert wurde. Der freigebende Rechner löscht die Kopplung dann sofort und beendet seine laufenden Claude-Aufgaben;
  ebenso, wenn sich jemand mit dem richtigen Schlüssel, aber dem falschen Geheimnis meldet. War der steuernde Rechner
  währenddessen aus, bemerkt er die fremde Verbindung beim nächsten Verbinden und meldet sie. Beide zeigen den Grund, bis
  ihn jemand bestätigt. Versuche ohne den richtigen Schlüssel löschen nie etwas, sie werden gebremst und protokolliert.
  Eine zurückgespielte Sicherung des steuernden Rechners gilt ebenfalls als Kopie und braucht einen neuen Code.
- **Verbindungsprotokoll:** Der freigebende Rechner führt jeden Verbindungsversuch mit IP-Adresse, auch abgelehnte;
  neue abgelehnte Versuche meldet ein Hinweis in der Kopfzeile. Kopplungen, Aufheben, Ablauf, Missbrauch und neue
  Adressen des steuernden Rechners bleiben 180 Tage getrennt davon erhalten (Filter „Sicherheit“). Eine neue Adresse
  melden beide Rechner, gesperrt wird deshalb nichts.
- **Versionen:** Nur Rechner mit derselben Parallax-Version arbeiten zusammen; aktualisiert wird jeder Rechner einzeln,
  in seinem eigenen Parallax. Ubuntu ohne Desktop: [Server-Modus](#server-modus-ohne-desktop).

**Sicherheit in Kürze:** nur TLS 1.3 mit hybridem, post-quanten-sicherem Schlüsseltausch (ML-KEM) und ML-DSA-Schlüsseln;
beide Seiten prüfen den bei der Kopplung gepinnten Schlüssel der anderen, es gehen weder Passwörter noch Tokens über
die Leitung. Der Kopplungscode (128 Bit) ist an die konkrete Verbindung gebunden. Private Schlüssel liegen vom
Schlüsselspeicher des Rechners verschlüsselt im Datenordner (Windows DPAPI, Ubuntu Secret Service oder
`systemd-creds`). Der Fernzugang liefert keine Weboberfläche und nimmt keine Anfragen aus Browsern an; das Fenster auf
dem steuernden Rechner spricht weiter nur mit `127.0.0.1`.

## Datenschutz und Sicherheit
- **Lokal:** Der Server hört nur auf `127.0.0.1`; ins Fenster kommt man nur mit einem Einmal-Code des Launchers. Die
  Oberfläche lädt nichts aus dem Internet. Der Server selbst lädt nur Updates von GitHub (signiert) und das Agent SDK
  aus der npm-Registry (per Hash geprüft); die Sessions sprechen wie gewohnt über Claude Code mit Anthropic.
- **Keine Zugangsdaten:** Die Anmeldung erledigt Claude Code selbst; Parallax sieht, speichert und vermittelt keine
  Zugangsdaten.
- **Eigenes Chrome-Profil:** Das Fenster nutzt ein eigenes Profil (`<Datenordner>\chrome`), das sich nie bei einem
  Google-Konto anmeldet und nie synchronisiert. Es braucht keine Richtlinien, keine Registry-Einträge und keine
  Admin-Rechte.
- **Was Parallax außerhalb des Datenordners einträgt** (Windows, nur der eigene Benutzer): Startmenü-Eintrag, auf Wunsch
  Autostart und den Linktyp `parallax:`, dazu für Windows-Benachrichtigungen den Anzeigenamen „Parallax“ unter
  `HKCU\Software\Classes\AppUserModelId\Parallax.App`. Entfernen: erst die Benachrichtigungen abschalten
  (`--toasts=off`), dann
  ```powershell
  reg delete HKCU\Software\Classes\AppUserModelId\Parallax.App /f
  reg delete HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\Parallax.App /f
  ```

## Fehlerbehebung
- **Port belegt:** `--port=<n>` wählen oder den Port in Einstellungen → „Server“ ändern.
- **„written by a newer Parallax“** (Exit-Code 3): Die Daten stammen von einer neueren Version – Parallax aktualisieren;
  die Daten bleiben unverändert.
- **„Google Chrome was not found“:** Chrome installieren, oder `--print-url` nutzen und die Adresse (60 Sekunden gültig)
  in einem Chromium-Browser öffnen.
- **Server startet nicht:** Die Meldung nennt den Pfad der Logdatei (`%LOCALAPPDATA%\Parallax\logs`).
- **Claude Code startet nicht:** Das Transkript nennt Grund und Abhilfe, etwa noch nicht beantwortete
  Nutzungsbedingungen („claude.ai öffnen“ bzw. `claude` einmal in einem Terminal starten), eine Unterhaltung, die sich
  nicht mehr fortsetzen lässt, eine ungültige Einstellungsdatei oder Proxy-Angabe oder eine Richtlinie der
  Organisation. Den Wortlaut von Claude Code zeigt die Zeile unter dem Turn.
- **Keine Benachrichtigungen:** Bei offenem Fenster zeigt Chrome sie selbst; dann „Nicht stören“ in Parallax prüfen.
  Ohne Fenster in Windows unter Einstellungen → System → Benachrichtigungen „Nicht stören“ und den Absender
  „Parallax“ prüfen. Unter AppLocker oder
  Constrained Language Mode kann der Helfer für Windows-Benachrichtigungen gesperrt sein; Parallax bleibt dann bei
  Hinweisen im Fenster.
- **Firmenrechner mit Chrome-Richtlinien:** Richtlinien (Gruppenrichtlinie, Intune, Chrome Browser Cloud Management)
  gehen vor, z. B. erzwungene Anmeldung (`BrowserSignin`), ein fremdes `UserDataDir`, gesperrte Benachrichtigungen oder
  eine `URLBlocklist` mit `127.0.0.1`. Welche gelten, zeigt `chrome://policy` in einem Fenster des Parallax-Profils
  (Strg+T öffnet dort einen normalen Tab).

### Firmen-Registry (npm-Mirror)
Installer und Updates laden das Agent SDK aus der npm-Registry. Eine Firmen-Registry (z. B. Nexus) trägst du dauerhaft in
`~/.npmrc` ein:
```ini
registry=https://nexus.example.com/repository/npm-all/
//nexus.example.com/repository/npm-all/:_authToken=<token>
cafile=C:\Pfad\zum\firmen-ca.pem
https-proxy=http://proxy.example.com:8080
```
Für die erste Installation geht auch `install.cmd --registry <url>`, für Updates die Registry unter Einstellungen →
„Updates“. In den Claude-Sessions bleiben dauerhaft gesetzte Variablen wie `NPM_CONFIG_REGISTRY` (Benutzer- oder
Systemvariable) erhalten, sodass `npm`/`pnpm` dort dieselbe Registry nutzen.

### Virenscanner mit Web-Traffic-Scan
Manche Virenscanner filtern auch lokalen Verkehr auf `http://127.0.0.1`. Bei Kasperskys Web-Anti-Virus wurde
beobachtet, dass er ein eigenes Skript in die Parallax-Seite einschleust, die Content-Security-Policy um seine Domain
erweitert und die Seiten-URL samt Einmal-Code an sein Skript übergibt. Das weicht das Sicherheitsmodell auf.
**Empfehlung:** `127.0.0.1` bzw. den Parallax-Port (Standard 4711) vom Web-Traffic-Scan ausnehmen – bei Kaspersky als
vertrauenswürdige Adresse oder durch Abschalten von „Skript in Datenverkehr einbetten“ (Bezeichnungen je nach
Version). Parallax fragt nicht ab, welche Sicherheitssoftware installiert ist.

## Mitentwickeln
Klon, pnpm, Dev-Server, Tests, Playground, die Routine für `claude`-Updates und die Regeln für die Arbeit neben einer
produktiven Instanz stehen in [docs/entwickeln.md](docs/entwickeln.md). Die Regeln für Beiträge stehen in `CLAUDE.md`.

## Rechtliches
Parallax steht unter der [MIT-Lizenz](LICENSE).

- Parallax ist ein unabhängiges Projekt und nicht mit Anthropic verbunden. „Claude“ und „Claude Code“ sind Marken von
  Anthropic.
- Parallax steuert das vom Nutzer installierte, **unveränderte** Claude Code. Die Anmeldung erledigt Claude Code selbst;
  Parallax sieht, speichert und vermittelt keine Zugangsdaten.
- Für Claude Code und das Claude Agent SDK gelten die Bedingungen von Anthropic. Das SDK ist nicht Teil dieses Repos;
  Installer und `pnpm install` laden es aus der npm-Registry.

## Dokumentation
- [`CHANGELOG.md`](CHANGELOG.md) – Änderungen je Version.
- [`docs/entwickeln.md`](docs/entwickeln.md) – Entwicklung, Befehle, Playground, Screenshots.
- [`docs/architecture.md`](docs/architecture.md) – Architektur, Datenfluss, Protokoll.
- `docs/decisions.md`, `docs/plan.md`, `docs/wp/` – Entscheidungen, Plan und Arbeitspakete.
