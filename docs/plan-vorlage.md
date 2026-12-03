# Plan-Vorlage für `~/.claude/CLAUDE.md`

Parallax zeigt über jedem Plan den Block **„Prüfpunkte“**: was du entscheiden musst, die offenen Fragen und die
Risiken – mit einem Antwortfeld je offener Frage. Die Karte in der Leiste fasst das zusammen („1 Entscheidung · 2 offene
Fragen · 1 Risiko“). Der Block erkennt diese Abschnitte nur an ihren **Überschriften** (WP-140 §3, ADR-292), nie im
Fließtext. Claude benennt die Abschnitte eines Plans aber nicht immer gleich, und oft fehlen sie ganz.

Mit dem Textbaustein unten in deiner `CLAUDE.md` endet jeder Plan mit denselben vier Abschnitten. Er legt nur fest, wie
das **Ergebnis** aussieht – keinen Ablauf und keine zusätzlichen Phasen; den Plan-Modus selbst steuert Claude Code wie
bisher.

**Parallax ändert nie Claudes Einstellungen.** Du übernimmst den Baustein selbst:

- für alle Projekte in `~/.claude/CLAUDE.md` (Windows: `%USERPROFILE%\.claude\CLAUDE.md`),
- oder nur für ein Projekt in dessen `CLAUDE.md`.

Nimm die Sprache, in der du mit Claude sprichst. Beide Fassungen erkennt Parallax.

## Deutsch

```markdown
## Pläne
Beende jeden Plan mit diesen vier Abschnitten, als Überschriften genau so benannt
(ist ein Abschnitt leer, schreibe darunter „Keine.“):
- `## Zu entscheiden` – was ich entscheiden muss, je Punkt mit den Möglichkeiten.
- `## Offene Fragen` – Fragen an mich und deine Annahmen in der Ich-Form („Ich nehme an, dass …“).
- `## Risiken` – was schiefgehen kann und wie du es abfängst.
- `## Prüfung` – wie wir prüfen, dass es funktioniert.
Ein Listenpunkt je Entscheidung, Frage oder Risiko.
```

## English

```markdown
## Plans
End every plan with these four sections, as headings named exactly like this
(if a section is empty, write "None." below it):
- `## To decide` – what I have to decide, each item with the options.
- `## Open questions` – questions for me and your assumptions in the first person ("I assume that …").
- `## Risks` – what can go wrong and how you handle it.
- `## Verification` – how we check that it works.
One list item per decision, question or risk.
```

## Warum genau diese Überschriften

- **Erkannt werden nur Überschriften** (jeder Ebene). „Risiken“ in einem Satz oder ein fett gesetzter Absatz zählen
  nicht – so gibt es keine Fehltreffer im Plantext.
- **Kleine Abweichungen stören nicht:** Nummern („## 3. Risiken“), ein Emoji davor, ein Doppelpunkt dahinter,
  Groß-/Kleinschreibung, ein Zusatz in Klammern und verwandte Namen wie „Offene Fragen und Annahmen“, „Entscheidungen“,
  „Risiken und Nebenwirkungen“, „Open decisions“ oder „Questions for you“.
- **Einträge** sind die Listenpunkte der obersten Ebene unter der Überschrift (ohne Liste die Absätze), bis zur
  nächsten Überschrift gleicher oder höherer Ebene. „Keine.“ bzw. „None.“ zählt nicht als Eintrag.
- **Ein Punkt je Liste** macht jede Frage einzeln beantwortbar: Die Antwort im Block „Prüfpunkte“ wird zur Anmerkung
  „Antwort: …“ an genau dieser Frage und geht mit „Weiter planen“ oder als Hinweis beim Umsetzen an Claude.
- **Annahmen in der Ich-Form** („Ich nehme an, dass die Datei im Projektordner liegt – stimmt das?“) stehen bei den
  offenen Fragen, damit du sie bestätigen oder korrigieren kannst, bevor Claude darauf baut.
- **„Prüfung“** ist kein Prüfpunkt, gibt dem Plan aber einen festen Schluss und eine Sprungmarke in der Gliederung.
