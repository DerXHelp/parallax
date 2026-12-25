import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { TranscriptItem } from '@shared/model';
import {
  sampleDetail,
  sampleHostState,
  sampleId,
  sampleItems,
  sampleSessionSnapshot,
  sampleSettings,
  sampleSummary,
  sampleTextQuestion,
  sampleTime,
} from '@shared/samples';
import { detectTextQuestions, textQuestionIdOf, type TextQuestion } from '@shared/text-questions';
import type { TextQuestionMark } from '@web/lib/text-question-marks';
import type { RunningScenario } from '@web/playground/PlaygroundScenario';
import { requestShell } from '@web/shell/requests';
import { FeatureSlotsProvider, type FeatureSlots, type FileLinkSlotProps } from '@web/shell/slots';
import { registerTextQuestionFocusHandler } from '@web/shell/text-question-focus';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { Markdown } from './markdown/Markdown';
import { resetExpansion } from './state/expansion';
import { installResizeObserver, installScrollEvents, startTranscriptScenario } from './testing';
import { TranscriptView } from './TranscriptView';

/**
 * WP-159c (§3.4, §5.4) – "questions in text" in the transcript: every question the detection finds
 * gets a mark when rendered by the real Markdown renderer (entities, escapes, autolinks, Windows
 * paths, emphasis, links, lists, tables …); in the transcript the marks follow the server's list
 * (`alsoIn`, answered, dismissed), the number focuses the card's answer field and never becomes text;
 * a selection in Claude's text of the current window can be answered ("Answer (C)"); the
 * walk-through's request focuses "Since you were last here". Hosts without the feature show nothing.
 */

vi.setConfig({ testTimeout: 60_000 });

beforeAll(async () => {
  await import('./markdown/MarkdownRenderer');
}, 180_000);

/** The first render suspends once on the lazy renderer. */
const LAZY = { timeout: 15_000 };

const ENTRY = sampleId('en', 159);
const KEY = makeSessionKey(LOCAL_HOST_ID, ENTRY);
const ITEM = 'it_fixture';

let running: RunningScenario | null = null;
let restoreResizeObserver: (() => void) | null = null;
let restoreScrollEvents: (() => void) | null = null;
const cleanups: (() => void)[] = [];

beforeEach(() => {
  restoreResizeObserver = installResizeObserver({ viewport: 2000, item: 40 });
  restoreScrollEvents = installScrollEvents();
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  window.getSelection()?.removeAllRanges();
  running?.stop();
  running = null;
  resetClientStore();
  resetExpansion();
  restoreResizeObserver?.();
  restoreScrollEvents?.();
});

/** The marks `detectTextQuestions` gives for a text, as the transcript would draw them. */
function detectedMarks(text: string): TextQuestionMark[] {
  return detectTextQuestions(text).map((question) => ({
    id: textQuestionIdOf(ITEM, question.ordinal),
    number: question.ordinal,
    source: 'detected',
    text: question.text,
    prefix: '',
    suffix: '',
    answered: false,
  }));
}

