import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeError } from '@shared/errors';
import { DecisionBar } from '../decisions/DecisionBar';
import type * as AnnotationsModule from '../decisions/state/annotations';
import { renderWithHost, type Harness } from '../decisions/lib/testing';
import { resetDecisionBarState } from '../decisions/state/bar-store';
import { clientStore, resetClientStore } from '@web/state/store';
import { Composer } from './Composer';
import { resetDraftStore } from './state/drafts';

/**
 * WP-140 review: Enter in the composer with the plan as its target waits until an annotation still
 * on its way has reached the server, so the feedback and the decision record name the same notes.
 */

const saving = vi.hoisted(() => ({ pending: false, release: (_saved?: boolean): void => undefined }));

vi.mock('../decisions/state/annotations', async (importOriginal) => {
  const actual = await importOriginal<typeof AnnotationsModule>();
  return {
    ...actual,
    planAnnotationsSaving: () => saving.pending,
    whenPlanAnnotationsSaved: () =>
      new Promise<boolean>((resolve) => {
        saving.release = (saved = true) => {
          saving.pending = false;
          resolve(saved);
        };
      }),
  };
});

let harness: Harness | null = null;

afterEach(() => {
  harness?.stop();
  harness = null;
  saving.pending = false;
  resetDraftStore();
  resetDecisionBarState();
  resetClientStore();
  localStorage.clear();
});

async function startPlan(): Promise<{ h: Harness; field: HTMLTextAreaElement }> {
  const h = renderWithHost(
    (key) => (
      <>
        <DecisionBar sessionKey={key('plan')} />
        <Composer sessionKey={key('plan')} />
      </>
    ),
    { entries: ['plan'] },
  );
  harness = h;
  saving.pending = true;
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Message to Claude' });
  // The plan is on screen: Enter answers it.
  await waitFor(() => {
    expect(document.querySelector('[data-mode="answer-plan"]')).not.toBeNull();
  });
  return { h, field };
}

describe('composer answer to a plan (WP-140 review)', () => {
  it('waits for an annotation save on its way before "Keep planning" goes out', async () => {
    harness = renderWithHost(
      (key) => (
        <>
          <DecisionBar sessionKey={key('plan')} />
          <Composer sessionKey={key('plan')} />
        </>
      ),
      { entries: ['plan'] },
    );
    const h = harness;
    const user = userEvent.setup();
    saving.pending = true;
    await user.type(screen.getByRole('textbox', { name: 'Message to Claude' }), 'Split step 2{Enter}');
    expect(h.commands('decision.respond')).toEqual([]);
    saving.release();
    await waitFor(() => {
      expect(h.commands('decision.respond').map((cmd) => cmd.response)).toEqual([
        { kind: 'plan', response: { behavior: 'revise', feedback: 'Split step 2' } },
      ]);
    });
  });

  it('WP-167: text written while it waits stays; a second Enter does not answer twice', async () => {
    const { h, field } = await startPlan();
    const user = userEvent.setup();
    await user.type(field, 'Split step 2{Enter}{Enter}');
    await user.type(field, ' and test it');
    saving.release();
    await waitFor(() => {
      expect(h.commands('decision.respond').map((cmd) => cmd.response)).toEqual([
        { kind: 'plan', response: { behavior: 'revise', feedback: 'Split step 2' } },
      ]);
    });
    expect(field.value).toBe('Split step 2 and test it');
  });

  it('WP-167: annotations that never got saved: nothing goes out, the text stays, a notice says so', async () => {
    const { h, field } = await startPlan();
    await userEvent.setup().type(field, 'Split step 2{Enter}');
    saving.release(false);
    await waitFor(() => {
      expect(clientStore.getState().notices.map((notice) => notice.content)).toEqual([
        { error: makeError('COMMAND_TIMEOUT', { name: 'decision.annotatePlan' }) },
      ]);
    });
    expect(h.commands('decision.respond')).toEqual([]);
    expect(field.value).toBe('Split step 2');
  });
});
