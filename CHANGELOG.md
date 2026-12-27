# Changelog

Alle nennenswerten Änderungen an Parallax. Versionen nach SemVer, neueste zuerst. Aufbau nach „Keep a Changelog“;
Pflege und Release-Ablauf stehen in `docs/wp/WP-83.md` §4.

## [Unveröffentlicht]

## [2.7.1] – 2026-12-27

### Behoben
- Artifacts gibt es jetzt auch in Parallax-Sessions, wie in der Konsole: Claude kann Seiten auf claude.ai speichern, das
  Transkript zeigt sie mit Link und Dateien. Abschalten mit `"enableArtifact": false` in Claudes Einstellungen (WP-169).
- `CLAUDE_CODE_DISABLE_ARTIFACT` und `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` als Variablen des Rechners gelten auch in
  Parallax-Sessions (WP-169).
- Das `/`-Menü zeigt jetzt auch die Befehle, die nur die Konsole hat, etwa `/export` oder `/rewind`. Sie bieten an, die
  Session im Terminal fortzusetzen; bisher fehlten sie im Menü und endeten getippt oft mit einer Fehlermeldung (WP-169).
- `/diff`, `/tasks` und `/theme` öffnen Änderungen, Aufgaben und Darstellung in Parallax (WP-169).

## [2.7.0] – 2026-12-27

### Neu
- Neue Sessions von unterwegs: In einer Session mit Remote Control startet Claude auf Wunsch eine eigenständige
  Session in einem neuen oder vorhandenen Ordner. Claude schlägt den Ordner anhand deiner bisherigen Projekte vor, du
  bestätigst Ordner und erste Nachricht, und die neue Session steht sofort in Parallax und in der Claude-App (WP-165).

### Geändert
- Nach der Wahl einer Session, einer Antwort oder einem Wechsel von Modus und Modell steht der Cursor gleich auf der
  nächsten offenen Entscheidung, sonst im Eingabefeld. Neu: Alt+C öffnet „Neue Session“, Alt+I springt ins Eingabefeld
  (WP-167).
- Seitenleiste und Kopfzeile sagen, worauf Claude wartet („Hat eine Frage: …“, „Plan prüfen: …“), und nennen bei Fehlern
  den Grund (WP-167).
- Ein Commit im Tab „Änderungen“ umfasst genau die gezeigten oder ausgewählten Dateien; ausgeblendete Änderungen anderer
  Sessions nennt der Tab (WP-167).
- Geplante Sessions heißen in der Oberfläche „Zeitpläne“; „Plan“ meint nur noch Claudes Plan (WP-167).
- Der Plan-Tab ist kompakter, Freigabe- und Fragekarten sind so breit wie das Transkript (WP-167).
- Der Installer wechselt nur noch mit `--allow-downgrade` auf eine ältere Version, die deine Daten nicht lesen kann
  (WP-167).
- „Fragen im Text“ geht flüssiger: Die Karte zeigt eine Zeile je Frage, nur die aktuelle ist offen. Enter führt von Frage
  zu Frage und schickt am Ende ab, ↑ im leeren Eingabefeld springt in die Karte. Wer lieber etwas anderes schreibt, muss
  das nicht mehr bestätigen; schon geschriebene Antworten gehen mit der Nachricht mit (WP-166).

### Behoben
- Angefangene Antworten, Notizen und Plan-Kommentare überleben den Wechsel der Session; scheitert das Senden, kommt der
  Text zurück, auch wenn du schon weitergeschrieben hast (WP-167).
- „Seit du zuletzt hier warst“ zählt nur, was vor dem Öffnen geschah, und verdeckt keinen Text mehr (WP-167).
- Commits mit gelöschten, umbenannten oder sehr vielen Dateien gelingen; große neue Dateien halten Parallax nicht mehr an
  (WP-167).
- Schon gesendete Review-Kommentare gehen nach einem Wechsel der Ansicht nicht noch einmal mit (WP-167).
- Wird ein Profil gleichzeitig an anderer Stelle geändert, fragt Parallax nach, statt es zu überschreiben (WP-167).
- Eine unterbrochene Rückkehr zu einer älteren Version führt der nächste Start zu Ende; der Installer repariert eine
  beschädigte Installation (WP-167).
- Geöffnete Konsolenfenster bleiben beim Beenden des Servers offen (WP-167).
- Lange Verläufe über gekoppelte Rechner führen nicht mehr zu ständigem Neuverbinden (WP-167).
- Ein Menü öffnet sich auch dann, wenn du direkt nach dem Schließen wieder auf seinen Knopf klickst (WP-168).
- Der Profil-Editor prüft Profile eines Linux-Rechners nach dessen Regeln: `http_proxy` und `HTTP_PROXY` dürfen
  nebeneinander stehen (WP-168).

### Sicherheit
- Drei bekannte Lücken in mitgelieferten Paketen sind geschlossen: Über zwei in `ws` konnte eine Gegenstelle den Server
  überlasten, eine in `hono` war niedrig eingestuft (DEPS-2026-12 §7).

### Hinweise zum Update
- Parallax nutzt jetzt das Agent SDK 0.3.355 und erwartet Claude Code 2.1.355 oder neuer; ein älteres `claude`
  meldet Parallax als „zu alt“ – vorher `claude update` ausführen (SDK-0.3.355).

## [2.6.0] – 2026-12-19

### Neu
- Präsentationsmodus für geteilte Bildschirme: Projekte lassen sich per Rechtsklick auf den Projektkopf „Beim
  Präsentieren ausblenden“. Ist der Modus an (Zahnrad-Menü, Alt+Umschalt+P oder Einstellungen → Allgemein), verschwinden
  ihre Sessions, Favoriten, Pläne und Suchtreffer, ihre Benachrichtigungen bleiben aus, und eine Zeile oben in der
  Seitenleiste zählt ausgeblendete Sessions, die warten – ohne Namen (WP-164).

