import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleDecisions } from '@shared/samples';
import { resetClientStore } from '@web/state/store';
import { QuestionCard } from './components/QuestionCard';
import { DecisionBar } from './DecisionBar';
import { renderWithHost, type Harness } from './lib/testing';
import { resetDecisionBarState } from './state/bar-store';

// UI tests with many key strokes: 2.5–6 s in a full `pnpm test`, up to 21 s when several runs load
// the machine (docs/wp/FLAKES.md). A timed-out test keeps typing into the next one, so keep a margin.
vi.setConfig({ testTimeout: 60_000 });

let harness: Harness | null = null;

afterEach(() => {
  harness?.stop();
  harness = null;
  resetClientStore();
  resetDecisionBarState();
  localStorage.clear();
});

/**
 * The demo question decision has two questions: "Format" (single select, three options, previews on
 * two of them, the first labelled "JSON files (Recommended)") and "Checks" (multi select).
 */
function start(): Harness {
  harness = renderWithHost((key) => <DecisionBar sessionKey={key('question')} />, { entries: ['question'] });
  return harness;
}

type User = ReturnType<typeof userEvent.setup>;

/** Several questions are tabs: only the active question is in the DOM. */
async function openTab(user: User, name: RegExp): Promise<void> {
  await user.click(screen.getByRole('tab', { name }));
}

const answerButton = () => screen.getByRole('button', { name: 'Answer' });

