import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_HOST_FEATURES, type HostState, type PlanAnnotation } from '@shared/model';
import type { Command } from '@shared/protocol';
import { samplePlanAnnotation } from '@shared/samples';
import { rangeOfSpan } from '@web/lib/text-anchor';
import { closeShortcutHelp, ShortcutHelp } from '@web/shell/ShortcutHelp';
import { SidePanelHost } from '@web/shell/side-panel/SidePanelHost';
import { openSidePanel, resetSidePanelState } from '@web/shell/side-panel/state';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import { resetClientStore } from '@web/state/store';
import { resetDraftStore } from '../composer/state/drafts';
import { DecisionBar } from './DecisionBar';
import { DEMO_PLAN_V1, demoHostState } from './lib/demo-data';
import { resetPlanChanges } from './lib/plan-changes';
import { openBlockComment, renderWithHost, type Harness } from './lib/testing';
import { resetPlanAnnotations } from './state/annotations';
import { resetDecisionBarState } from './state/bar-store';
import { resetPlanData } from './state/plan-data';

/**
 * WP-140 §4 (ADR-293): "Replace…", labels, the + menu and the plan tab's shortcuts (J / K, D, ?).
 * The open `plan` demo: v2 with blocks 0 "# Move…", 1 intro, 2–4 steps, 5 "## Risks", 6–7 risks,
 * 8 "## Tests", 9 code; v1 is stored before it.
 */

vi.setConfig({ testTimeout: 60_000 });

let harness: Harness | null = null;

afterEach(() => {
  harness?.stop();
  harness = null;
  window.getSelection()?.removeAllRanges();
  closeShortcutHelp();
  resetClientStore();
  resetDecisionBarState();
  resetSidePanelState();
  resetPlanData();
  resetPlanAnnotations();
  resetPlanChanges();
  resetDraftStore();
  localStorage.clear();
});

function start(
  onCommand?: (cmd: Command, host: FakeHost) => FakeAck | undefined,
  hostState?: HostState,
): Harness {
  const h = renderWithHost(
    (key) => (
      <>
        <ShortcutHelp />
        <SidePanelHost sessionKey={key('plan')} />
        <DecisionBar sessionKey={key('plan')} />
      </>
    ),
    { entries: ['plan'], onCommand, hostState },
  );
  harness = h;
  act(() => {
    openSidePanel(h.key('plan'), 'plan');
  });
  return h;
}

async function findTab(): Promise<HTMLElement> {
  const tab = await screen.findByRole('complementary', { name: 'Plan' });
  await waitFor(() => {
    expect(tab.querySelectorAll('[data-plan-block]').length).toBeGreaterThan(0);
  });
  return tab;
}

function block(tab: HTMLElement, index: number): HTMLElement {
  const found = tab.querySelector<HTMLElement>(`[data-plan-block="${String(index)}"]`);
  if (found === null) throw new Error(`block ${String(index)} missing`);
  return found;
}

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('element missing');
  return value;
}

/** Selects `text` in the rendered block like the user would and lets the annotator see it. */
async function select(tab: HTMLElement, index: number, text: string): Promise<void> {
  const root = required(block(tab, index).querySelector<HTMLElement>('[data-plan-text]'));
  const start = root.textContent.indexOf(text);
  expect(start).toBeGreaterThanOrEqual(0);
  const range = required(rangeOfSpan(root, { start, end: start + text.length }));
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.pointerUp(root);
  await waitFor(() => {
    expect(tab.querySelector('[data-slot="plan-selection-toolbar"]')).not.toBeNull();
  });
}

function lastAnnotations(h: Harness): PlanAnnotation[] {
  return h.commands('decision.annotatePlan').at(-1)?.annotations ?? [];
}

function noteOf(root: HTMLElement, kind: PlanAnnotation['kind']): HTMLElement {
  return required(root.querySelector<HTMLElement>(`[data-slot="plan-annotation"][data-kind="${kind}"]`));
}

