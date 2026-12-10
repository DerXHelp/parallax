import { describe, expect, expectTypeOf, it } from 'vitest';
import { LIMITS } from './common';
import type { AssistantTextItem, TranscriptItem, UserMessageItem } from './model';
import { sampleItems } from './samples';
import {
  detectTextQuestions,
  mergeDetectedTextQuestions,
  normalizeTextQuestion,
  QUESTION_SECTION_NAMES,
  textQuestionIdOf,
  textQuestionWindow,
  type DetectedTextQuestion,
  type TextQuestionWindowItem,
} from './text-questions';

/** The texts of the questions found in `markdown`. */
function texts(markdown: string): string[] {
  return detectTextQuestions(markdown).map((question) => question.text);
}

function brief(markdown: string): Pick<DetectedTextQuestion, 'text' | 'kind' | 'section'>[] {
  return detectTextQuestions(markdown).map(({ text, kind, section }) => ({ text, kind, section }));
}

describe('detectTextQuestions: sentences (WP-159 §4.4, §4.5)', () => {
  it('finds German and English questions in running text', () => {
    const found = detectTextQuestions(
      'Ich habe den Parser angepasst. Soll ich auch die Doku ergänzen? Danach teste ich.',
    );
    expect(found).toEqual([
      {
        ordinal: 1,
        text: 'Soll ich auch die Doku ergänzen?',
        context: 'Ich habe den Parser angepasst. Soll ich auch die Doku ergänzen? Danach teste ich.',
        section: null,
        kind: 'sentence',
      },
    ]);
    expect(texts('Done. Should I also update the docs? Or keep them as they are?')).toEqual([
      'Should I also update the docs?',
      'Or keep them as they are?',
    ]);
  });

  it('counts a question only when "?" ends it (closing brackets aside) and it has a letter', () => {
    expect(texts('Wirklich?! Das war schnell.')).toEqual([]);
    expect(texts('Version 2.0? Oder 1.9?')).toEqual(['Version 2.0?', 'Oder 1.9?']);
    expect(texts('Ist das sinnvoll (oder eher nicht?)')).toEqual(['Ist das sinnvoll (oder eher nicht?)']);
    expect(texts('Kannst du das prüfen [siehe oben]?')).toEqual(['Kannst du das prüfen [siehe oben]?']);
    expect(texts('??? 42? …?')).toEqual([]);
    expect(texts('Hm…? Gut.')).toEqual(['Hm…?']);
  });

  it('skips questions in quotation marks', () => {
    expect(texts('Der Dialog fragt „Wirklich senden?“ und wartet.')).toEqual([]);
    expect(texts('The button says "Really send?" now.')).toEqual([]);
    expect(texts('Er rief »Fertig?« Dann ging er.')).toEqual([]);
    // A sentence that quotes a question and asks itself still counts – as a whole.
    expect(texts('Soll der Dialog „Wirklich senden?“ fragen?')).toEqual([
      'Soll der Dialog „Wirklich senden?“ fragen?',
    ]);
    expect(texts("Should the label read 'Send now?' instead?")).toEqual([
      "Should the label read 'Send now?' instead?",
    ]);
  });

  it('keeps abbreviations inside the sentence', () => {
    expect(texts('Soll ich z. B. die Datei umbenennen?')).toEqual(['Soll ich z. B. die Datei umbenennen?']);
    expect(texts('Das betrifft u. a. den Server, d. h. alles. Passt das?')).toEqual(['Passt das?']);
    expect(texts('Nimm Nr. 3 bzw. Nr. 4, vgl. oben. Oder ca. 5?')).toEqual(['Oder ca. 5?']);
    expect(texts('Use a flag, e.g. one switch, i.e. no file. Fine?')).toEqual(['Fine?']);
    expect(texts('Logs, Tests etc. alles erledigt?')).toEqual(['Logs, Tests etc. alles erledigt?']);
    expect(texts('Ist das z.B. so gemeint?')).toEqual(['Ist das z.B. so gemeint?']);
  });

  it('reads emphasis, links and inline HTML as their text', () => {
    expect(texts('**Soll ich weitermachen?**')).toEqual(['Soll ich weitermachen?']);
    expect(texts('Fertig. **Willst du noch Tests?** Sonst schließe ich.')).toEqual(['Willst du noch Tests?']);
    expect(texts('_Passt das so?_')).toEqual(['Passt das so?']);
    expect(texts('Passt [die Doku](https://docs.example/start?v=2) so?')).toEqual(['Passt die Doku so?']);
    expect(texts('Ist <b>das</b> so richtig?')).toEqual(['Ist das so richtig?']);
    expect(texts('Ist ![das Bild](bild.png) aktuell?')).toEqual(['Ist das Bild aktuell?']);
  });

  it('masks inline code and addresses for the sentence end', () => {
    expect(texts('Die Option `--force?` ist neu.')).toEqual([]);
    expect(texts('Siehe `a?` und `b?`')).toEqual([]);
    expect(texts('Ist `x?` richtig?')).toEqual(['Ist x? richtig?']);
    expect(texts('Siehe https://docs.example/a?b=1 für Details.')).toEqual([]);
    expect(texts('Siehe <https://docs.example/?q=1>.')).toEqual([]);
    expect(texts('Siehe www.docs.example/?q. Fertig.')).toEqual([]);
    // A "?" after the address is no part of it (GFM).
    expect(texts('Kennst du https://docs.example?')).toEqual(['Kennst du https://docs.example?']);
  });

  it('turns escapes and entities into their characters', () => {
    expect(texts('Ist \\*das\\* so gemeint?')).toEqual(['Ist *das* so gemeint?']);
    expect(texts('Passt Q&amp;A so? Und &#8222;dies&#8220;?')).toEqual(['Passt Q&A so?', 'Und „dies“?']);
    // Windows paths keep their backslashes (as the transcript shows them).
    expect(texts('Liegt sie in C:\\Users\\Max\\.config?')).toEqual(['Liegt sie in C:\\Users\\Max\\.config?']);
  });

  it('splits at hard breaks, not at soft ones', () => {
    expect(texts('Erledigt  \nSoll ich weiter')).toEqual([]);
    expect(texts('Erster Teil  \nzweiter Teil?')).toEqual(['zweiter Teil?']);
    expect(texts('Erster Teil\\\nzweiter Teil?')).toEqual(['zweiter Teil?']);
    expect(texts('Erster Teil<br>zweiter Teil?')).toEqual(['zweiter Teil?']);
    expect(texts('Erster Teil\nzweiter Teil?')).toEqual(['Erster Teil zweiter Teil?']);
  });

  it('numbers the questions of an item in text order', () => {
    const found = detectTextQuestions('Eins? Zwei.\n\n- Drei?\n\n## Vier?');
    expect(found.map((question) => [question.ordinal, question.text])).toEqual([
      [1, 'Eins?'],
      [2, 'Drei?'],
      [3, 'Vier?'],
    ]);
    expect(detectTextQuestions('')).toEqual([]);
    expect(detectTextQuestions('Nur ein Satz.')).toEqual([]);
  });
});

