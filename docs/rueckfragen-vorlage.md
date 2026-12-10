# Vorlage für „Fragen im Text“ in `~/.claude/CLAUDE.md`

Parallax liest Claudes Antworten und findet darin Fragen an dich – **„Fragen im Text“** (WP-159, ADR-311). Sie stehen
in einer Karte über dem Eingabefeld, mit einem Antwortfeld je Frage; deine Antworten gehen gesammelt als ganz normale
Nachricht an Claude. Das ist ein **Aufsatz von Parallax, nichts Claude-Internes**: Claude ist mit seiner Antwort fertig
und wartet nicht darauf.

Davon zu unterscheiden sind **Claudes eigene Fragen**: Claude stellt sie über sein Fragen-Werkzeug, hält dabei an und
wartet. Parallax zeigt sie als Karte in der Entscheidungsleiste („Hat eine Frage“), die Antwort geht als Ergebnis des
Werkzeugs zurück.

| | Claudes Frage | Fragen im Text (Parallax) |
|---|---|---|
| Woher | Claudes Fragen-Werkzeug | Parallax erkennt sie in Claudes Text |
| Claude | hält an und wartet | ist fertig, wartet nicht |
| Wo | Entscheidungsleiste | Karte mit Parallax-Kennung über dem Eingabefeld |
| Antwort | Ergebnis des Werkzeugs | normale Nachricht mit Zitaten |

Die Erkennung funktioniert ohne Vorlage: Jeder Satz, der mit „?“ endet, zählt – auch in Zwischentexten zwischen
Werkzeugaufrufen. Fragen verteilen sich dann aber oft über eine lange Antwort, und Zwischenfragen, die Claude
selbst beantwortet hat, landen ebenfalls in der Karte. Der Textbaustein unten bündelt die Fragen am Ende einer Antwort
und schickt echte Wahlentscheidungen über Claudes Fragen-Werkzeug. Das macht die Erkennung treffsicherer und die Karte
kürzer.

**Parallax ändert nie Claudes Einstellungen.** Du übernimmst den Baustein selbst:

- für alle Projekte in `~/.claude/CLAUDE.md` (Windows: `%USERPROFILE%\.claude\CLAUDE.md`),
- oder nur für ein Projekt in dessen `CLAUDE.md`.

Nimm die Sprache, in der du mit Claude sprichst. Beide Fassungen erkennt Parallax.

## Deutsch

```markdown
## Rückfragen
- Stelle Fragen an mich nur am Ende deiner Antwort, unter der Überschrift `## Fragen an dich`.
- Ein Listenpunkt je Frage, jede für sich verständlich, mit den Möglichkeiten, wenn es welche gibt.
- Hast du keine Fragen, lass den Abschnitt weg.
- Für eine Entscheidung zwischen wenigen klaren Möglichkeiten, ohne die du nicht weiterarbeiten kannst, nimm dein
  Fragen-Werkzeug statt einer Frage im Text.
- Fragen, die du selbst beantwortest, formulierst du als Aussage („Ich prüfe zuerst X.“), nicht als Frage.
```

## English

```markdown
## Questions for me
- Ask me questions only at the end of your reply, under the heading `## Questions for you`.
- One list item per question, each understandable on its own, with the options if there are any.
- If you have no questions, leave the section out.
- For a decision between a few clear options that blocks your work, use your question tool instead of a question in
  the text.
- Questions you answer yourself are statements ("I'll check X first."), not questions.
```

## Warum so

- **Ein Abschnitt am Ende** bündelt die Fragen. Unter „Fragen an dich“ (auch „Rückfragen“, „Offen für dich“, „Zu
  entscheiden“, „Questions for you“, „Open questions“ …) zählt jeder Listenpunkt als Frage, auch ohne Fragezeichen.
  Kleine Abweichungen wie Nummern, ein Doppelpunkt oder Groß-/Kleinschreibung stören nicht; auch eine eigene Zeile
  (etwa fett) direkt vor der Liste zählt wie eine Überschrift.
- **Ein Punkt je Frage** gibt jeder Frage ein eigenes Antwortfeld und eine eigene Nummer in Karte und Transkript.
- **Das Fragen-Werkzeug für echte Wahlentscheidungen:** Claude hält dann an, bis du gewählt hast. Parallax zeigt das als
  Claudes Karte in der Entscheidungsleiste, getrennt von „Fragen im Text“.
- **Aussagen statt Selbstgesprächsfragen** („Soll ich zuerst X prüfen? Ja, …“) verhindern Fehlalarme. Einen Fehlalarm
  klickst du in der Karte mit ✕ „Keine Frage“ weg, auch alle auf einmal.
- **Nicht gezählt** werden Code, Zitate (`>`-Blöcke und Fragen in Anführungszeichen), Fragezeichen in Links und Einträge
  wie „Keine.“.

Abschalten lässt sich die Erkennung unter Einstellungen → Sessions → „Fragen im Text erkennen“.