/** + at a passage → one of its menu items (by name). */
async function blockMenu(user: ReturnType<typeof userEvent.setup>, target: HTMLElement, item: string) {
  await user.click(within(target).getByRole('button', { name: 'Annotate this passage' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

/** Presses `key` with the focus on `target` (the window's shortcut listener sees it). */
function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  act(() => {
    fireEvent.keyDown(target, { key, ...init });
  });
}

function revisedFeedback(h: Harness): string | null {
  const response = h.commands('decision.respond')[0]?.response;
  return response?.kind === 'plan' && response.response.behavior === 'revise'
    ? response.response.feedback
    : null;
}

describe('replace (WP-140 §4)', () => {
  it('"Replace…" opens with the quote selected; it needs a different text; the note shows → replacement', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await select(tab, 1, 'atomic JSON files');
    await user.click(within(tab).getByRole('button', { name: 'Replace…' }));
    const field = within(tab).getByRole<HTMLTextAreaElement>('textbox', { name: 'Replace with' });
    // Starts as the quote, all of it selected: typing replaces it.
    expect(field.value).toBe('atomic JSON files');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'atomic JSON files'.length]);
    const save = required(tab.querySelector<HTMLButtonElement>('[data-action="save-annotation"]'));
    expect(save.disabled).toBe(true);
    expect(tab.querySelector('[data-slot="plan-replace-hint"]')).not.toBeNull();
    // The draft's passage is struck in the editor.
    expect(
      tab.querySelector('[data-slot="plan-annotation-editor"][data-kind="replace"]')?.textContent,
    ).toContain('atomic JSON files');

    await user.clear(field);
    await user.type(field, 'JSON files with a lock');
    expect(save.disabled).toBe(false);
    await user.type(
      within(tab).getByRole('textbox', { name: 'Reason' }),
      'Two windows may write at once.{Enter}',
    );
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({
          kind: 'replace',
          block: 1,
          quote: 'atomic JSON files',
          replacement: 'JSON files with a lock',
          comment: 'Two windows may write at once.',
        }),
      ]);
    });
    const note = noteOf(block(tab, 1), 'replace');
    expect(note.querySelector('[data-slot="plan-annotation-replacement"]')?.textContent).toBe(
      '→Replace withJSON files with a lock',
    );
    expect(note.textContent).toContain('Two windows may write at once.');

    // Edit: the same text as the quote cannot be saved; a new one replaces, the reason stays.
    await user.click(within(note).getByRole('button', { name: 'Edit' }));
    const again = within(tab).getByRole<HTMLTextAreaElement>('textbox', { name: 'Replace with' });
    expect(again.value).toBe('JSON files with a lock');
    await user.clear(again);
    await user.type(again, 'atomic JSON files');
    expect(required(tab.querySelector<HTMLButtonElement>('[data-action="save-annotation"]')).disabled).toBe(
      true,
    );
    await user.clear(again);
    await user.type(again, 'versioned JSON files{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({
          replacement: 'versioned JSON files',
          comment: 'Two windows may write at once.',
        }),
      ]);
    });
    // Escape leaves the replacement as it was; Delete removes it.
    await user.click(within(noteOf(block(tab, 1), 'replace')).getByRole('button', { name: 'Edit' }));
    await user.type(within(tab).getByRole('textbox', { name: 'Replace with' }), ' later{Escape}');
    expect(within(tab).queryByRole('textbox', { name: 'Replace with' })).toBeNull();
    expect(lastAnnotations(h)[0]?.replacement).toBe('versioned JSON files');
    await user.click(within(noteOf(block(tab, 1), 'replace')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([]);
    });
  });

  it('"Keep planning" and the preview say "Replace with: …"', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await select(tab, 4, 'its build step');
    await user.click(within(tab).getByRole('button', { name: 'Replace…' }));
    const field = within(tab).getByRole('textbox', { name: 'Replace with' });
    await user.clear(field);
    await user.type(field, 'its runtime code{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(1);
    });
    const line = 'Replace with: "its runtime code"';

    await user.click(within(tab).getByRole('button', { name: 'View feedback' }));
    const preview = await screen.findByRole('dialog', { name: 'What Claude would get' });
    const text = () => preview.querySelector('[data-slot="plan-feedback-preview-text"]')?.textContent ?? '';
    expect(text()).toContain(`> its build step\n   ${line}`);
    await user.click(within(preview).getByRole('radio', { name: 'As notes' }));
    expect(text()).toContain(line);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'What Claude would get' })).toBeNull();
    });

    await user.click(required(tab.querySelector<HTMLElement>('[data-action="revise-annotations"]')));
    await waitFor(() => {
      expect(h.commands('decision.respond')).toHaveLength(1);
    });
    expect(revisedFeedback(h)).toContain(
      '1. Section "Move the session registry to JSON files", line 7\n   > its build step\n   Replace with: "its runtime code"',
    );
  });
});