### Geändert
- Fragen von Claude sind übersichtlicher: Jede Antwortmöglichkeit ist eine ganze Zeile mit Nummer (die Tasten 1–9
  wählen), die Empfehlung trägt das Abzeichen „Empfohlen“, „Andere“ ist eine Zeile mit eigenem Feld, und die Notiz für
  Claude bleibt eingeklappt, bis man sie braucht. Vorschauen stehen neben den Optionen und wechseln beim Überfahren;
  mehrere Fragen sind Reiter mit der gewählten Antwort, und „Weiter“ führt zur nächsten offenen Frage (WP-162).
- Abo-Limits unten in der Seitenleiste: je Anmeldung eine Zeile mit dem Fenster, das am vollsten ist – über alle
  verbundenen Rechner. Dieselbe Anmeldung erscheint nur einmal, auch auf mehreren Profilen und Rechnern, und Profile
  mit API-Key oder eigenem Endpunkt haben keine Zeile mehr. Ein Klick zeigt alle Fenster mit Reset-Zeit, Abo-Art und
  wo eine Anmeldung läuft; dort lässt sie sich umbenennen, für die zugeklappte Leiste anheften oder ausblenden. Zugeklappt bleibt
  eine Zeile: die angeheftete Anmeldung oder die, deren Limit am knappsten ist (WP-163).

### Behoben
- Ein Virenscanner konnte Programmdateien von Parallax fälschlich als Schadsoftware entfernen, sodass Parallax nach
  einem Neustart nicht mehr startete. Die Muster, auf die er ansprang, sind weg: Verknüpfungen und Konsolenfenster
  entstehen ohne PowerShell-Skripte, Start-Skripte kommen fertig und signiert aus dem Paket, und kein Programmteil
  startet Code aus Text (fix/ohne-powershell-skripte).

## [2.5.0] – 2026-12-13

### Neu
- Geplante Sessions, Stufe 2: Pläne gibt es jetzt auch einmalig an einem Datum (Kurzwahl „In 1 h“, „Morgen 9:00“,
  „Nach dem Limit-Reset“); danach heißt der Plan „Erledigt“ und lässt sich erneut planen. Pläne starten nie in bezahlte
  Extra-Nutzung, auf Wunsch nur unter einer Schwelle des 5-Stunden-Fensters, und „Lauf höchstens“ (15 min bis 8 h)
  beendet einen unbeaufsichtigten Lauf, der zu lange arbeitet. Die Worktrees der Läufe eines Plans lassen sich
  gesammelt aufräumen, ein Klick auf eine Meldung zu einem Plan öffnet die Pläne, und der Profil-Editor zeigt, welche
  Pläne ein Profil nutzen (WP-161).
- Nachricht später senden: Der Pfeil neben „Senden“ plant eine Nachricht mit Anhängen für ein Datum, eine Uhrzeit oder
  die Zeit nach dem Limit-Reset (auch aus dem Limit-Banner). Sie wartet über dem Eingabefeld mit „Jetzt senden“,
  „Bearbeiten“ und „Verwerfen“, die Seitenleiste zeigt „Nachricht · 09:00“; zum Termin sendet Parallax sie wie
  „Senden“, bis eine Stunde zu spät noch, sonst hält es sie an und meldet das (WP-161).
- Geplante Sessions: Ein Plan startet zu festen Zeiten eine neue Session in einem Ordner – an gewählten Wochentagen zu
  bis zu vier Uhrzeiten oder alle 1–12 Stunden in einem Zeitfenster, mit Profil, Prompt, Modell, Modus (vorgewählt
  „Auto“) und auf Wunsch einem neuen Worktree je Lauf. Anlegen über Zahnrad → „Pläne…“, „Später oder regelmäßig
  starten…“ in „Neue Session“ oder im Menü eines Favoriten; „Speichern und jetzt testen“ startet sofort einen Lauf.
  Läufe sind normale Sessions mit dem Abzeichen „Geplant · 09:00“, die Zeile „Geplant (n) · nächster …“ oben in der
  Seitenleiste öffnet die Pläne mit Verlauf. Verpasste Termine (Rechner aus oder im Ruhezustand) holt Parallax nicht
  nach, sondern meldet sie; läuft der vorige Lauf noch oder wartet er auf dich, wird der Termin ausgelassen, bei
  bekanntem Limit verschoben oder ausgelassen, und ein Lauf im Limit setzt nach dem Reset von selbst fort (höchstens
  dreimal). Die Meldungen folgen der Benachrichtigung „Fehler“; „Laufende Claude-Arbeit auf diesem Rechner beenden“
  pausiert alle Pläne (WP-160).
- „Fragen im Text“: Stellt Claude Fragen einfach in seiner Antwort, zeigt die Session den neuen Zustand „Fragen im
  Text“, das Transkript markiert und nummeriert die Fragen, und über dem Eingabefeld sammelt eine Karte mit
  Parallax-Kennung ein Antwortfeld je Frage; „Als Nachricht senden“ schickt alle Antworten mit Zitaten als eine
  Nachricht. Auch andere Stellen der Antwort lassen sich markieren und beantworten (Taste C), vor dem Senden mit offenen
  Fragen fragt Parallax kurz nach, und die Benachrichtigung nennt die Zahl der Fragen. Abschaltbar unter Einstellungen →
  Sessions; eine Vorlage für die eigene `CLAUDE.md` liegt in `docs/rueckfragen-vorlage.md` (WP-159).
- „Durchgehen“ (Knopf neben „Wartet“ oder Alt+Umschalt+N) führt in einer Runde durch alle Sessions, die auf dich
  warten, die am längsten wartende zuerst, danach die ungelesenen; nach deiner Antwort geht es von selbst weiter, Alt+N
  springt in der Runde zur nächsten (WP-159).