describe('detectTextQuestions: blocks (WP-159 §4.2)', () => {
  it('skips code blocks', () => {
    expect(texts('Vorher.\n\n```ts\nconst a = b ? c : d; // why?\n```\n\nNachher.')).toEqual([]);
    expect(texts('~~~\nwhat?\n~~~')).toEqual([]);
    expect(texts('Text:\n```\nwhat?\n```\nStimmt das?')).toEqual(['Stimmt das?']);
    expect(texts('    indented code?\n\nText.')).toEqual([]);
    expect(texts('- Punkt:\n\n  ```\n  code?\n  ```\n- Weiter?')).toEqual(['Weiter?']);
  });

  it('skips quotes, also lazy lines and quotes in list items', () => {
    expect(texts('> Soll ich?\n> Ja?')).toEqual([]);
    expect(texts('> Zitat\nnoch eine Zeile?')).toEqual([]);
    expect(texts('Text:\n> Zitiert?\n\nUnd du?')).toEqual(['Und du?']);
    expect(texts('- > zitiert?\n- eigen?')).toEqual(['eigen?']);
  });

  it('skips HTML blocks', () => {
    expect(texts('<details>\n<summary>Was ist das?</summary>\n</details>')).toEqual([]);
    expect(texts('<!-- Notiz? -->\n\nUnd jetzt?')).toEqual(['Und jetzt?']);
  });

  it('reads headings, list items, nested items and table cells as blocks of their own', () => {
    expect(brief('# Bericht\n\n## Wie geht es weiter?\n\nText.')).toEqual([
      { text: 'Wie geht es weiter?', kind: 'sentence', section: 'Bericht' },
    ]);
    const nested = detectTextQuestions(
      '## Stand\n\n- Server fertig\n  - Soll der Port bleiben?\n  - Logs sind fertig.\n- Web offen',
    );
    expect(nested).toEqual([
      {
        ordinal: 1,
        text: 'Soll der Port bleiben?',
        context: 'Soll der Port bleiben?',
        section: 'Stand',
        kind: 'sentence',
      },
    ]);
    const table = detectTextQuestions(
      '| Punkt | Frage |\n|---|---|\n| Port | Bleibt 4712? |\n| Name | `a|b?` passt |',
    );
    expect(table.map((question) => [question.text, question.context])).toEqual([
      ['Bleibt 4712?', 'Bleibt 4712?'],
    ]);
    // Two questions in one item, and an item continued on the next line.
    expect(texts('1. Soll ich A tun? Oder lieber B?\n2. Und\n   wann?')).toEqual([
      'Soll ich A tun?',
      'Oder lieber B?',
      'Und wann?',
    ]);
  });

  it('sets the section from setext headings and closes it at the next heading', () => {
    expect(brief('Plan\n====\n\nText?')).toEqual([{ text: 'Text?', kind: 'sentence', section: 'Plan' }]);
    expect(brief('# A\n### B\n## C?\n\nD?')).toEqual([
      { text: 'C?', kind: 'sentence', section: 'A' },
      { text: 'D?', kind: 'sentence', section: 'C?' },
    ]);
  });
});