describe('labels (WP-140 §4)', () => {
  it('a label of the toolbar opens the comment prefilled; the text stays editable', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await select(tab, 2, 'retry on');
    await user.click(within(tab).getByRole('button', { name: 'Label' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Missing tests', 'Out of scope', 'Check assumption', 'Give an example', 'Make it simpler']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Missing tests' }));
    const field = await within(tab).findByRole<HTMLTextAreaElement>('textbox', { name: 'Comment' });
    expect(field.value).toBe('Missing tests: add tests that cover this.');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(field.value.length);
    await user.type(field, ' Especially EPERM.{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({
          kind: 'comment',
          block: 2,
          quote: 'retry on',
          comment: 'Missing tests: add tests that cover this. Especially EPERM.',
        }),
      ]);
    });
  });

  it('the + offers the labels too; an untouched label editor moves to the next +', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(block(tab, 3)).getByRole('button', { name: 'Annotate this passage' }));
    // The labels are a submenu: → opens it, Enter takes the focused label.
    const labels = await screen.findByRole('menuitem', { name: 'Label' });
    act(() => {
      labels.focus();
    });
    await user.keyboard('{ArrowRight}');
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Missing tests');
    });
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(document.activeElement?.textContent).toBe('Give an example');
    await user.keyboard('{Enter}');
    const field = await within(block(tab, 3)).findByRole<HTMLTextAreaElement>('textbox', { name: 'Comment' });
    expect(field.value).toBe('Give an example: show a concrete example of this.');
    // Unchanged = nothing to lose: another + replaces the editor.
    await openBlockComment(user, block(tab, 6));
    expect(within(block(tab, 3)).queryByRole('textbox')).toBeNull();
    await user.type(within(block(tab, 6)).getByRole('textbox', { name: 'Comment' }), 'How often?{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({ kind: 'comment', block: 6, quote: '', comment: 'How often?' }),
      ]);
    });
  });
});