describe('QuestionCard (AskUserQuestion, F.5)', () => {
  it('"Answer" waits for every question; once the shown one is answered, "Next" leads to the open one', async () => {
    const h = start();
    const user = userEvent.setup();
    expect((await screen.findByRole('button', { name: 'Answer' })).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull();
    expect(screen.getByText('0 of 2 answered')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'JSON files' }));
    // The shown question is answered, "Checks" is open: the main button leads there.
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Next: Checks' }));
    const checks = screen.getByRole('tab', { name: /^Checks/ });
    expect(checks.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(checks);
    expect(answerButton().hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: 'Typecheck' }));
    expect(answerButton().hasAttribute('disabled')).toBe(false);
    expect(screen.getByText('2 of 2 answered')).toBeTruthy();
    expect(h.commands('decision.respond')).toEqual([]);
  });

  it('sends the contract format: exact labels (with "(Recommended)"), other text and notes', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'JSON files' }));
    await user.click(screen.getByRole('button', { name: 'Note for Claude' }));
    const note = screen.getByRole('textbox', { name: 'Note for Claude (optional)' });
    expect(document.activeElement).toBe(note);
    await user.type(note, 'Keep it readable');
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Typecheck' }));
    await user.click(screen.getByRole('checkbox', { name: 'Tests' }));
    await user.type(screen.getByRole('textbox', { name: 'Other' }), 'prettier');
    await user.click(answerButton());
    expect(h.commands('decision.respond').map((cmd) => cmd.response)).toEqual([
      {
        kind: 'question',
        response: {
          behavior: 'answer',
          answers: [
            {
              question: 'Which storage format should the registry use?',
              selected: ['JSON files (Recommended)'],
              otherText: null,
              notes: 'Keep it readable',
            },
            {
              question: 'Which checks should run before every commit?',
              selected: ['Typecheck', 'Tests'],
              otherText: 'prettier',
              notes: null,
            },
          ],
        },
      },
    ]);
    await waitFor(() => {
      expect(document.querySelector('[data-decision-id]')).toBeNull();
    });
  });

  it('shows "(Recommended)" as a badge: the option is named by its label alone', async () => {
    start();
    const json = await screen.findByRole('radio', { name: 'JSON files' });
    expect(json.textContent).toContain('Recommended');
    expect(json.getAttribute('aria-describedby')).toContain('-rec');
    expect(screen.queryByText('JSON files (Recommended)')).toBeNull();
  });

  it('several questions are tabs: header, current answer and state; one question at a time', async () => {
    start();
    const user = userEvent.setup();
    expect(await screen.findByRole('tablist', { name: 'Questions' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Format (not answered yet)',
      'Checks (not answered yet)',
    ]);
    expect(screen.getByRole('tab', { name: /^Format/ }).textContent).toBe('Formatopen');
    expect(screen.getByText('Which storage format should the registry use?')).toBeTruthy();
    expect(screen.queryByText('Which checks should run before every commit?')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'JSON files' }));
    const format = screen.getByRole('tab', { name: 'Format (answered: JSON files)' });
    expect(format.dataset.answered).toBe('true');
    expect(format.textContent).toBe('FormatJSON files');
    expect(screen.getByRole('tab', { name: 'Checks (not answered yet)' }).dataset.answered).toBe('false');
    await openTab(user, /^Checks/);
    expect(screen.getByText('Which checks should run before every commit?')).toBeTruthy();
    expect(screen.queryByText('Which storage format should the registry use?')).toBeNull();
    // A multi-select answer: the first two and how many more.
    await user.click(screen.getByRole('checkbox', { name: 'Typecheck' }));
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await user.type(screen.getByRole('textbox', { name: 'Other' }), 'knip');
    const checks = screen.getByRole('tab', { name: 'Checks (answered: Typecheck, Lint, knip)' });
    expect(checks.textContent).toBe('ChecksTypecheck, Lint +1');
  });

  it('switching tabs keeps every draft and an open note', async () => {
    start();
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Other' }), 'YAML');
    await user.click(screen.getByRole('button', { name: 'Note for Claude' }));
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await openTab(user, /^Format/);
    expect(screen.getByRole('textbox', { name: 'Other' })).toHaveProperty('value', 'YAML');
    expect(screen.getByRole('textbox', { name: 'Note for Claude (optional)' })).toHaveProperty('value', '');
    expect(screen.getByRole('radio', { name: 'Other' }).getAttribute('aria-checked')).toBe('true');
    await openTab(user, /^Checks/);
    expect(screen.getByRole('checkbox', { name: 'Lint' }).getAttribute('aria-checked')).toBe('true');
  });

  it('the note is folded behind "Note for Claude"; × clears and folds it again', async () => {
    const h = start();
    const user = userEvent.setup();
    expect(await screen.findByRole('button', { name: 'Note for Claude' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Note for Claude (optional)' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Note for Claude' }));
    await user.type(screen.getByRole('textbox', { name: 'Note for Claude (optional)' }), 'draft');
    await user.click(screen.getByRole('button', { name: 'Remove note' }));
    expect(screen.queryByRole('textbox', { name: 'Note for Claude (optional)' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'SQLite' }));
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await user.click(answerButton());
    expect(h.commands('decision.respond')[0]?.response).toMatchObject({
      response: { answers: [{ selected: ['SQLite'], notes: null }, { selected: ['Lint'] }] },
    });
  });

  it('"Next" and the tabs never answer; Mod+Enter on a tab does nothing', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'JSON files' }));
    await user.click(screen.getByRole('button', { name: 'Next: Checks' }));
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    expect(answerButton().hasAttribute('disabled')).toBe(false);
    // Complete, but the focus is on a tab: Mod+Enter there must not answer (card-shell).
    await openTab(user, /^Format/);
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /^Format/ }));
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Enter}');
    expect(h.commands('decision.respond')).toEqual([]);
  });

  it('a single question shows no tabs: its header is a badge in the title, no progress', async () => {
    const decision = sampleDecisions.question();
    harness = renderWithHost((key) => <QuestionCard sessionKey={key('question')} decision={decision} />, {
      entries: ['question'],
    });
    expect(await screen.findByText('Which color should the button be?')).toBeTruthy();
    expect(screen.getByText('Color')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByText(/answered$/)).toBeNull();
    expect(answerButton().hasAttribute('disabled')).toBe(true);
  });

  it('the preview column follows pointer and focus, else the chosen option, else the first', async () => {
    start();
    const user = userEvent.setup();
    expect(await screen.findByRole('region', { name: 'Preview: JSON files' })).toBeTruthy();
    expect(screen.getByTestId('markdown').textContent).toContain('schemaVersion');
    await user.hover(screen.getByRole('radio', { name: 'SQLite' }));
    expect(screen.getByRole('region', { name: 'Preview: SQLite' })).toBeTruthy();
    expect(screen.getByTestId('markdown').textContent).toContain('CREATE TABLE');
    await user.hover(screen.getByRole('radio', { name: 'One file per entry' }));
    expect(screen.getByText('No preview for this option.')).toBeTruthy();
    // Chosen and left: the chosen option stays in the preview.
    await user.click(screen.getByRole('radio', { name: 'SQLite' }));
    await user.unhover(screen.getByRole('radio', { name: 'SQLite' }));
    await user.click(screen.getByRole('button', { name: 'Next: Checks' }));
    await openTab(user, /^Format/);
    expect(screen.getByRole('region', { name: 'Preview: SQLite' })).toBeTruthy();
    // A question without previews has no preview column.
    await openTab(user, /^Checks/);
    expect(screen.queryByRole('region', { name: /^Preview/ })).toBeNull();
  });

  it('digits pick an option of the shown question; "Other" takes the focus; never inside a field, never an answer', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'JSON files' }));
    await user.keyboard('2');
    const sqlite = screen.getByRole('radio', { name: 'SQLite' });
    expect(sqlite.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(sqlite);
    // 4 = "Other" (three options): chosen, its field takes the focus, digits there are text.
    await user.keyboard('4');
    const other = screen.getByRole('textbox', { name: 'Other' });
    expect(document.activeElement).toBe(other);
    expect(screen.getByRole('radio', { name: 'Other' }).getAttribute('aria-checked')).toBe('true');
    await user.keyboard('42');
    expect(other).toHaveProperty('value', '42');
    await openTab(user, /^Checks/);
    await user.keyboard('1');
    await user.keyboard('3');
    expect(screen.getByRole('checkbox', { name: 'Typecheck' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('checkbox', { name: 'Tests' }).getAttribute('aria-checked')).toBe('true');
    await user.keyboard('1');
    expect(screen.getByRole('checkbox', { name: 'Typecheck' }).getAttribute('aria-checked')).toBe('false');
    // Complete: digits still only pick.
    await user.keyboard('2');
    expect(answerButton().hasAttribute('disabled')).toBe(false);
    expect(h.commands('decision.respond')).toEqual([]);
  });

  it('"Other" in a single-select question answers with free text only', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Other' }), 'YAML');
    expect(screen.getByRole('radio', { name: 'Other' }).getAttribute('aria-checked')).toBe('true');
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await user.click(answerButton());
    expect(h.commands('decision.respond')[0]?.response).toMatchObject({
      kind: 'question',
      response: { answers: [{ selected: [], otherText: 'YAML' }, { selected: ['Lint'] }] },
    });
  });

  it('single select: typing into "Other" after picking an option drops that option (R2W-02)', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'JSON files' }));
    await user.type(screen.getByRole('textbox', { name: 'Other' }), 'TOML');
    expect(screen.getByRole('radio', { name: 'Other' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'JSON files' }).getAttribute('aria-checked')).toBe('false');
    // Multi select keeps its ticks next to "Other".
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await user.type(screen.getByRole('textbox', { name: 'Other' }), 'knip');
    await user.click(answerButton());
    expect(h.commands('decision.respond')[0]?.response).toMatchObject({
      kind: 'question',
      response: {
        answers: [
          { selected: [], otherText: 'TOML' },
          { selected: ['Lint'], otherText: 'knip' },
        ],
      },
    });
  });

  it('Mod+Enter in a field of the card answers once every question is answered', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'JSON files' }));
    await openTab(user, /^Checks/);
    await user.type(screen.getByRole('textbox', { name: 'Other' }), 'none');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(h.commands('decision.respond')[0]?.response).toMatchObject({
      kind: 'question',
      response: {
        behavior: 'answer',
        answers: [{ selected: ['JSON files (Recommended)'] }, { selected: [], otherText: 'none' }],
      },
    });
  });

  it('Mod+Enter on a focused option answers (V2-02); Enter and Space on it never do', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('radio', { name: 'JSON files' });
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await openTab(user, /^Format/);
    // The focus is on the chosen option (Radix prevents Enter there, also Ctrl+Enter).
    await user.click(screen.getByRole('radio', { name: 'SQLite' }));
    const radio = screen.getByRole('radio', { name: 'SQLite' });
    expect(document.activeElement).toBe(radio);
    expect(radio.getAttribute('aria-checked')).toBe('true');
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(h.commands('decision.respond')).toEqual([]);
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(h.commands('decision.respond').map((cmd) => cmd.response)).toEqual([
      {
        kind: 'question',
        response: {
          behavior: 'answer',
          answers: [
            {
              question: 'Which storage format should the registry use?',
              selected: ['SQLite'],
              otherText: null,
              notes: null,
            },
            {
              question: 'Which checks should run before every commit?',
              selected: ['Lint'],
              otherText: null,
              notes: null,
            },
          ],
        },
      },
    ]);
  });

  it('Mod+Enter on a focused checkbox answers once complete, and never twice', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'JSON files' }));
    await openTab(user, /^Checks/);
    await user.click(screen.getByRole('checkbox', { name: 'Tests' }));
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Tests' }));
    await user.keyboard(' ');
    // Space toggles the option off again (no answer) – the second question is now unanswered.
    expect(h.commands('decision.respond')).toEqual([]);
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(h.commands('decision.respond')).toEqual([]);
    await user.keyboard(' ');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(h.commands('decision.respond')).toHaveLength(1);
    expect(h.commands('decision.respond')[0]?.response).toMatchObject({
      response: { answers: [{ selected: ['JSON files (Recommended)'] }, { selected: ['Tests'] }] },
    });
  });

  it('"Skip" declines', async () => {
    const h = start();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(h.commands('decision.respond').map((cmd) => cmd.response)).toEqual([
      { kind: 'question', response: { behavior: 'decline', message: '' } },
    ]);
  });
});