describe('detectTextQuestions: question sections (WP-159 §4.6)', () => {
  it('counts every top-level item under a question heading, also without "?"', () => {
    expect(
      brief('Erledigt.\n\n## Fragen\n\n- Datenbank: Postgres oder SQLite\n- Zeitplan festlegen'),
    ).toEqual([
      { text: 'Datenbank: Postgres oder SQLite', kind: 'section', section: 'Fragen' },
      { text: 'Zeitplan festlegen', kind: 'section', section: 'Fragen' },
    ]);
    expect(texts('## Zu entscheiden\n1. Name des Pakets\n2. Port')).toEqual(['Name des Pakets', 'Port']);
    expect(texts('### Offen für dich:\n- Lizenz prüfen')).toEqual(['Lizenz prüfen']);
    expect(texts('## Open decisions\n- [ ] Pick a name')).toEqual(['Pick a name']);
    expect(texts('## 2. Rückfragen (bitte beantworten)\n- Logo')).toEqual(['Logo']);
    expect(texts('## Questions for you\n- The default port')).toEqual(['The default port']);
    expect(texts('### ❓ Offene Fragen:\n* Lizenz')).toEqual(['Lizenz']);
    expect(texts('## Zu entscheiden\n1) Soll X bleiben?\n2) Port')).toEqual(['Soll X bleiben?', 'Port']);
  });

  it('takes the question sentences of an entry instead of the whole entry', () => {
    expect(brief('## Offene Fragen\n- Port: Soll er bleiben? Ich würde ja sagen.\n- Name')).toEqual([
      { text: 'Port: Soll er bleiben?', kind: 'sentence', section: 'Offene Fragen' },
      { text: 'Name', kind: 'section', section: 'Offene Fragen' },
    ]);
    // A nested question stands for its item.
    expect(brief('## Fragen\n- Deployment\n  - Nach staging?')).toEqual([
      { text: 'Nach staging?', kind: 'sentence', section: 'Fragen' },
    ]);
  });

  it('gives a whole entry its first paragraph as text and its nested items as context', () => {
    const [entry] = detectTextQuestions(
      '## Offene Fragen\n- Datenbank\n  - Postgres: mehr Aufwand\n  - SQLite: einfacher',
    );
    expect(entry).toMatchObject({
      text: 'Datenbank',
      context: 'Datenbank Postgres: mehr Aufwand SQLite: einfacher',
      kind: 'section',
    });
  });

  it('counts paragraphs when the section has no list', () => {
    expect(texts('## Rückfragen\nBitte prüfe den Port.\n\nUnd den Namen.\n\n```\ncode\n```')).toEqual([
      'Bitte prüfe den Port.',
      'Und den Namen.',
    ]);
    // With a list, the lead-in paragraph does not count.
    expect(texts('## Fragen an dich\nBitte beantworte:\n- A\n- B')).toEqual(['A', 'B']);
  });

  it('ends the section at a heading of the same or a higher level, not at a lower one', () => {
    expect(texts('## Fragen\n- A\n## Weiter\n- B')).toEqual(['A']);
    expect(brief('## Fragen\n### Server\n- Port wählen')).toEqual([
      { text: 'Port wählen', kind: 'section', section: 'Server' },
    ]);
    expect(texts('Offene Fragen\n---\n- Port wählen')).toEqual(['Port wählen']);
  });

  it('does not count the bare "Entscheidungen"/"Decisions", other headings or empty entries', () => {
    expect(texts('## Entscheidungen\n- Wir nehmen Postgres')).toEqual([]);
    expect(texts('## Decisions\n- Postgres it is')).toEqual([]);
    expect(texts('## Getroffene Entscheidungen\n- Postgres')).toEqual([]);
    expect(texts('## Ergebnis\n- Port bleibt')).toEqual([]);
    expect(texts('## Offene Fragen\n- Keine.')).toEqual([]);
    expect(texts('## Open questions\n\nNone so far.')).toEqual([]);
    expect(texts('## Offene Fragen\nKeine offenen Fragen.')).toEqual([]);
  });

  it('takes a label line right before a list as the section of that list (no Markdown heading)', () => {
    // Seen live: Claude wrote "## Offen für dich" as a plain line.
    expect(brief('Soll ich weitermachen?\n\nOffen für dich\n\n- Einen Namen festlegen')).toEqual([
      { text: 'Soll ich weitermachen?', kind: 'sentence', section: null },
      { text: 'Einen Namen festlegen', kind: 'section', section: null },
    ]);
    // Bold, with a colon, the list right below; nested items stay context; it ends with the list.
    expect(
      texts(
        'Fertig.\n\n**Offene Fragen:**\n- Den Port festlegen\n  - 8080 oder 3000\n- Die Doku anpassen\n\nDanach.\n\n- Normal',
      ),
    ).toEqual(['Den Port festlegen', 'Die Doku anpassen']);
    expect(detectTextQuestions('**Open questions:**\n- Pick a port\n  - 8080 or 3000')[0]?.context).toBe(
      'Pick a port 8080 or 3000',
    );
  });

  it('does not take other lines as a label: a paragraph in between, other names, nested, longer text', () => {
    expect(texts('Offen für dich\n\nDas ist ein Absatz.\n\n- Liste danach')).toEqual([]);
    expect(texts('Entscheidungen:\n- Port 8080 genommen')).toEqual([]);
    expect(texts('- Punkt\n\n  Offen für dich\n\n  - nested')).toEqual([]);
    expect(texts('Hier sind die offenen Fragen\n- Port 8080 genommen')).toEqual([]);
    expect(texts('Offene Fragen\nund mehr\n\n- Port')).toEqual([]);
    expect(texts('Offene Fragen:\n- Keine.')).toEqual([]);
  });

  it('lists normalized names only', () => {
    expect(QUESTION_SECTION_NAMES.has('fragen')).toBe(true);
    expect(QUESTION_SECTION_NAMES.has('entscheidungen')).toBe(false);
    expect(QUESTION_SECTION_NAMES.has('decisions')).toBe(false);
  });
});