describe('the + menu (WP-140 §4)', () => {
  it('"Strike passage" strikes one passage; "Strike section" at a heading strikes its section', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await blockMenu(user, block(tab, 3), 'Strike passage');
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({ kind: 'strike', block: 3, quote: '', comment: '', replacement: '' }),
      ]);
    });
    expect(noteOf(block(tab, 3), 'strike').textContent).toContain('Whole passage');
    expect(block(tab, 3).dataset.struck).toBe('true');
    // Struck already: the item is off.
    await user.click(within(block(tab, 3)).getByRole('button', { name: 'Annotate this passage' }));
    expect(
      (await screen.findByRole('menuitem', { name: 'Strike passage' })).getAttribute('aria-disabled'),
    ).toBe('true');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });

    await blockMenu(user, block(tab, 5), 'Strike section');
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(2);
    });
    expect(lastAnnotations(h)[1]).toMatchObject({ kind: 'strike', block: 5, quote: '' });
    const note = noteOf(block(tab, 5), 'strike');
    expect(note.dataset.section).toBe('true');
    expect(note.textContent).toContain('Whole section');
    expect(note.textContent).toContain('Strike whole section');
    // The risks below the heading read struck, the next section does not.
    expect([5, 6, 7, 8].map((index) => block(tab, index).dataset.struck ?? null)).toEqual([
      'true',
      'true',
      'true',
      null,
    ]);

    await user.click(required(tab.querySelector<HTMLElement>('[data-action="revise-annotations"]')));
    await waitFor(() => {
      expect(h.commands('decision.respond')).toHaveLength(1);
    });
    const feedback = required(revisedFeedback(h));
    expect(feedback).toContain(
      '2. Section "Move the session registry to JSON files › Risks", lines 9–12\n   > Risks\n   Remove this whole section.',
    );
  });

  it('WP-140 review: at the title the + strikes just its line, never the whole plan', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    // Block 0 is the only `#` (the title): no "Strike section".
    await user.click(within(block(tab, 0)).getByRole('button', { name: 'Annotate this passage' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Comment', 'Strike passage', 'Label']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Strike passage' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([expect.objectContaining({ kind: 'strike', block: 0, quote: '' })]);
    });
    const note = noteOf(block(tab, 0), 'strike');
    expect(note.dataset.section).toBeUndefined();
    expect(note.textContent).not.toContain('Strike whole section');
    expect([0, 1, 5].map((index) => block(tab, index).dataset.struck ?? null)).toEqual(['true', null, null]);

    await user.click(required(tab.querySelector<HTMLElement>('[data-action="revise-annotations"]')));
    await waitFor(() => {
      expect(h.commands('decision.respond')).toHaveLength(1);
    });
    const feedback = required(revisedFeedback(h));
    expect(feedback).toContain(
      '1. Section "Move the session registry to JSON files", line 1\n   > Move the session registry to JSON files\n   Remove this passage.',
    );
    expect(feedback).not.toContain('whole section');
  });

  it('works with the keyboard: arrows, Enter, Escape back to the +', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    const plus = within(block(tab, 2)).getByRole('button', { name: 'Annotate this passage' });
    act(() => {
      plus.focus();
    });
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Comment', 'Strike passage', 'Label']);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    expect(document.activeElement).toBe(plus);

    await user.keyboard('{Enter}');
    await screen.findByRole('menu');
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Comment');
    });
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement?.textContent).toBe('Strike passage');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([expect.objectContaining({ kind: 'strike', block: 2, quote: '' })]);
    });

    // "Comment" by keyboard: the editor keeps the focus.
    const other = within(block(tab, 6)).getByRole('button', { name: 'Annotate this passage' });
    act(() => {
      other.focus();
    });
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Comment');
    });
    await user.keyboard('{Enter}');
    const field = await within(block(tab, 6)).findByRole('textbox', { name: 'Comment' });
    await waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
  });
});

