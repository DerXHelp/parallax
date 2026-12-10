# src/web/features/composer/text-questions – Fragen im Text (WP-159b)

Karte „Fragen im Text“ am Eingabefeld und Nachfrage vor dem Senden (`docs/wp/WP-159.md` §3.3, §3.5, ADR-312).
Ein Zusatz von Parallax, nie eine Karte von Claude: Parallax-Badge, gestrichelter Rahmen, eigene Fläche
(Tokens `text-questions*`), nie `card-shell`, nie in der Entscheidungsleiste. Nur mit
`HostState.features.textQuestions` und der Einstellung `textQuestionDetection` (der Composer prüft beides).

| Datei | Inhalt |
|---|---|
| `TextQuestionsCard.tsx` | Lazy-Chunk. Kopf: Badge, Name, Fortschritt („1 von 4 beantwortet“, eingereihte zählen als beantwortet), ⓘ-Popover, Einklappen; eingeklappt, solange Claude arbeitet oder eine Entscheidung offen ist (ein Klick öffnet bis zum nächsten Grund). Je Eintrag: Nummer (Sprung ins Transkript, `revealItem`), Text, Abschnitt, Kontext (Disclosure), Antwortfeld, „Ja“/„Nein“/„Entscheide du“, ✕ „Keine Frage“ (markierte Stelle: Löschen). Eingereihte Einträge zeigen „gesendet (eingereiht)“ ohne Feld. Fuß: „Ausgeblendet (n)“ mit „Wieder zeigen“, „Alle ausblenden“, Rückgängig (letztes ✕/Ausblenden/Löschen), „Vorschau“ (Dialog, nur lesen, kopieren), „Als Nachricht senden“ (Hinweis bei Überlänge). Tasten im Feld: Enter → nächste offene Frage bzw. „Als Nachricht senden“ (sendet nicht), Umschalt+Enter Zeilenumbruch, Strg+Enter sendet. Fokus im Feld: `revealItem` nur für geladene Items, der Fokus bleibt. Registriert `useTextQuestionFocusHandler` (Marken, Nachfrage, Durchgehen). Höchstens 40 % der Fensterhöhe; Zeilen `memo` mit stabilen Handlern |
| `SendGuard.tsx` | Lazy-Chunk: Inhalt des Popovers am Senden-Knopf (Popover und Anker hält der Composer, nicht modal wie „Implementieren“). Varianten `answered` („Mit Antworten senden“, „Antworten ansehen“), `unanswered` („Antworten ansehen“, „Trotzdem senden“), `command` („Antworten zuerst senden“, „Antworten ansehen“, „Trotzdem senden“), `exit` („Archivieren“, „Antworten ansehen“). Erste Wahl hat den Fokus; ein gehaltenes Enter (Tastenwiederholung) wählt nie; Fehler als `Alert` (`role="alert"`) |
| `state.ts` | Zustand dieses Fensters über der Server-Liste (nur Speicher): Antworten sofort sichtbar, gespeichert 400 ms nach dem letzten Tastendruck bzw. sofort beim Verlassen (`textQuestions.update`); Echo-Regel: ein fokussiertes oder lokal geändertes Feld ignoriert eingehende Werte, nach dem Speichern bleibt der lokale Wert bis zum Echo. „gesendet (eingereiht)“ optimistisch ab dem Senden (`markTextQuestionsSending` → `…Sent` mit der `messageUuid`), weg bei Bestätigung durch den Server (`pendingPrompt`), Fehler oder widersprechender Änderung. `useTextQuestionEntries`/`getTextQuestionEntries` liefern die zusammengeführte Liste; Aufräumen je Session über `session-state.ts` |

Den Antwortblock und die Entscheidung der Nachfrage baut das reine `../lib/text-question-answers.ts`.
Details: `docs/wp/WP-159b.md`.
