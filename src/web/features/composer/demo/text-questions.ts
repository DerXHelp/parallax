import type { HostState } from '@shared/model';
import { sampleItems, sampleTextQuestion, sampleUuid } from '@shared/samples';
import { openTextQuestionCount, textQuestionIdOf, type TextQuestion } from '@shared/text-questions';
import { demoHostState, type DemoData } from '../../decisions/lib/demo-data';

/**
 * Playground only (WP-159): "Questions in text" in a demo session – Claude's answer as an assistant
 * text (so a focused answer field scrolls the transcript to it) and the entries in several states.
 */

export const DEMO_TEXT_ITEM = 'it_demo_text_questions';

const ANSWER = [
  'I checked the walk-through and the sidebar. Before I go on:',
  '',
  '1. Should finished, unread sessions be included? Otherwise only the waiting ones count.',
  '2. Missed appointment: catch up or skip?',
  '',
  'The order follows the waiting time. Where do you plan the release?',
  '',
  '## Open for you',
  '',
  '- Limit reached: postpone until the reset',
].join('\n');

interface Spec {
  text: string;
  context: string;
  section: string | null;
  kind?: TextQuestion['kind'];
}

const SPECS: readonly Spec[] = [
  {
    text: 'Should finished, unread sessions be included?',
    context: 'Should finished, unread sessions be included? Otherwise only the waiting ones count.',
    section: null,
  },
  { text: 'Missed appointment: catch up or skip?', context: '', section: null },
  {
    text: 'Where do you plan the release?',
    context: 'The order follows the waiting time. Where do you plan the release?',
    section: null,
  },
  {
    text: 'Limit reached: postpone until the reset',
    context: '',
    section: 'Open for you',
    kind: 'section',
  },
];

function entry(index: number, spec: Spec, p: Partial<TextQuestion> = {}): TextQuestion {
  return sampleTextQuestion({
    id: textQuestionIdOf(DEMO_TEXT_ITEM, index + 1),
    number: index + 1,
    itemId: DEMO_TEXT_ITEM,
    text: spec.text,
    context: spec.context,
    section: spec.section,
    kind: spec.kind ?? 'sentence',
    ...p,
  });
}

export type DemoTextQuestionState = 'fresh' | 'answered' | 'queued' | 'many';

/** The entries of one demo state. */
export function demoTextQuestions(state: DemoTextQuestionState): TextQuestion[] {
  const fresh = SPECS.map((spec, index) => entry(index, spec));
  switch (state) {
    case 'fresh':
      return fresh;
    case 'answered':
      return [
        ...fresh.map((question, index) =>
          index === 0 ? { ...question, answer: 'Yes, but after the waiting ones.' } : question,
        ),
        sampleTextQuestion({
          id: 'qp_00000000000000000000000000000001',
          number: 5,
          source: 'passage',
          kind: 'passage',
          itemId: DEMO_TEXT_ITEM,
          text: 'The order follows the waiting time.',
          context: '',
          section: null,
          quote: { quote: 'The order follows the waiting time.', prefix: '', suffix: '' },
          answer: 'Fine, keep it that way.',
        }),
      ];
    case 'queued':
      return fresh.map((question, index) =>
        index < 2 ? { ...question, answer: 'Your call', pendingPrompt: sampleUuid(0x159) } : question,
      );
    case 'many':
      return Array.from({ length: 50 }, (_, index) =>
        entry(index, {
          text: `Question number ${String(index + 1)} of a long answer – keep it?`,
          context: '',
          section: index < 25 ? null : 'Questions',
        }),
      );
  }
}

/** The demo host with "Questions in text" (`HostState.features.textQuestions`). */
export function textQuestionsHostState(): HostState {
  const base = demoHostState();
  return { ...base, features: { ...base.features, textQuestions: true } };
}

/** Claude's answer in the transcript plus the entries (detail, summary status) of every demo session. */
export function withTextQuestions(data: DemoData, questions: readonly TextQuestion[]): DemoData {
  return {
    ...data,
    sessions: data.sessions.map((session) => ({
      ...session,
      items: [
        ...session.items,
        sampleItems.assistantText({
          id: DEMO_TEXT_ITEM,
          order: (session.items.at(-1)?.order ?? 0) + 1,
          text: ANSWER,
        }),
      ],
      detail: { ...session.detail, textQuestions: [...questions] },
    })),
    summaries: data.summaries.map((summary) => ({
      ...summary,
      status: { ...summary.status, openTextQuestions: openTextQuestionCount(questions) },
    })),
  };
}