- Startet Claude Code nicht, nennt Parallax jetzt den Grund und die Abhilfe statt „Der Claude-Code-Prozess wurde
  unerwartet beendet“ – etwa noch nicht beantwortete Nutzungsbedingungen (mit Knopf „claude.ai öffnen“), eine
  Unterhaltung, die sich nicht mehr fortsetzen lässt, einen unbrauchbaren Temp-Ordner oder eine Richtlinie der
  Organisation (WP-156).
- Alt+Umschalt+T öffnet ein weiteres Terminal mit der Standard-Shell, auch aus einem Terminal heraus; Alt+T startet die
  Standard-Shell, wenn alle Terminals der Session geschlossen sind (WP-153).

### Geändert
- Der Terminal-Knopf in der Kopfzeile blendet jetzt den Terminal-Tab im Seitenpanel ein und aus und startet dort die
  Standard-Shell. Shells als eigenes Fenster stehen in seinem Pfeil-Menü unter „Als Fenster öffnen“ (Alt+K wie bisher).
  Den Knopf gibt es nun auch bei Sessions anderer Rechner und auf Servern ohne Desktop (WP-153).
- „+“ in der Terminal-Leiste startet sofort ein weiteres Terminal mit der Standard-Shell; der Pfeil daneben bietet die
  anderen Shells an (WP-153).
- Der Tab „Aufgaben“ zeigt nur noch Agenten und Hintergrund-Befehle; Befehle, die Claude direkt im Turn ausführt,
  stehen nur im Transkript und erscheinen nicht mehr als (rote) Tasks in Panel, Kopfzeile und Seitenleiste (WP-154).
- Der Tab „Aufgaben“ behält alle Tasks der Unterhaltung statt sie nach 10 Minuten auszublenden: oben, was läuft,
  darunter die beendeten (einklappbar, fehlgeschlagene rot an ihrer Stelle). Filter nach Status und Art mit Anzahl;
  jede Karte springt zu ihrer Stelle im Transkript und zeigt bei Shells den Befehl (WP-154).
- Einen einzelnen Task stoppst du nur noch über „…“ an seiner Karte im Tab „Aufgaben“; die Stopp-Knöpfe direkt auf den
  Karten, in der Detailkarte der Kopfzeile und an Subagenten im Transkript sind weg, damit nichts aus Versehen endet
  (WP-155).
- Wendet Claude Code einen anderen Berechtigungsmodus an als gewählt, etwa wegen einer Richtlinie, zeigt die Session den
  Modus, der wirklich gilt (WP-156).
- Prompt-Vorschläge sind jetzt standardmäßig eingeschaltet: Nach jedem Turn steht Claudes Vorschlag für den nächsten
  Prompt grau im Eingabefeld, Tab übernimmt ihn. Wer die Einstellungen schon einmal gespeichert hat, behält den
  bisherigen Wert und schaltet sie unter Einstellungen → Sessions ein (feature/prompt-vorschlaege-standard).
- Kann der Auto-Modus eine Aktion nicht prüfen, legt Parallax sie dir als Entscheidung vor, statt dass der Lauf mit
  einem Fehler endet (SDK-0.3.341).

### Behoben
- „Im Editor öffnen“ gibt es nur noch für Textdateien: PDFs, Bilder und andere Binärdateien öffnen nicht mehr sinnlos im
  Editor; Strg- oder Mittelklick auf einen solchen Verweis zeigt sie im Viewer (fix/editor-nur-textdateien).
- Eine abgelehnte Aktion zeigt jetzt, wer sie blockiert hat (etwa der Auto-Modus), wann, was versucht wurde und warum;
  der lange Text an Claude ist zugeklappt. Lehnt der Auto-Modus etwas in einem Subagenten ab, steht das in dessen
  Karte, mit „1 blockiert“ im Kopf, statt lose unter dem Ende des Turns (fix/ablehnung-im-agenten).
- In einer schmalen Seitenleiste überlappen sich die Reiter nicht mehr: Jeder behält seine Beschriftung, nur der Name im
  Reiter „Datei“ bzw. „Agent“ wird gekürzt; reicht der Platz nicht, blendet die Leiste am Rand aus und lässt sich mit dem
  Mausrad seitlich scrollen (fix/panel-tabs).
- War eine geplante Nachricht beim Start von Parallax schon zu spät, erscheint die Meldung jetzt im Fenster, sobald es
  sich in der ersten Minute verbindet, statt nur als Systembenachrichtigung (WARTUNG-2026-12).

### Sicherheit
- Eine bekannte Lücke (niedrig) in `minimatch`, das `@fastify/static` mitbringt, ist geschlossen: `minimatch` 11.0.10;
  `@fastify/static` 11 liefert zudem keine Dateien mit Punkt am Anfang mehr aus (DEPS-2026-12 §5).

### Hinweise zum Update
- Parallax nutzt jetzt das Agent SDK 0.3.341 und erwartet Claude Code 2.1.341 oder neuer; ein älteres `claude`
  meldet Parallax als „zu alt“ – vorher `claude update` ausführen (SDK-0.3.335, SDK-0.3.341).

## [2.4.0] – 2026-12-06

### Neu
- `/exit` (oder `/quit`) im Eingabefeld archiviert die Session und wechselt zur nächsten in der Seitenleiste; eine
  Worktree-Session fragt vorher, was mit Worktree und Branch passiert (WP-142).
- `parallax setup <datei.json>` richtet einen Server in einem Schritt ein: Profile, Projekte, Favoriten, Ordner-Icons
  (auch mit Bild in jedem Format, das die App nimmt – Parallax bringt es selbst auf die passende Größe),
  Server-Einstellungen und die Freigabe für „Mehrere Rechner“ – einmal je Datenordner, `--check` zeigt vorher, was sich
  ändert, `--force` wendet die Datei erneut an (WP-146).
