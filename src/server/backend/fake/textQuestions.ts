/**
 * WP-159 (§5.2): `fake:rueckfragen` – a turn whose text holds "questions in text" in every place the
 * detection (`@shared/text-questions` §4) reads, and the places it must skip. Deterministic (the E2E
 * tests of WP-159 and the engine tests rely on the texts and the expected list below):
 *
 * 1. interim text before a tool call with a question (`FAKE_TEXT_QUESTIONS_INTERIM`),
 * 2. a tool call (`Glob`) with its result,
 * 3. the answer (`FAKE_TEXT_QUESTIONS_ANSWER`): a question in a paragraph, one in a list, a quoted
 *    question („…?“ – not counted), a `>` quote and a code block with "?" (not counted), the interim
 *    question again (one entry, both places marked) and the section „Offen für dich“ whose items
 *    count without "?".
 */
import type { FixtureEvent } from '../fixture';
import {
  events,
  streamedText,
  toolResultMessage,
  toolUseBlock,
  turnClose,
  turnOpen,
  type DslContext,
} from './dsl';
import type { Turn } from './turn';
import type { FakeScriptContext } from './types';

export const FAKE_TEXT_QUESTIONS_KEYWORD = 'fake:rueckfragen';

/** The question of the interim text (repeated in the answer). */
export const FAKE_TEXT_QUESTIONS_REPEATED = 'Soll ich zuerst die Konfiguration prüfen?';

export const FAKE_TEXT_QUESTIONS_INTERIM = `${FAKE_TEXT_QUESTIONS_REPEATED} Ich schaue mir dafür die Dateien an.`;

export const FAKE_TEXT_QUESTIONS_ANSWER = [
  'Ich habe die Konfiguration gelesen. Wie soll ich mit veralteten Einträgen umgehen? Ich kann sie löschen oder markieren.',
  '',
  '- Soll ich die Tests gleich mit anpassen?',
  '- Die Doku passe ich danach an.',
  '',
  'Das Werkzeug fragt vor dem Schreiben „Wirklich senden?“ und wartet.',
  '',
  '> Soll das zitiert bleiben?',
  '',
  '```sh',
  'read -p "Weiter?" answer',
  '```',
  '',
  `Wie oben gefragt. ${FAKE_TEXT_QUESTIONS_REPEATED}`,
  '',
  '## Offen für dich',
  '',
  '- Den Namen der neuen Option festlegen',
  '- Ob die Änderung in die nächste Version soll',
].join('\n');

/** The list the detection makes of this turn, in number order (text, heading, kind). */
export const FAKE_TEXT_QUESTIONS_EXPECTED = [
  { text: FAKE_TEXT_QUESTIONS_REPEATED, section: null, kind: 'sentence' },
  { text: 'Wie soll ich mit veralteten Einträgen umgehen?', section: null, kind: 'sentence' },
  { text: 'Soll ich die Tests gleich mit anpassen?', section: null, kind: 'sentence' },
  { text: 'Den Namen der neuen Option festlegen', section: 'Offen für dich', kind: 'section' },
  { text: 'Ob die Änderung in die nächste Version soll', section: 'Offen für dich', kind: 'section' },
] as const;

const GLOB_RESULT = 'package.json\nsettings.json';

export async function textQuestions(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const parts: FixtureEvent[][] = [
    turnOpen(c, turn.prompt),
    streamedText(c, FAKE_TEXT_QUESTIONS_INTERIM),
    toolUseBlock(c, 'Glob', { pattern: '**/*.json' }, { toolUseId }),
    toolResultMessage(c, toolUseId, GLOB_RESULT),
    streamedText(c, FAKE_TEXT_QUESTIONS_ANSWER),
    turnClose(c, turn.prompt, { result: { result: FAKE_TEXT_QUESTIONS_ANSWER } }),
  ];
  await ctx.play(events(...parts));
}
