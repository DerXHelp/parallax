import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionBar } from '../decisions/DecisionBar';
import type * as AnnotationsModule from '../decisions/state/annotations';
import { renderWithHost, type Harness } from '../decisions/lib/testing';
import { resetDecisionBarState } from '../decisions/state/bar-store';
import { Composer } from './Composer';
import { resetDraftStore } from './state/drafts';

/**
 * WP-130 review: Enter in the composer with the plan as its target waits until an annotation still
 * on its way has reached the server, so the feedback and the decision record name the same notes.
 */

const saving = vi.hoisted(() => ({ pending: false, release: (): void => undefined }));

vi.mock('../decisions/state/annotations', async (importOriginal) => {
  const actual = await importOriginal<typeof AnnotationsModule>();
  return {
    ...actual,
    planAnnotationsSaving: () => saving.pending,
    whenPlanAnnotationsSaved: () =>
      new Promise<boolean>((resolve) => {
        saving.release = () => {
          saving.pending = false;
          resolve(true);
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
});

describe('composer answer to a plan (WP-130 review)', () => {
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
});