- Für Skripte und Konfigurationswerkzeuge: `parallax --version`, `parallax status [--wait=<sekunden>]`, `--wait` für
  `setup` und `remote`, Port und Adresse der Freigabe per `parallax remote enable --port <n> --bind <ipv4>`;
  `parallax service install` wartet, bis der Server antwortet (WP-146).
- Eigene Bilder von Favoriten und Ordner-Icons werden mit bis zu 256 × 256 Pixeln gespeichert statt 128 und bleiben
  auf hohen Zoomstufen scharf (WP-146).
- Die Kopfzeile einer Session zeigt laufende Agenten, Shells und Workflows als Chips mit Laufzeit; beim Überfahren
  steht, was der Agent gerade tut, ein Klick zeigt ihn im Task-Panel. Fehlgeschlagene stehen rot da, bis man sie im
  Task-Panel gesehen hat (WP-147).
- Die Kopfzeile springt nicht mehr, wenn eine Zahl eine Stelle dazubekommt, und kürzt bei wenig Platz zuerst den
  Ordner, dann die Chips und erst zuletzt den Titel. Modell und Effort stehen nur noch im Eingabebereich, der Modus nur,
  wenn er vom normalen abweicht, die CLI-Version nur, wenn sie zu alt ist (WP-147).
- Das Task-Panel zeigt Fehler zuerst, den aktuellen Schritt jedes Agenten und einen Hinweis, wenn er länger nichts
  gemeldet hat (WP-147).
- Die Einstellungsseite bearbeitet bei der Stufe „Verwalten“ auch Profile und Updates eines anderen Rechners; mit
  einem ungespeicherten Profil fragt sie vor dem Wechsel des Rechners (WP-149).
- Die Suche (Strg+Umschalt+F) lässt sich auf ein Projekt beschränken; ein Plan-Treffer öffnet den Tab „Plan“ bei
  seiner Version (WP-151).
- „Branch wechseln“ zeigt die Branches als filterbare Liste; ein Branch, der in einem anderen Worktree ausgecheckt ist,
  ist gesperrt (WP-151).
- Kopfzeile und Terminal-Tab einer Worktree-Session zeigen ihren Portbereich (WP-151).
- Wartet ein Werkzeug auf eine Entscheidung, steht in der Seitenleiste „Wartet auf Freigabe: …“ (WP-151).

### Behoben
- Nach `/clear` bekommt die neue Aufgabe einen eigenen, neu erzeugten Titel; der automatisch erzeugte Titel der
  vorigen Aufgabe kommt nicht mehr zurück (WP-143).
- Ein Klick auf eine Benachrichtigung öffnet unter Windows kein Chrome-Fenster mit „Nicht angemeldet“ mehr: Bei offenem
  Parallax erscheint sie als Popup unten rechts, und ein Klick holt das Fenster mit der Session nach vorn (WP-144).
- Kommen mehrere Benachrichtigungen auf einmal, spielt nur ein Ton, der des wichtigsten Ereignisses, statt mehrerer
  Töne übereinander (WP-145).
- Eine Freigabe, Frage oder ein Plan wartet nicht mehr hinter älteren „Fertig“-Popups: Chrome zeigt höchstens drei, und
  wichtigere verdrängen dann die unwichtigsten (WP-145).
- Startet der Server neu, während das Setup eines Worktrees läuft, geht die erste Nachricht nicht mehr verloren;
  „Setup unterbrochen“ bietet „Trotzdem starten“ an (WP-151).
- Hat ein Fenster eine Meldung eines anderen Rechners schon gezeigt, spielt der steuernde Rechner keinen zweiten Ton
  mehr (WP-150).
- Gelöschte Sessions hinterlassen keine Entwürfe, Pastes und Anhänge mehr im Browser-Speicher (WP-152).

### Sicherheit
- Drei bekannte Lücken (kritisch/hoch) in `cross-spawn`, das `@modelcontextprotocol/sdk` mitbringt, sind geschlossen:
  `cross-spawn` 7.1.2; in Parallax waren sie nicht erreichbar (DEPS-2026-12 §3).

## [2.3.0] – 2026-12-03

### Neu
- Favoriten können ein eigenes Bild als Icon bekommen (PNG, JPEG, ICO, SVG und andere gängige Formate, auch per Ziehen
  oder Einfügen); es wird passend verkleinert (WP-128).
- „Ordner-Icon…“ im Menü von Projektkopf, Session und Kopfzeile gibt jedem Verzeichnis Icon, Farbe und Namen, ohne es zum
  Favoriten zu machen; der Schalter „In der Favoritenleiste“ im selben Dialog macht daraus einen Favoriten und zurück
  (WP-128).
- Dateien, die Claude dir mit `SendUserFile` schickt, stehen als eigene Karte im Transkript, auch in der kompakten Ansicht:
  mit Beschriftung, Dateien zum Anklicken und Vorschau für Bilder; der Tab „Dateien“ listet sie mit (WP-129).
- HTML-Dateien zeigt der Viewer als Seite mit ihren eigenen Skripten – abgeschottet von Parallax und ohne Internet –,
  umschaltbar auf den Quelltext (WP-129).
- Veröffentlichte Seiten (`Artifact`) zeigen ihren Link, Benachrichtigungen an dich (`PushNotification`) stehen als
  eigene Zeile im Transkript; Berichte von Subagenten und Aufgaben der CLI sind lesbar statt JSON (WP-129).
- HTML-Dateien lassen sich auch mit dem Standardprogramm öffnen, etwa im Browser (WP-130).
- Schickt Claude dir eine Benachrichtigung oder unaufgefordert eine Datei, meldet Parallax das als „Nachricht von
  Claude“ mit dem Text in der Benachrichtigung; in den Einstellungen eigens schaltbar (WP-130).
