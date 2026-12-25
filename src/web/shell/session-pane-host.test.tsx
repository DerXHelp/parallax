/** WP-167: a pane whose computer never sends its sessions says so instead of loading forever. */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { sampleHostState, sampleId, sampleRemoteHost } from '@shared/samples';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { SessionPane } from './SessionPane';

const B = 'computer-b';
const KEY = makeSessionKey(B, sampleId('en', 1));

afterEach(() => {
  resetClientStore();
  window.history.replaceState(null, '', '/');
});

function show(remoteHosts: ReturnType<typeof sampleRemoteHost>[]): void {
  updateHost(clientStore, LOCAL_HOST_ID, () => ({
    phase: 'open',
    hostState: sampleHostState({ remoteHosts }),
    summariesLoaded: true,
  }));
  setSelectedSession(KEY);
  render(
    <TooltipProvider>
      <SessionPane sessionKey={KEY} />
    </TooltipProvider>,
  );
}

describe('a session of a computer that sends nothing (WP-167)', () => {
  it('no longer coupled: says so, the button leads back to the overview', async () => {
    show([]);
    expect(screen.getByText('The computer of this session is no longer coupled.')).toBeTruthy();
    expect(screen.queryByLabelText('Loading session…')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back to overview' }));
    expect(getSelectedSession()).toBeNull();
  });

  it('not reachable: the banner of the computer and the way back; connecting: still loading', () => {
    show([sampleRemoteHost({ hostId: B, name: 'Computer B', status: 'connecting' })]);
    expect(screen.getByLabelText('Loading session…')).toBeTruthy();
    act(() => {
      updateHost(clientStore, LOCAL_HOST_ID, () => ({
        hostState: sampleHostState({
          remoteHosts: [sampleRemoteHost({ hostId: B, name: 'Computer B', status: 'unreachable' })],
        }),
      }));
    });
    expect(screen.queryByLabelText('Loading session…')).toBeNull();
    expect(screen.getByText(/Computer B is not reachable/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to overview' })).toBeTruthy();
  });
});
