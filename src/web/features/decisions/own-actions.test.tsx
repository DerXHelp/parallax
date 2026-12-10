import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeError } from '@shared/errors';
import { subscribeOwnActions, type OwnAction } from '@web/shell/own-actions';
import { resetClientStore } from '@web/state/store';
import { resetDraftStore } from '../composer/state/drafts';
import { DecisionBar } from './DecisionBar';
import { renderWithHost, type Harness } from './lib/testing';
import { resetDecisionBarState } from './state/bar-store';

/** WP-159 (ADR-313): an accepted answer is an own action – the walk-through moves on. */

vi.setConfig({ testTimeout: 60_000 });

let harness: Harness | null = null;
let unsubscribe: (() => void) | null = null;

afterEach(() => {
  harness?.stop();
  harness = null;
  unsubscribe?.();
  unsubscribe = null;
  resetClientStore();
  resetDecisionBarState();
  resetDraftStore();
  localStorage.clear();
});

function listen(): OwnAction[] {
  const seen: OwnAction[] = [];
  unsubscribe = subscribeOwnActions((action) => seen.push(action));
  return seen;
}

describe('own actions of the decision feature (WP-159)', () => {
  it('an accepted answer reports the decision', async () => {
    const seen = listen();
    const h = renderWithHost((key) => <DecisionBar sessionKey={key('permission')} />, {
      entries: ['permission'],
    });
    harness = h;
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Allow once' }));
    const decisionId = h.commands('decision.respond')[0]?.decisionId;
    await waitFor(() => {
      expect(seen).toEqual([
        { sessionKey: h.key('permission'), kind: 'decision', decisionIds: [decisionId] },
      ]);
    });
  });

  it('a refused answer is no own action', async () => {
    const seen = listen();
    const h = renderWithHost((key) => <DecisionBar sessionKey={key('permission')} />, {
      entries: ['permission'],
    });
    harness = h;
    h.host.failNext('decision.respond', makeError('SESSION_BUSY'));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Allow once' }));
    await waitFor(() => {
      expect(h.commands('decision.respond')).toHaveLength(1);
    });
    // Let the refusal arrive.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy();
    expect(seen).toEqual([]);
  });
});