- Wechselt Claude selbst in einen Worktree, folgen Dateien, Änderungen, Branch und neue Shells diesem Ordner; die
  Kopfzeile zeigt ihn neben dem Startordner (WP-130).
- Die Befunde eines Code-Reviews stehen als Karte im Transkript: Schwere, Kurzfassung, Datei mit Zeile zum Anklicken und
  der Fehlerfall, nach Korrekturen auch, was behoben wurde (WP-131).
- „Umsetzen“ fragt nach, wenn am Plan noch Anmerkungen oder im Nachrichtenfeld noch Text liegen: weiter planen,
  „Umsetzen mit Hinweisen“ (die Anmerkungen gehen als Abschnitt „Hinweise zur Umsetzung“ mit dem Plan an Claude) oder
  verwerfen (WP-140).
- „Weiter planen“ bittet Claude, nur die angemerkten Stellen zu ändern und im neuen Plan unter „Zu deinen Anmerkungen“
  je Nummer zu melden, was umgesetzt ist; „Rückmeldung ansehen“ zeigt den Text vorher (WP-140).
- Eine neue Planversion zeigt ihren Umfang („+N −M“), Balken am Rand für Neues, Geändertes und Verschobenes, auf Wunsch
  neue Wörter farbig und zu jeder Anmerkung der Vorversion, ob die Stelle geändert wurde; verglichen wird mit jeder
  älteren Version (WP-140).
- Entscheidungen, offene Fragen und Risiken eines Plans stehen gesammelt auf der Karte und im Plan-Tab, offene Fragen
  lassen sich dort direkt beantworten; eine Gliederung springt zu den Abschnitten, und `docs/plan-vorlage.md` liefert
  einen Baustein für die eigene `CLAUDE.md` (WP-140).
- Schneller anmerken: Stellen ersetzen statt nur kommentieren, Etiketten wie „Tests fehlen“, das „+“ am Rand für ganze
  Abschnitte und Tastenkürzel im Plan-Tab (`?` zeigt alle); der Plan-Tab kopiert die angezeigte Version als Markdown
  (WP-140).
- „Gegenprüfen“ im Plan-Tab lässt einen frischen Claude ohne den Verlauf der Session den Plan gegen den Code prüfen:
  nur lesend, mit Kostengrenze, auf dem Modell der Session oder einem anderen aus dem Menü (WP-141).
- Die Befunde der Gegenprüfung stehen mit Schwere und Begründung im Plan-Tab und gestrichelt markiert im Plantext, die
  Karte nennt ihre Anzahl; „Übernehmen“ macht einen Befund zur Anmerkung an seiner Stelle, „Verwerfen“ blendet ihn aus
  (WP-141).

### Behoben
- Code in Plan-Titeln, Zusammenfassungen und im Feedback an Claude bleibt unverändert, etwa `__init__.py` statt
  „init.py“ (WP-140).
- Ein Projektkopf in der Seitenleiste leuchtet beim Überfahren als ganze Zeile auf; der Pfad-Tooltip steht daneben und
  verdeckt Anzahl und „+“ nicht mehr (fix/gruppenkopf-hover).
- Tooltips mit Pfaden sind nicht mehr breiter als der umbrochene Pfad (fix/gruppenkopf-hover).
- Die Context-Anzeige nennt als Modellfenster das echte Fenster des Modells (etwa 1M bei Opus 5.5), auch wenn `autoCompactWindow`
  in den Claude-Einstellungen das Autocompact früher auslöst (fix/kontext-modellfenster).

## [2.2.0] – 2026-12-02

### Neu
- Favoriten für häufig genutzte Verzeichnisse mit eigenem Symbol oder zwei Buchstaben, Farbe und Name: als Leiste oben in
  der Seitenleiste (auch eingeklappt), und ihr Icon steht an Projekt, Session, Kopfzeile, in Strg+K und in der Suche
  (WP-119).
- Ein Klick auf einen Favoriten startet dort sofort eine Session, auf Wunsch mit eigenem Profil; ebenso Alt+Umschalt+1…9,
  Strg+K und „+“ am Projektkopf. Eine noch unbenutzte Session wird dabei wiederverwendet (WP-119).
- „Neue Session“ zeigt die Favoriten über „Zuletzt genutzt“, ein Stern dort merkt einen Ordner als Favorit (WP-119).
- Favoriten gehen auch für Ordner gesteuerter Rechner; ändern lassen sie sich dort oder mit der Stufe „Verwalten“
  (WP-119).
- Eine Kopplung „Mehrere Rechner“ gilt höchstens 90 Tage und endet nach 30 Tagen ohne Verbindung; beide Rechner zeigen,
  bis wann sie gilt, und erinnern in den letzten sieben Tagen (WP-121, WP-124).
- Jede neue Kopplung bekommt auf beiden Seiten neue Schlüssel; „Rechner koppeln“ fragt nach, bevor es eine bestehende
  Kopplung aufhebt (WP-121, WP-124).
- „Kopplung aufheben“ kann auf Wunsch alle laufenden Claude-Aufgaben des freigebenden Rechners beenden, auch mit
  `parallax remote unpair --stop-work` (WP-123).
- „Entfernen“ auf dem steuernden Rechner wird nachgeholt, wenn der andere Rechner gerade nicht erreichbar ist (WP-122).
- Parallax erkennt kopierte Schlüssel des steuernden Rechners und ein falsches Geheimnis zum richtigen Schlüssel, löscht
  die Kopplung dann sofort und beendet die laufenden Claude-Aufgaben; beide Rechner zeigen den Grund (WP-121, WP-122).
- Kopplungen, Aufheben, Ablauf, Missbrauch und neue Adressen stehen 180 Tage im Verbindungsprotokoll, Filter
  „Sicherheit“; eine neue Adresse melden beide Rechner (WP-121, WP-124).

