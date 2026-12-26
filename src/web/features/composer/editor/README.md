# src/web/features/composer/editor – Teile des Composers (WP-167)

Hooks und Bausteine von `../Composer.tsx`; niemand sonst importiert sie. Verhalten und Regeln stehen in `../README.md`
und im Kommentar von `Composer`. Die Hooks bekommen, was sie brauchen, als Parameter und hängen nur in dieser Richtung
voneinander ab: Ziel → Feld → Menüs, Chips, Anhänge → Senden → Befehle → Enter und Knöpfe, Wahl der Nachfrage.

| Datei | Inhalt |
|---|---|
| `types.ts` | gemeinsame Typen: `FieldRef`, `Via`, `GuardRequest`, `GuardState`, `LaterState`, `SendOptions` |
| `lazy-parts.ts` | alle Lazy-Chunks des Composers und ihr Vorladen (`preloadComposerParts`). Nur hier stehen die `import()` der Teile – nie statisch importieren (Start-Chunks) |
| `decision-target.ts` | `useDecisionTarget`: Entscheidung der Leiste, Ziel-Sperre (ADR-040), Arm-Verzögerung; `decisionHint`, `targetKind` |
| `use-draft-field.ts` | `useDraftField`: Text, Pastes, Cursor, `changeText`, `restoreDraft` (gescheitertes Senden) |
| `use-slash-menu.ts` / `use-file-mentions.ts` | Slash-Menü und @-Liste: Treffer, aktive Zeile, Tasten (`onMenuKeyDown`/`onMentionKeyDown`: true = Taste verbraucht) |
| `use-paste-chips.ts` | große Einfügungen als Chip, `composerText {asPaste}`, Entfernen, In Text umwandeln |
| `use-composer-attachments.ts` | `useComposerAttachments`: Uploads, Ablegen, Anfrage `attachFiles`; `attachmentsHold` |
| `use-text-questions.ts` | `useTextQuestions` (Server-Liste, an/aus) und `useAnswerFacts` (Anzahl, zu lang). Den Text der Antworten abonniert nur die Karte: Tippen in der Karte zeichnet den Composer nicht neu (`../text-questions/render-count.test.tsx`) |
| `use-send-prompt.ts` | `sendMessage` mit der Nachfrage davor (`askGuard`), Zustand der Nachfrage |
| `use-native-commands.ts` | `runNative` (`../lib/native`), Seitenfrage `askSide`, Modellwahl und `/help` |
| `use-submit.ts` | `submit` (Enter, Knöpfe), Antwort auf eine Entscheidung, `sendAnswers`, `compactNow` |
| `use-guard-choices.ts` | die Wahlen der Nachfrage |
| `use-send-later.ts` | „Später senden“ und „Bearbeiten“ einer geplanten Nachricht |
| `SendButton.tsx`, `send-popovers.tsx` | Senden-Knopf mit Menü; Popover „Später senden“ und Nachfrage daran |
| `ComposerHints.tsx`, `TerminalHint.tsx` | Hinweiszeilen über dem Feld, Stand der Uploads; Hinweis zu Terminal-Befehlen |