describe('detectTextQuestions: limits (WP-159 §4.7, §4.9)', () => {
  it('clips text, context and section', () => {
    const long = `${'Wort '.repeat(150)}fertig?`;
    const [question] = detectTextQuestions(`# ${'Kapitel '.repeat(30)}\n\n${long} ${'Satz. '.repeat(200)}`);
    expect(question?.text).toHaveLength(LIMITS.textQuestionChars);
    expect(question?.text.endsWith('…')).toBe(true);
    expect(question?.context).toHaveLength(LIMITS.textQuestionContextChars);
    expect(question?.section).toHaveLength(LIMITS.textQuestionSectionChars);
  });

  it('returns one more than a window keeps', () => {
    const many = Array.from({ length: 70 }, (_, index) => `- Frage ${String(index + 1)}?`).join('\n');
    const found = detectTextQuestions(many);
    expect(found).toHaveLength(LIMITS.textQuestionsMax + 1);
    expect(found.at(-1)?.ordinal).toBe(LIMITS.textQuestionsMax + 1);
  });
});

describe('normalizeTextQuestion (WP-159 §4.8)', () => {
  it('ignores case, whitespace and punctuation at the end', () => {
    expect(normalizeTextQuestion('  Soll ich  X\nprüfen?! ')).toBe('soll ich x prüfen');
    expect(normalizeTextQuestion('Soll ich „X“ prüfen?')).toBe('soll ich „x“ prüfen');
    expect(normalizeTextQuestion('Abschnitt (neu):')).toBe('abschnitt (neu');
  });
});