### Geändert
- Bestehende Kopplungen bleiben erhalten und laufen 90 Tage nach ihrem Kopplungsdatum ab; beide Rechner brauchen dafür
  diese Version (WP-120).
- Seitenleiste, Kopfzeile und Composer zeigen den Context in Prozent bis zum Autocompact; gelb wird er ab der Hälfte des
  Modellfensters oder kurz vor dem Autocompact, rot ab 90 % des Modellfensters (WP-126).
- „Zur ersten neuen Nachricht“ schließt die Karte „Seit du zuletzt hier warst“ (WP-126).
- Eine arbeitende Session dreht ihr Symbol in der Seitenleiste langsam, statt zu pulsieren (WP-126).
- Ohne eigene Wahl gruppiert die Seitenleiste die Sessions nach Projekt (WP-126).
- In der Seitenleiste steht der Context jeder Session rechts an fester Stelle, sein Füllstand als feine Linie unter der
  Session; der Aufwand steht nur noch im Tooltip und in der Kopfzeile (WP-126).
- „Wartet auf dich“ ist jetzt der Filterknopf „Wartet“: Er zählt die wartenden Sessions, und jeder Klick springt zur
  nächsten (WP-126).
- Das Textfeld des Filters erscheint über die Lupe oben oder sobald du in der Liste lostippst (WP-126).
- Projektköpfe zeigen Anzahl und „+“ erst beim Überfahren; die Abo-Limits stehen in einer Zeile, die Reset-Zeit im
  Tooltip (WP-126).

### Behoben
- Die Buchstaben eines Favoriten-Logos stehen mittig in ihrer Kachel (WP-126).
- KI-Titel, die `claude` ab Version 2.1.333 selbst vergibt, erscheinen ohne den vorangestellten Ordnernamen der Session
  (fix/ki-titel-praefix).

## [2.1.0] – 2026-11-22

### Neu
- Der Zoom lässt sich unter Einstellungen → Allgemein wählen (50–200 %, gilt für alle Fenster); Strg+Mausrad und
  Strg+Plus/Minus ändern diese Einstellung statt Chromes eigenen Zoom, Strg+0 setzt auf 100 % zurück (WP-92).
- Pläne lassen sich im Tab „Plan“ kommentieren: Text markieren und kommentieren (Taste C) oder streichen, „+“ am Rand
  für eine ganze Stelle; „Weiter planen“ schickt alle Anmerkungen mit Abschnitt, Zeile und Zitat samt Nachrichtentext
  an Claude, und der Vergleich zur nächsten Version zeigt, was angemerkt war (WP-93).
- Das Seitenpanel lässt sich mit „Breit“ neben „Schließen“ auf die größte Breite schalten (WP-93).
- Im Ordner-Browser von „Neue Session“ wählt ein Klick einen Unterordner aus, und „Diesen Ordner wählen“ übernimmt ihn,
  ohne ihn zu öffnen; die Fußzeile zeigt, welcher Ordner übernommen wird (WP-94).
- „Neuer Ordner“ im Ordner-Browser legt einen Ordner im geöffneten Ordner an und wählt ihn gleich aus (WP-94).
- Wartet ein Tool-Aufruf auf die automatische Berechtigungsprüfung des Auto-Modus, zeigt seine Zeile „Berechtigung wird
  geprüft…“ statt einer Meldung „Unknown event“ (WP-95).
- Das Transkript meldet, wenn Claude auf ein Ausweichmodell wechselt, wenn Dateien einer Nachricht aus der Claude-App
  nicht ankommen und wenn eine Nachricht einer anderen Session zurückgehalten wird (WP-95).
- Nach Commit, Push, Merge oder Rebase in einer Session zeigt Parallax sofort den aktuellen Git-Branch (WP-95).
- „Shell im Ordner öffnen“ startet die Eingabeaufforderung (cmd), PowerShell oder Git Bash als eigenes Fenster im Ordner
  der Session: über das Session-Menü, einen Knopf in der Kopfzeile oder Alt+K, nur für Sessions dieses Rechners. Die
  Standard-Shell, das Fenster für Git Bash und der Ordner von Git for Windows stehen unter Einstellungen → Konsole
  (WP-97).
- Das Seitenpanel hat einen Tab „Terminal“: cmd, PowerShell oder Git Bash laufen direkt in Parallax im Ordner der
  Session, bis zu vier je Session, nur für Sessions dieses Rechners. Alt+T öffnet den Tab und führt zurück ins
  Nachrichtenfeld; die Shells laufen weiter, wenn das Panel schließt, und zeigen beim Wiederöffnen ihren Verlauf (WP-99).
- Terminal-Tabs lassen sich per Doppelklick, F2 oder Kontextmenü umbenennen und per Ziehen verschieben; Name und
  Reihenfolge gelten in allen Fenstern (WP-99).
- Parallax läuft unter Ubuntu 24.04 und 26.04 (x64): eigenes Paket `parallax-<v>-linux-x64.tar.gz` mit Installer,
  Fenster in Chrome oder Chromium und Update in der App wie unter Windows (WP-100…108).
- Unter Linux laufen im Terminal-Tab die Login-Shell, bash, zsh oder fish; Konsolen- und Shell-Fenster öffnen im
  Terminal-Emulator, dazu Benachrichtigungen, Eintrag im Programmmenü, Autostart und `parallax:`-Links (WP-105, WP-106).
- „Im Terminal fortsetzen“ übergibt eine Session an `claude --resume` in einem Terminal-Tab; Parallax holt sie zurück,
  sobald `claude` dort endet (WP-105).
- Das Terminal gibt es auch für Sessions eines gekoppelten Rechners, über die Kopplung (WP-105).
- Server-Modus: `parallax --server` läuft ohne Fenster und ohne Desktop-Aktionen, als systemd-Benutzerdienst mit
  `parallax service install`, gesteuert von einem anderen Rechner über „Mehrere Rechner“; ein Update in der App lässt
  den Dienst laufen (WP-107, WP-109).