describe('shortcuts in the plan tab (WP-140 §4)', () => {
  it('J / K jump between the annotations – inside the tab, never while typing', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await blockMenu(user, block(tab, 2), 'Strike passage');
    await blockMenu(user, block(tab, 6), 'Strike passage');
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(2);
    });
    const [first, second] = lastAnnotations(h).map((annotation) => annotation.id) as [string, string];
    const active = () =>
      tab.querySelector<HTMLElement>('[data-slot="plan-annotation"][data-active="true"]')?.dataset
        .annotationId ?? null;
    // The newest one is active; J wraps to the first, K goes back.
    expect(active()).toBe(second);
    act(() => {
      block(tab, 1).focus();
    });
    press(block(tab, 1), 'j');
    expect(active()).toBe(first);
    press(block(tab, 1), 'j');
    expect(active()).toBe(second);
    press(block(tab, 1), 'k');
    expect(active()).toBe(first);
    // The bar's arrows name their key.
    expect(within(tab).getByRole('button', { name: 'Next annotation' }).getAttribute('title')).toBe(
      'Next annotation (J)',
    );

    // Outside the tab nothing happens.
    press(document.body, 'j');
    expect(active()).toBe(first);
    // While typing the key is text.
    await openBlockComment(user, block(tab, 3));
    const field = within(block(tab, 3)).getByRole<HTMLTextAreaElement>('textbox', { name: 'Comment' });
    await user.type(field, 'jk');
    expect(field.value).toBe('jk');
    expect(active()).toBe(first);
  });

  it('D switches between plan and changes; the focus stays in the tab', async () => {
    start();
    const tab = await findTab();
    const changes = await within(tab).findByRole('radio', { name: 'Changes to v1' });
    act(() => {
      block(tab, 1).focus();
    });
    press(block(tab, 1), 'd');
    await waitFor(() => {
      expect(changes.getAttribute('aria-checked')).toBe('true');
    });
    await waitFor(() => {
      expect(tab.contains(document.activeElement)).toBe(true);
    });
    press(required(document.activeElement), 'd');
    await waitFor(() => {
      expect(within(tab).getByRole('radio', { name: 'Plan' }).getAttribute('aria-checked')).toBe('true');
    });
    // Outside the tab D does nothing.
    press(document.body, 'd');
    expect(within(tab).getByRole('radio', { name: 'Plan' }).getAttribute('aria-checked')).toBe('true');
  });

  it('? opens the overview of the tab; "All shortcuts" opens the window\'s help with them', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    act(() => {
      block(tab, 1).focus();
    });
    press(block(tab, 1), '?', { shiftKey: true });
    const overview = await waitFor(() =>
      required(document.querySelector<HTMLElement>('[data-slot="plan-shortcuts"]')),
    );
    expect(overview.textContent).toContain('Shortcuts in the plan');
    expect(overview.textContent).toContain('Next annotation');
    expect(overview.textContent).toContain('Switch between plan and changes');
    // The window's help did not open (the tab's ? wins inside the tab).
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
    await user.click(within(overview).getByRole('button', { name: 'All shortcuts' }));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="plan-shortcuts"]')).toBeNull();
    });
    const help = await screen.findByRole('dialog');
    expect(help.textContent).toContain('Plan tab: next annotation');
    expect(help.textContent).toContain('Plan tab: previous annotation');
  });

  it('the keyboard button in the header opens the overview too', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(await screen.findByText('Shortcuts in the plan')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.querySelector('[data-slot="plan-shortcuts"]')).toBeNull();
    });
  });
});

