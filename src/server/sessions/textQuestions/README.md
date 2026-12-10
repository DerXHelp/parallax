# src/server/sessions/textQuestions – „Fragen im Text“ (WP-159a)

Server-Seite der Erkennung offener Fragen in Claudes Antworttext (ADR-311/312, `docs/wp/WP-159.md` §5.2). Die
Erkennung selbst (`detectTextQuestions`, Fenster, Schlüssel) liegt in `@shared/text-questions`; hier lebt ihr Zustand
je Eintrag. Owner: WP-159a.

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `tracker.ts` | `TextQuestionTracker`, `TextQuestionHost`, `TextQuestionItemPage`, `TextQuestionNotice`, `TEXT_QUESTION_SCAN_MAX_ITEMS` | Liste des aktuellen Fensters je Eintrag: Laden (Datei als Quelle, dann die Items des Fensters aus dem Log nachspielen), inkrementell aus den Ops von `EntryState.emit`, stabile Nummern, Doppelte über `alsoIn`, `pendingPrompt`, die Befehle `textQuestions.*`, Benachrichtigungsmarke, Einstellung aus/an |
| `generated.ts` | `looksGeneratedPrompt`, `GENERATED_CONTINUE_TEXT` | Erkennt beim Nachlesen aus dem Log Prompts, die Parallax selbst schickt (`/rename …`, `continue` nach dem Plan), damit sie kein neues Fenster beginnen; live gilt die uuid-Liste aus `deliverPrompt` |

## Ablauf

- **Neues Fenster** nur durch eine eigene zugestellte Nachricht (`user_message`, Hauptagent, `origin` human, nicht von
  Parallax erzeugt) – direkt, eingereiht oder aus der Claude-App. Nachrichten mit `origin: 'other'` und Prompts von
  Parallax (`deliverPrompt` ohne `own`) behalten das Fenster. `/clear`, Reset und Wechsel der Unterhaltung leeren es.
- **Laden** spätestens vor dem ersten Item-Update (`startRuntime`, `loadView`, Befehle; Ops davor werden gepuffert).
  Nie leer überschreiben, kein Massen-Einlesen beim Start: bis dahin zählt der Cache in der Registry
  (`Entry.openTextQuestions`, `textQuestionPreview`).
- **Veröffentlichen** über `EntryState.publishTextQuestions`: `detail.patch {textQuestions}`, Registry-Cache, dann
  `text_questions_changed` an die Status-Maschine – innerhalb der Ops einer Ausgabe, also vor `turn_result`.
- **Speichern** entprellt über `TextQuestionStore` (`src/server/store/textQuestions.ts`, `text-questions.json` je
  Eintrag).
- Ohne Store (Feature aus) oder mit `settings.textQuestionDetection: false` erkennt der Tracker nichts.

Tests liegen daneben (`*.test.ts`); der Weg durch die Engine steht in `../textQuestions.integration.test.ts`.