- `parallax remote …` schaltet „Freigeben“ ein und koppelt Rechner auf der Kommandozeile; die neue Stufe „Verwalten“
  erlaubt einem gekoppelten Rechner zusätzlich Einstellungen und Server dieses Rechners (WP-107).
- Unter Linux liegen die Schlüssel von „Mehrere Rechner“ im Schlüsselbund, mit `systemd-creds` oder auf Wunsch in einer
  Datei, die nur der eigene Benutzer lesen darf (WP-107).
- Der Tab „Änderungen“ im Seitenpanel zeigt, was eine Session seit ihrem Start im Repository geändert hat, oder alles,
  was nicht committet bzw. vorgemerkt ist, mit Diff je Datei (WP-111, WP-113).
- Zeilen im Tab „Änderungen“ lassen sich kommentieren; „An Claude senden“ legt alle offenen Kommentare als einen Block
  ins Eingabefeld (WP-111, WP-113).
- Die Git-Leiste im Tab „Änderungen“ committet alles oder ausgewählte Dateien, legt Branches an, wechselt sie und
  pusht; ohne Upstream nennt der Push-Knopf sein Ziel, ohne Remote ist er gesperrt, und fehlt Git eine Anmeldung, bietet
  sie „Im Terminal pushen“ an (WP-111, WP-113, WP-117).
- „Neue Session“ kann eine Session in einem eigenen Git-Worktree mit eigenem Branch starten; beim Archivieren oder
  Entfernen fragt Parallax, ob Worktree und Branch bleiben (WP-111, WP-114).
- Unter Einstellungen → Projekte lassen sich je Repository optional ein Setup- und ein Teardown-Befehl für Worktrees,
  ein eigener Portbereich je Session (`PARALLAX_WORKTREE_PORT`) und „Neue Sessions im eigenen Worktree starten“
  einstellen; das Setup läuft sichtbar in einem Terminal-Tab (WP-111, WP-114).
- Strg+Umschalt+F durchsucht Prompts, Antworten, Titel, Fazits und Pläne aller Sessions, auch archivierter, und öffnet
  die Session an der Fundstelle; Strg+K bietet „In Inhalten suchen“ an (WP-112, WP-115).
- Ein Filter über der Seitenleiste zeigt nur Sessions mit passendem Titel, Ordner oder Branch bzw. nur wartende,
  arbeitende oder ungelesene (WP-115).
- Sessions lassen sich als ungelesen markieren, und Projekte lassen sich am Projektkopf stummschalten (WP-112, WP-115).
- Fragt ein MCP-Server während einer Session nach Eingaben, zeigt Parallax ein Formular oder einen Link in der Leiste
  über dem Eingabefeld, statt die Anfrage abzulehnen (WP-112, WP-116).

### Geändert
- Angeheftete Sessions schlafen nicht mehr ein (WP-112).
- Nach Projekt gruppiert stehen Sessions in einem eigenen Worktree unter ihrem Repository (WP-115).
- Die Oberfläche ist standardmäßig 10 % größer: Zoom 100 % sieht aus wie bisher 110 %. Wer bisher mit 110 % gearbeitet
  hat, setzt den Zoom einmal mit Strg+0 zurück (WP-96).
- Interne Hinweise von `claude`, die nur andere Programme betreffen, erscheinen nicht mehr als „Unknown event“ (WP-95).
- Gibt Parallax einen Titel an Claude Code weiter, zeigt das Transkript eine ruhige Zeile „Titel an Claude Code
  übergeben“ statt einer Nachricht, die aussieht, als hättest du sie geschrieben (WP-95).
- Rechner, die sich mit „Mehrere Rechner“ gegenseitig steuern, brauchen dafür beide diese Version (Protokollversion 8,
  WP-95, WP-102, WP-110).
- Optionen, die ein Rechner nicht bietet (Konsolenfenster, Editor, Shell-Fenster, Benachrichtigungen), blendet Parallax
  je Rechner aus (WP-104).
- Ein gekoppelter Rechner kann keine Anmeldung im Browser des freigebenden Rechners mehr öffnen und dort weder Editor
  noch Konsole einstellen; ein Terminal-Start nach dem Aufheben der Kopplung wird abgelehnt (WP-109).
- Ein gekoppelter Rechner sieht im Terminal nur die Terminals, die über die Kopplung gestartet wurden, und lässt dem
  Rechner selbst immer ein Terminal je Session und vier insgesamt (WP-109).
- Unter Linux hält ein hängender Netz- oder FUSE-Mount im Home-Ordner (etwa sshfs) nur die Dateien auf diesem Mount
  auf, nicht alle anderen (WP-109).
- In einem nicht maximierten Fenster schiebt das Seitenpanel das Transkript zur Seite, statt darüber zu liegen; nur in
  sehr schmalen Fenstern liegt es noch darüber (WP-99).
- „Neue Session“ steht in der Seitenleiste vor dem Knopf für die Gruppierung (WP-99).
- Der Pfeil von „Zur ersten neuen Nachricht“ zeigt nach oben (WP-99).

### Behoben
- Die Context-Anzeige springt bei Modellen anderer Anbieter während eines Turns nicht mehr kurz auf 0 %
  (fix/context-estimate).

## [2.0.0] – 2026-11-19

### Neu
- Mehrere Rechner: Ein Parallax zeigt und steuert die Sessions anderer Rechner im selben Netz, als liefen sie lokal;
  ab Werk aus, eingeschaltet unter Einstellungen → „Mehrere Rechner“ mit den Rollen „Freigeben“ und „Andere steuern“
  (WP-75…82).
- Rechner werden per einmaligem Kopplungscode gekoppelt und sprechen nur über TLS 1.3 mit gegenseitig geprüften
  Schlüsseln; der freigebende Rechner führt ein Verbindungsprotokoll mit IP-Adressen, auch für abgelehnte Versuche
  (WP-76, WP-78).