describe('mergeDetectedTextQuestions (WP-159 §4.8, §4.9)', () => {
  const question = (text: string, section: string | null, ordinal = 1): DetectedTextQuestion => ({
    ordinal,
    text,
    context: text,
    section,
    kind: 'sentence',
  });

  it('keeps the first occurrence of a duplicate and lists the other items', () => {
    const merged = mergeDetectedTextQuestions([
      { itemId: 'a', questions: [question('Soll ich X prüfen?', null), question('Und Y?', null, 2)] },
      { itemId: 'b', questions: [question('soll ich x  prüfen', null)] },
      { itemId: 'c', questions: [question('Soll ich X prüfen?', 'Offene Fragen')] },
      {
        itemId: 'd',
        questions: [question('Soll ich X prüfen?', null), question('Soll ich X prüfen?', null, 2)],
      },
    ]);
    expect(merged.truncated).toBe(false);
    expect(
      merged.questions.map(({ id, itemId, alsoIn, text, section }) => ({
        id,
        itemId,
        alsoIn,
        text,
        section,
      })),
    ).toEqual([
      {
        id: textQuestionIdOf('a', 1),
        itemId: 'a',
        alsoIn: ['b', 'd'],
        text: 'Soll ich X prüfen?',
        section: null,
      },
      { id: textQuestionIdOf('a', 2), itemId: 'a', alsoIn: [], text: 'Und Y?', section: null },
      // Another section: another question.
      {
        id: textQuestionIdOf('c', 1),
        itemId: 'c',
        alsoIn: [],
        text: 'Soll ich X prüfen?',
        section: 'Offene Fragen',
      },
    ]);
  });

  it('lists at most textQuestionAlsoInMax further items', () => {
    const perItem = Array.from({ length: 10 }, (_, index) => ({
      itemId: `i${String(index)}`,
      questions: [question('Passt das?', null)],
    }));
    const [first] = mergeDetectedTextQuestions(perItem).questions;
    expect(first?.alsoIn).toEqual(['i1', 'i2', 'i3', 'i4', 'i5']);
    expect(first?.alsoIn).toHaveLength(LIMITS.textQuestionAlsoInMax);
  });

  it('keeps at most textQuestionsMax entries in window order and says so', () => {
    const items = Array.from({ length: 6 }, (_, item) => ({
      itemId: `i${String(item)}`,
      questions: Array.from({ length: 10 }, (_, index) =>
        question(`F${String(item)}-${String(index)}?`, null, index + 1),
      ),
    }));
    const merged = mergeDetectedTextQuestions(items);
    expect(merged.truncated).toBe(true);
    expect(merged.questions).toHaveLength(LIMITS.textQuestionsMax);
    expect(merged.questions[0]?.text).toBe('F0-0?');
    expect(merged.questions.at(-1)?.text).toBe('F4-9?');
    // Exactly the limit: nothing cut.
    expect(mergeDetectedTextQuestions(items.slice(0, 5)).truncated).toBe(false);
  });

  it('reports an item that had more than a window keeps', () => {
    const many = detectTextQuestions(Array.from({ length: 60 }, (_, i) => `Frage ${String(i)}?`).join(' '));
    expect(mergeDetectedTextQuestions([{ itemId: 'a', questions: many }]).truncated).toBe(true);
    expect(mergeDetectedTextQuestions([]).questions).toEqual([]);
  });
});