describe('earlier annotations (WP-140 §2 with §4)', () => {
  const REPLACE_ON_V1 = samplePlanAnnotation({
    id: 'pa_replace',
    kind: 'replace',
    block: 4,
    quote: 'SQLite dependency',
    prefix: 'Remove the ',
    suffix: '',
    comment: 'Keep the name.',
    replacement: 'SQLite package',
  });
  const SECTION_ON_V1 = samplePlanAnnotation({
    id: 'pa_section',
    kind: 'strike',
    block: 5,
    quote: '',
    prefix: '',
    suffix: '',
    comment: '',
  });

  it('the list of v1 shows a replacement and a struck section; "Take over" keeps the replacement', async () => {
    const h = start((cmd) =>
      cmd.name === 'plan.read' && cmd.version === 1
        ? {
            ok: true,
            result: { version: 1, text: DEMO_PLAN_V1, annotations: [REPLACE_ON_V1, SECTION_ON_V1] },
          }
        : undefined,
    );
    const user = userEvent.setup();
    const tab = await findTab();
    const list = await waitFor(() =>
      required(tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]')),
    );
    const rows = [...list.querySelectorAll<HTMLElement>('[data-slot="plan-previous-annotation"]')];
    expect(rows).toHaveLength(2);
    const [replaced, section] = rows as [HTMLElement, HTMLElement];
    expect(replaced.querySelector('[data-slot="plan-annotation-replacement"]')?.textContent).toBe(
      '→Replace withSQLite package',
    );
    expect(replaced.textContent).toContain('Keep the name.');
    expect(section.textContent).toContain('Whole section');
    expect(section.textContent).toContain('Strike whole section');

    await user.click(within(replaced).getByRole('button', { name: 'Take over' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(1);
    });
    expect(lastAnnotations(h)[0]).toMatchObject({
      kind: 'replace',
      block: 4,
      quote: 'SQLite dependency',
      replacement: 'SQLite package',
      comment: 'Keep the name.',
    });
    expect(await within(replaced).findByText('Taken over')).toBeTruthy();
    expect(noteOf(block(tab, 4), 'replace').textContent).toContain('SQLite package');
  });

  it('WP-140 review: a strike or a replacement whose quote is gone is not taken over; a comment is (whole passage)', async () => {
    // v1 block 1 "Replace the SQLite registry with JSON files." is changed in v2 ("with atomic JSON files …").
    const lost = { block: 1, quote: 'with JSON files', prefix: 'registry ', suffix: '.' };
    const annotations = [
      samplePlanAnnotation({ id: 'pa_r', kind: 'replace', ...lost, comment: '', replacement: 'with JSON' }),
      samplePlanAnnotation({ id: 'pa_s', kind: 'strike', ...lost, comment: '' }),
      samplePlanAnnotation({ id: 'pa_c', kind: 'comment', ...lost, comment: 'Which format?' }),
    ];
    const h = start((cmd) =>
      cmd.name === 'plan.read' && cmd.version === 1
        ? { ok: true, result: { version: 1, text: DEMO_PLAN_V1, annotations } }
        : undefined,
    );
    const user = userEvent.setup();
    const tab = await findTab();
    const list = await waitFor(() =>
      required(tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]')),
    );
    const rows = [...list.querySelectorAll<HTMLElement>('[data-slot="plan-previous-annotation"]')];
    expect(rows.map((row) => [row.dataset.kind, row.dataset.carry])).toEqual([
      ['replace', 'changed'],
      ['strike', 'changed'],
      ['comment', 'changed'],
    ]);
    const [replaced, struck, commented] = rows as [HTMLElement, HTMLElement, HTMLElement];
    expect(within(replaced).queryByRole('button', { name: 'Take over' })).toBeNull();
    expect(within(struck).queryByRole('button', { name: 'Take over' })).toBeNull();
    await user.click(within(commented).getByRole('button', { name: 'Take over' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({ kind: 'comment', block: 1, quote: '', comment: 'Which format?' }),
      ]);
    });
  });

  it('WP-140 review: a host without features.planReplace offers neither "Replace…" nor taking one over', async () => {
    const older = { ...demoHostState(), features: { ...NO_HOST_FEATURES } };
    start(
      (cmd) =>
        cmd.name === 'plan.read' && cmd.version === 1
          ? {
              ok: true,
              result: { version: 1, text: DEMO_PLAN_V1, annotations: [REPLACE_ON_V1, SECTION_ON_V1] },
            }
          : undefined,
      older,
    );
    const tab = await findTab();
    const list = await waitFor(() =>
      required(tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]')),
    );
    const [replaced, section] = [
      ...list.querySelectorAll<HTMLElement>('[data-slot="plan-previous-annotation"]'),
    ] as [HTMLElement, HTMLElement];
    // The replacement still reads as one; only taking it over is not offered.
    expect(replaced.querySelector('[data-slot="plan-annotation-replacement"]')).not.toBeNull();
    expect(within(replaced).queryByRole('button', { name: 'Take over' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Take over' })).toBeTruthy();

    await select(tab, 1, 'atomic JSON files');
    const toolbar = required(tab.querySelector<HTMLElement>('[data-slot="plan-selection-toolbar"]'));
    expect(within(toolbar).getByRole('button', { name: /Comment/ })).toBeTruthy();
    expect(within(toolbar).queryByRole('button', { name: 'Replace…' })).toBeNull();
  });
});