- Entwürfe liegen im Server und erscheinen in jedem Fenster derselben Session, auch auf dem steuernden Rechner (WP-77).
- Die Seitenleiste lässt sich nach Rechner und Verzeichnis gruppieren, beide Ebenen sind einklappbar; „Neue Session“
  fragt zuerst nach dem Rechner (WP-80).
- Die Seitenleiste lässt sich am rechten Rand breiter oder schmaler ziehen (Doppelklick setzt zurück, ganz nach links
  klappt sie ein); eingeklappt zeigt die schmale Leiste „Neue Session“, „Wartet auf dich“ mit Zähler, alle Sessions,
  Einstellungen und Verbindung, und Alt+B klappt sie ein und aus (WP-90).
- Shift+Tab im Nachrichtenfeld schaltet den Berechtigungsmodus weiter wie im Claude-Code-CLI (WP-91).

### Geändert
- Parallax braucht jetzt Node.js 26.9 oder neuer (vorher 24.5): Prozesse fragt der Server nur noch selbst ab, nie mehr
  über PowerShell, und „Mehrere Rechner“ ist auf jedem Rechner verfügbar (ADR-231).
- Braucht eine neue Version ein neueres Node.js, lehnt Parallax das Update ab, bevor es das Paket lädt (ADR-232).
- Der Knopf für eine gefundene Version heißt „Jetzt aktualisieren“ statt „Update vorbereiten“; er lädt und
  installiert sie, „Neu starten“ wechselt danach (WP-89).

### Behoben
- Parallax startet für Systemabfragen kaum noch PowerShell, was Sicherheitssoftware als verdächtig melden konnte:
  Prozesse liest der Server selbst, Autostart, Protokoll-Handler und Startmenü schreibt er nur
  noch bei einer Änderung, und Virenscanner sowie Ordnerrechte fragt er nicht mehr ab (fix/quiet-system-calls).

### Hinweise zum Update
- Vor dem Update Node.js auf 26.9 oder neuer aktualisieren; 1.0.x lädt das Paket sonst und lehnt es danach mit der
  nötigen und der installierten Version ab (ADR-231).

## [1.0.1] – 2026-11-18

### Sicherheit
- Zwei bekannte Lücken (mittel) in `glob` und `minimatch`, die `@fastify/static` mitbringt, sind geschlossen:
  `@fastify/static` 10.1.9 mit `glob` 14.0.3 und `minimatch` 11.0.4 (DEPS-2026-11 §8).

## [1.0.0] – 2026-11-18

Erstes Release. Parallax steuert viele parallele Claude-Code-Sessions in einem Fenster: Status, Kontext, Chat,
Entscheidungen ohne Modaldialog, Dateien und Pläne, Aufgaben und Subagenten.

### Neu
- Parallax steht unter der MIT-Lizenz; die README beschreibt unter „Rechtliches“ das Verhältnis zu Anthropic und
  Claude Code (WP-84).
- Releases erscheinen auf GitHub als signiertes Paket (`parallax-<version>-win.zip`, Ed25519) mit den Notizen aus
  diesem Changelog (WP-85).
- Parallax lässt sich ohne git, pnpm und Build installieren: Paket entpacken und `install.cmd` starten; es landet je
  Nutzer in `%LOCALAPPDATA%\Programs\Parallax` mit Eintrag im Startmenü, ein neueres Paket aktualisiert auf demselben
  Weg (WP-86).
- Vor dem ersten Start einer neuen Version sichert Parallax seine Daten; die drei jüngsten Sicherungen bleiben (WP-86).
- `parallax.cmd --use <version>` schaltet auf eine andere installierte Version um, `--uninstall` entfernt die
  Installation samt Startmenü, Autostart und Link-Handler; die Daten bleiben (WP-86).
- Parallax sucht beim Start und alle 12 Stunden nach einer neuen Version, lädt sie auf Knopfdruck, prüft Signatur und
  Dateien und wechselt mit einem Neustart; die Sessions lassen sich danach fortsetzen (WP-87…89).
- „Aus Datei installieren…“ übernimmt ein heruntergeladenes Release-Paket ohne Zugriff auf GitHub (WP-87…89).
- „Zurück zu <Version>“ wechselt auf die vorige Version, bei Bedarf mit der Sicherung der Daten; startet eine neue
  Version nicht sauber, kehrt Parallax von selbst zur alten zurück (WP-87…89).
- „Was ist neu“ zeigt die Änderungen einer Version aus dem signierten Changelog, dazu Lizenz und Hinweise zu
  Drittkomponenten (WP-88).
- Updates holen das Agent SDK aus der npm-Konfiguration oder aus einer unter Einstellungen → „Updates“ eingetragenen
  Registry, z. B. einem Firmen-Mirror (WP-89).

### Geändert
- Ein Klon lässt Autostart, Link-Handler und Startmenü einer Installation in Ruhe, statt sie auf sich umzubiegen
  (WP-86).
- Startet der Server neu, wartet das Fenster bis zu fünf Minuten und verbindet sich wieder, statt „Server beendet“ zu
  zeigen (WP-88).

### Behoben
- Aus PowerShell 7 gestartet, scheitern die Prüfung der Ordnerrechte von `PARALLAX_HOME`, die Prozessabfragen und die
  Virenscanner-Anzeige in `pnpm preflight` nicht mehr (WP-85).

### Sicherheit
- Bekannte Lücken (mittel/niedrig) in Abhängigkeiten des Agent SDK sind geschlossen: `hono` 4.13.16 und
  `@hono/node-server` 2.1.6 (DEPS-2026-11 §6).

### Hinweise zum Update
- Parallax braucht jetzt Node.js 24.5 oder neuer (vorher 22) (WP-85).