/** The text of every piece of one mark, whitespace normalized. */
function markedText(container: HTMLElement, id: string): string {
  return [...container.querySelectorAll<HTMLElement>(`mark[data-text-question-id="${id}"]`)]
    .map((element) => element.textContent)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

const LONG_QUESTION = `Soll ich ${'wirklich '.repeat(70)}weitermachen?`;

const FIXTURES: readonly (readonly [string, string])[] = [
  ['entities', 'Soll ich A &amp; B mergen? Bleibt &quot;C&quot; drin?\n\nGeht das&nbsp;so?'],
  ['escapes', 'Ist \\*das\\* gewollt? Und \\[das\\] auch?'],
  ['autolinks', 'Passt <https://example.com/a?b=1> für dich? Gilt https://example.com/x?y=2 noch?'],
  ['windows paths', 'Soll ich C:\\Users\\Max\\.claude\\x.md löschen? Oder D:\\work\\_out\\ behalten?'],
  ['emphasis', 'Ist das **wirklich** so? **Soll ich weitermachen?** Ist _das_ ~~falsch~~ richtig?'],
  ['links', 'Hast du [die Doku](https://example.com/docs) gelesen? Siehe [lokal](README.md), passt das?'],
  ['inline code', 'Soll ich `pnpm test` laufen lassen? Und `a?b` als Wert nehmen?'],
  [
    'lists',
    '- Erster Punkt?\n- Zweiter Punkt\n  - Unterpunkt?\n\n1. Passt A?\n2. Passt B?\n\n- [ ] Soll ich X?',
  ],
  ['table', '| Frage | Status |\n|---|---|\n| Passt das? | offen |\n| Und **das**? | `x?` |'],
  [
    'section',
    '## Offen für dich\n\n- Vorlage auch englisch\n- Termin verschieben\n  - nachholen\n  - auslassen',
  ],
  ['heading and breaks', '## Was nun?\n\nErste Zeile  \nZweite Frage?\nweiter im Satz? Ja.'],
  [
    'code and quotes',
    'Normal?\n\n```\nnicht im Code?\n```\n\n> Nicht im Zitat?\n\nSagt „Wirklich senden?“ der Dialog? Ok.',
  ],
  ['long', `Vorher. ${LONG_QUESTION} Nachher.`],
];

describe('marks through the Markdown renderer (render test, §5.4)', () => {
  it.each(FIXTURES)('every detected question gets a mark: %s', async (_name, text) => {
    const marks = detectedMarks(text);
    expect(marks.length).toBeGreaterThan(0);
    const plain = render(<Markdown text={text} />);
    await waitFor(() => {
      expect(plain.container.querySelector('[data-slot="markdown"] > div.whitespace-pre-wrap')).toBeNull();
    }, LAZY);
    const expectedText = plain.container.textContent;
    plain.unmount();

    const { container } = render(<Markdown text={text} textQuestions={marks} />);
    await waitFor(() => {
      expect(container.querySelectorAll('mark[data-text-question-id]').length).toBeGreaterThan(0);
    }, LAZY);
    for (const mark of marks) {
      expect(container.querySelector(`mark[data-text-question-id="${mark.id}"]`), mark.text).not.toBeNull();
      const button = container.querySelector<HTMLElement>(`button[data-text-question-id="${mark.id}"]`);
      expect(button?.getAttribute('aria-label')).toBe(`Answer question in text ${String(mark.number)}`);
      expect(button?.dataset.number).toBe(String(mark.number));
      expect(button?.textContent).toBe('');
      if (!mark.text.endsWith('…')) expect(markedText(container, mark.id)).toBe(mark.text);
      else expect(markedText(container, mark.id)).toBe(LONG_QUESTION);
    }
    // The numbers are no text: the rendered text stays exactly as without marks.
    expect(container.textContent).toBe(expectedText);
  });

  it('a Windows path in a question stays one file link inside the mark (file references run first)', async () => {
    const text = 'Soll ich C:\\Users\\Max\\.claude\\plans\\x.md löschen?';
    const sessionKey = makeSessionKey(LOCAL_HOST_ID, ENTRY);
    updateHost(clientStore, LOCAL_HOST_ID, () => ({
      summaries: { [ENTRY]: sampleSummary({ entryId: ENTRY }) },
    }));
    function ProbeFileLink({ path, children }: FileLinkSlotProps) {
      return (
        <span data-testid="file-link" data-path={path}>
          {children ?? path}
        </span>
      );
    }
    const slots: Partial<FeatureSlots> = { FileLink: ProbeFileLink };
    const { container } = render(
      <FeatureSlotsProvider slots={slots}>
        <Markdown text={text} sessionKey={sessionKey} textQuestions={detectedMarks(text)} />
      </FeatureSlotsProvider>,
    );
    const link = await screen.findByTestId('file-link', {}, LAZY);
    expect(link.textContent).toBe('C:\\Users\\Max\\.claude\\plans\\x.md');
    expect(link.closest('mark')).not.toBeNull();
    expect(markedText(container, textQuestionIdOf(ITEM, 1))).toBe(text);
  });
});

// ---- In the transcript ----

const USER_2 = 'u2';
const OLD = 'a0';
const FIRST = 'a1';
const LAST = 'a2';

function prompt(id: string, order: number, text: string): TranscriptItem {
  return sampleItems.userMessage({ id, order, at: sampleTime(order), text: { text, truncated: null } });
}

function answer(id: string, order: number, text: string): TranscriptItem {
  return sampleItems.assistantText({ id, order, at: sampleTime(order), messageId: `msg_${id}`, text });
}

function items(): TranscriptItem[] {
  return [
    prompt('u1', 1, 'Start.'),
    answer(OLD, 2, 'Alte Antwort. Alte Frage?'),
    prompt(USER_2, 3, 'Weiter.'),
    answer(FIRST, 4, 'Zwischenstand. Soll ich X prüfen?'),
    answer(
      LAST,
      5,
      'Fertig. Soll ich X prüfen? Und was ist mit Y? Ist das klar?\n\nSag mir, ob die Vorlage passt.',
    ),
    sampleItems.turnResult({ id: 'r1', order: 6, at: sampleTime(6) }),
  ];
}

function questions(): TextQuestion[] {
  return [
    sampleTextQuestion({
      id: textQuestionIdOf(FIRST, 1),
      number: 1,
      itemId: FIRST,
      alsoIn: [LAST],
      text: 'Soll ich X prüfen?',
    }),
    sampleTextQuestion({
      id: textQuestionIdOf(LAST, 2),
      number: 2,
      itemId: LAST,
      text: 'Und was ist mit Y?',
      answer: 'Später.',
    }),
    sampleTextQuestion({
      id: textQuestionIdOf(LAST, 3),
      number: 3,
      itemId: LAST,
      text: 'Ist das klar?',
      dismissed: true,
    }),
  ];
}

function start(
  options: { feature?: boolean; detection?: boolean; lastSeenAt?: string | null; list?: TextQuestion[] } = {},
): RunningScenario {
  const scenario = startTranscriptScenario([
    {
      snapshot: sampleSessionSnapshot({
        entryId: ENTRY,
        seq: 0,
        items: items(),
        detail: sampleDetail({ entryId: ENTRY }),
      }),
      summary: sampleSummary({ entryId: ENTRY, lastSeenAt: options.lastSeenAt ?? null }),
    },
  ]);
  running = scenario;
  const state = sampleHostState();
  scenario.host.setHostState({
    ...state,
    features: { ...state.features, textQuestions: options.feature ?? true },
    settings: { ...sampleSettings(), textQuestionDetection: options.detection ?? true },
  });
  scenario.host.setTextQuestions(ENTRY, options.list ?? questions());
  return scenario;
}

function row(itemId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-item-kind="assistant_text"][data-item-id="${itemId}"]`,
  );
  if (element === null) throw new Error(`no row ${itemId}`);
  return element;
}

function textOf(itemId: string): HTMLElement {
  const element = row(itemId).querySelector<HTMLElement>('[data-slot="markdown"]');
  if (element === null) throw new Error(`no text ${itemId}`);
  return element;
}

/** Selects `phrase` inside the rendered text of an item (one text node) and releases the pointer. */
function select(itemId: string, phrase: string): void {
  const root = textOf(itemId);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(phrase) ?? -1;
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + phrase.length);
    act(() => {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
    fireEvent.pointerUp(node.parentElement ?? root);
    return;
  }
  throw new Error(`no text "${phrase}" in ${itemId}`);
}

function addPassageCommands() {
  return running?.host.commands.filter((cmd) => cmd.name === 'textQuestions.addPassage') ?? [];
}

describe('marks in the transcript', () => {
  it('follow the list: alsoIn marks both places, answered with a check, dismissed none', async () => {
    start();
    render(<TranscriptView sessionKey={KEY} />);
    await waitFor(() => {
      expect(row(LAST).querySelectorAll('mark[data-text-question-id]')).toHaveLength(2);
    }, LAZY);
    const first = within(row(FIRST)).getByRole('button', { name: 'Answer question in text 1' });
    expect(first.getAttribute('title')).toBe('Detected by Parallax');
    expect(within(row(LAST)).getByRole('button', { name: 'Answer question in text 1' })).toBeTruthy();
    const answered = within(row(LAST)).getByRole('button', {
      name: 'Question in text 2 – answered, edit the answer',
    });
    expect(answered.dataset.answered).toBe('true');
    expect(answered.querySelector('svg')).not.toBeNull();
    expect(row(LAST).querySelector(`[data-text-question-id="${textQuestionIdOf(LAST, 3)}"]`)).toBeNull();
    // The numbers are no text of the item.
    expect(textOf(FIRST).textContent).toBe('Zwischenstand. Soll ich X prüfen?');
  });

  it('a click on the number focuses the answer field of that question (card handler)', async () => {
    start();
    const focused: (string | null)[] = [];
    cleanups.push(
      registerTextQuestionFocusHandler(KEY, (id) => {
        focused.push(id);
        return true;
      }),
    );
    render(<TranscriptView sessionKey={KEY} />);
    const button = await within(document.body).findByRole(
      'button',
      { name: 'Question in text 2 – answered, edit the answer' },
      LAZY,
    );
    await userEvent.setup().click(button);
    expect(focused).toEqual([textQuestionIdOf(LAST, 2)]);
  });

  it('the card shows a question: its mark comes into view and is outlined, not the row (WP-166)', async () => {
    start();
    render(<TranscriptView sessionKey={KEY} />);
    await waitFor(() => {
      expect(row(LAST).querySelectorAll('mark[data-text-question-id]')).toHaveLength(2);
    }, LAZY);
    const id = textQuestionIdOf(LAST, 2);
    const mark = row(LAST).querySelector<HTMLElement>(`mark[data-text-question-id="${id}"]`);
    if (mark === null) throw new Error('no mark');
    const scrolled = vi.spyOn(mark, 'scrollIntoView').mockImplementation(() => undefined);
    act(() => {
      requestShell({
        kind: 'revealItem',
        sessionKey: KEY,
        conversationId: null,
        itemId: LAST,
        textQuestionId: id,
      });
    });
    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
    expect(document.querySelectorAll('mark[data-shown]')).toHaveLength(1);
    expect(mark.dataset.shown).toBe('');
    expect(document.querySelector('[data-row][data-revealed]')).toBeNull();
    await waitFor(
      () => {
        expect(mark.dataset.shown).toBeUndefined();
      },
      { timeout: 3000 },
    );
  });

  it('a question without a mark: its row is marked, a row in view is not scrolled (WP-167)', async () => {
    start();
    render(<TranscriptView sessionKey={KEY} />);
    await waitFor(() => {
      expect(row(LAST).querySelectorAll('mark[data-text-question-id]')).toHaveLength(2);
    }, LAZY);
    const list = document.querySelector('[data-slot="transcript"] [role="region"]');
    if (list === null) throw new Error('no list');
    const offset = list.scrollTop;
    act(() => {
      requestShell({
        kind: 'revealItem',
        sessionKey: KEY,
        conversationId: null,
        itemId: LAST,
        textQuestionId: textQuestionIdOf(LAST, 99),
      });
    });
    await waitFor(() => {
      expect(document.querySelector('[data-row][data-revealed]')?.contains(row(LAST))).toBe(true);
    });
    expect(list.scrollTop).toBe(offset);
    await waitFor(
      () => {
        expect(document.querySelector('[data-row][data-revealed]')).toBeNull();
      },
      { timeout: 4000 },
    );
  });

  it('a changed list redraws the marks; nothing for a host without the feature or with detection off', async () => {
    const scenario = start();
    const view = render(<TranscriptView sessionKey={KEY} />);
    await waitFor(() => {
      expect(row(FIRST).querySelector('mark')).not.toBeNull();
    }, LAZY);
    act(() => {
      scenario.host.setTextQuestions(
        ENTRY,
        questions().map((question) => (question.number === 1 ? { ...question, dismissed: true } : question)),
      );
    });
    await waitFor(() => {
      expect(row(FIRST).querySelector('mark')).toBeNull();
    });
    view.unmount();
    running?.stop();
    resetClientStore();

    for (const options of [{ feature: false }, { detection: false }]) {
      start(options);
      const other = render(<TranscriptView sessionKey={KEY} />);
      expect(await screen.findByText('Zwischenstand. Soll ich X prüfen?', {}, LAZY)).toBeTruthy();
      expect(document.querySelector('mark[data-text-question-id]')).toBeNull();
      expect(document.querySelector('[data-passage]')).toBeNull();
      other.unmount();
      running?.stop();
      resetClientStore();
    }
  });
});

describe('answering a passage (§3.4)', () => {
  it('a selection in the current window offers "Answer (C)"; the button adds the passage and focuses it', async () => {
    start();
    const focused: (string | null)[] = [];
    cleanups.push(
      registerTextQuestionFocusHandler(KEY, (id) => {
        focused.push(id);
        return true;
      }),
    );
    render(<TranscriptView sessionKey={KEY} />);
    await screen.findByText(/Sag mir, ob die Vorlage passt/, {}, LAZY);
    expect(row(LAST).dataset.passage).toBe('');
    expect(row(OLD).dataset.passage).toBeUndefined();
    select(LAST, 'die Vorlage passt');
    const toolbar = await screen.findByRole('toolbar', { name: 'Answer this passage' });
    await userEvent.setup().click(within(toolbar).getByRole('button', { name: /Answer/ }));
    await waitFor(() => {
      expect(addPassageCommands()).toHaveLength(1);
    });
    const [command] = addPassageCommands();
    expect(command).toMatchObject({ entryId: ENTRY, itemId: LAST, answer: '' });
    expect(command?.quote.quote).toBe('die Vorlage passt');
    expect(command?.quote.prefix.endsWith('Sag mir, ob ')).toBe(true);
    expect(command?.quote.suffix).toBe('.');
    expect(screen.queryByRole('toolbar', { name: 'Answer this passage' })).toBeNull();
    await waitFor(() => {
      expect(focused).toEqual([sampleId('qp', 1)]);
    });
    // The new passage is marked in the text, with its own number.
    await waitFor(() => {
      expect(within(row(LAST)).getByRole('button', { name: 'Answer passage 4' }).getAttribute('title')).toBe(
        'Marked by you',
      );
    });
  });

  it('key C answers the selection; text outside the window offers nothing', async () => {
    start();
    render(<TranscriptView sessionKey={KEY} />);
    await screen.findByText(/Alte Antwort/, {}, LAZY);
    select(OLD, 'Alte Frage');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByRole('toolbar', { name: 'Answer this passage' })).toBeNull();
    select(FIRST, 'Zwischenstand');
    await screen.findByRole('toolbar', { name: 'Answer this passage' });
    fireEvent.keyDown(document.body, { key: 'c' });
    // Under the load of the full run the answer takes longer than waitFor's default second.
    await waitFor(() => {
      expect(addPassageCommands().map((cmd) => [cmd.itemId, cmd.quote.quote])).toEqual([
        [FIRST, 'Zwischenstand'],
      ]);
    }, LAZY);
  });

  it('is disabled once the session holds as many passages as the server takes', async () => {
    const passages = Array.from({ length: LIMITS.textQuestionPassagesMax }, (_, index) =>
      sampleTextQuestion({
        id: sampleId('qp', index + 10),
        number: index + 10,
        source: 'passage',
        kind: 'passage',
        itemId: LAST,
        text: 'nowhere',
        quote: { quote: 'nowhere', prefix: '', suffix: '' },
      }),
    );
    start({ list: [...questions(), ...passages] });
    render(<TranscriptView sessionKey={KEY} />);
    await screen.findByText(/Sag mir, ob die Vorlage passt/, {}, LAZY);
    select(LAST, 'Vorlage');
    const toolbar = await screen.findByRole('toolbar', { name: 'Answer this passage' });
    const button = within(toolbar).getByRole('button', { name: /Answer/ });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('title')).toBe(`At most ${String(LIMITS.textQuestionPassagesMax)} passages`);
  });
});

describe('walk-through: "Since you were last here" (request transcript.revealSinceLastVisit)', () => {
  const SEEN = sampleTime(2);

  function reveal(sessionKey = KEY): boolean {
    let taken = false;
    act(() => {
      taken = requestShell({ kind: 'transcript.revealSinceLastVisit', sessionKey });
    });
    return taken;
  }

  it('focuses the jump of the card – also after it was closed – and only for its own session', async () => {
    start({ lastSeenAt: SEEN });
    render(<TranscriptView sessionKey={KEY} />);
    const card = await screen.findByRole('region', { name: 'Since you were last here' }, LAZY);
    expect(reveal(makeSessionKey(LOCAL_HOST_ID, sampleId('en', 1)))).toBe(false);
    expect(reveal()).toBe(true);
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(card).getByRole('button', { name: 'To the first new message' }),
      );
    });
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Close the summary' }));
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).toBeNull();
    expect(reveal()).toBe(true);
    const again = await screen.findByRole('region', { name: 'Since you were last here' });
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(again).getByRole('button', { name: 'To the first new message' }),
      );
    });
  });

  it('a request while the view loads is carried out once it is there; without a card the list gets the focus', async () => {
    start({ lastSeenAt: SEEN });
    const view = render(<TranscriptView sessionKey={KEY} />);
    expect(reveal()).toBe(true);
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('data-action')).toBe('since-jump');
    }, LAZY);
    view.unmount();
    running?.stop();
    resetClientStore();

    start({ lastSeenAt: null });
    render(<TranscriptView sessionKey={KEY} />);
    await screen.findByText('Weiter.', {}, LAZY);
    expect(reveal()).toBe(true);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Transcript' }));
    });
  });
});