describe('textQuestionWindow (WP-159 §4.1)', () => {
  const user = (id: string, order: number, p: Partial<UserMessageItem> = {}) =>
    sampleItems.userMessage({ id, order, ...p });
  const text = (id: string, order: number, p: Partial<AssistantTextItem> = {}) =>
    sampleItems.assistantText({ id, order, text: 'Soll ich?', ...p });
  const generated = new Set(['continue']);
  const isGenerated = (item: TranscriptItem) => generated.has(item.id);

  it('counts the finished main texts after the last own message', () => {
    const items: TranscriptItem[] = [
      text('before', 1),
      user('own', 2),
      text('t3', 3),
      sampleItems.toolCall({ id: 'tool', order: 4 }),
      text('subagent', 5, { parentToolUseId: 'toolu_x' }),
      text('local', 6, { localCommand: { command: '/cost', args: '' } }),
      text('synthetic', 7, { model: '<synthetic>' }),
      text('aborted', 8, { aborted: true }),
      // Neither a message from elsewhere nor one of Parallax' own prompts starts a new window.
      user('peer', 9, { origin: 'other', originKind: 'peer' }),
      user('continue', 10),
      text('t11', 11),
      text('streaming', 12, { streaming: true }),
    ];
    expect(textQuestionWindow(items, isGenerated)).toEqual({ afterOrder: 2, itemIds: ['t3', 't11'] });
  });

  it('starts a new window with the next own message (also via Remote Control)', () => {
    const items: TranscriptItem[] = [
      user('own', 1),
      text('t2', 2),
      user('remote', 3, { source: 'remote' }),
      text('t4', 4),
    ];
    expect(textQuestionWindow(items, isGenerated)).toEqual({ afterOrder: 3, itemIds: ['t4'] });
  });

  it('counts every text without an own message, sorted by order', () => {
    const items: TranscriptItem[] = [text('t5', 5), user('continue', 3), text('t2', 2)];
    expect(textQuestionWindow(items, isGenerated)).toEqual({ afterOrder: -1, itemIds: ['t2', 't5'] });
    expect(textQuestionWindow([], isGenerated)).toEqual({ afterOrder: -1, itemIds: [] });
  });

  it('asks isGenerated only about messages the user may have written', () => {
    const asked: string[] = [];
    textQuestionWindow(
      [
        user('peer', 1, { origin: 'other' }),
        user('own', 2),
        text('t3', 3),
        user('sub', 4, { parentToolUseId: 'x' }),
      ],
      (item) => {
        asked.push(item.id);
        return false;
      },
    );
    expect(asked).toEqual(['own']);
  });

  it('accepts transcript items structurally (no import of ./model)', () => {
    expectTypeOf<AssistantTextItem>().toExtend<TextQuestionWindowItem>();
    expectTypeOf<UserMessageItem>().toExtend<TextQuestionWindowItem>();
    expectTypeOf<TranscriptItem>().toExtend<TextQuestionWindowItem>();
    const minimal: TextQuestionWindowItem = { id: 'm', kind: 'system', order: 1, parentToolUseId: null };
    expect(textQuestionWindow([minimal], () => false).itemIds).toEqual([]);
  });
});
