import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { HostState, RemoteHost, RemoteHostNotice } from '@shared/model';
import { formatPairingCode } from '@shared/pairing';
import { samplePendingRemoval } from '@shared/samples';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { DEMO_HOSTS, startHostsDemo, type RunningHostsDemo } from '@web/shell/hosts/hosts-demo';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { ControlPart } from './ControlPart';

/**
 * WP-80 (WP-75 §4.3): part "Control others" – the list of sharing computers with status and
 * version, add with pairing code, edit, order, reconnect, pair again, remove after asking.
 * Commands go to this computer's FakeHost ("Several computers" switched on, two other computers).
 */

vi.setConfig({ testTimeout: 60_000 });

const CODE = formatPairingCode(new Uint8Array(16).fill(9));

let demo: RunningHostsDemo | null = null;
let single: RunningScenario | null = null;

afterEach(() => {
  demo?.stop();
  demo = null;
  single?.stop();
  single = null;
  resetClientStore();
});

async function start(): Promise<RunningHostsDemo> {
  demo = startHostsDemo({ select: null });
  render(
    <TooltipProvider>
      <ControlPart />
    </TooltipProvider>,
  );
  await waitFor(() => {
    expect(rows()).toHaveLength(2);
  });
  return demo;
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-host-row]')];
}

function row(hostId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-host-row="${hostId}"]`);
  if (found === null) throw new Error(`row ${hostId} missing`);
  return found;
}

function commands(running: RunningHostsDemo, prefix = 'hosts.'): unknown[] {
  return running.scenario.host.commands.filter((cmd) => cmd.name.startsWith(prefix));
}

function pendingRow(hostId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-pending-removal="${hostId}"]`);
}

/** Changes the list entry of one computer (what the server would broadcast). */
function patchHost(running: RunningHostsDemo, hostId: HostId, patch: Partial<RemoteHost>): void {
  const { host } = running.scenario;
  act(() => {
    host.setHostState({
      ...host.hostState,
      remoteHosts: host.hostState.remoteHosts.map((item) =>
        item.hostId === hostId ? { ...item, ...patch } : item,
      ),
    });
  });
}

function patchState(running: RunningHostsDemo, patch: Partial<HostState>): void {
  const { host } = running.scenario;
  act(() => {
    host.setHostState({ ...host.hostState, ...patch });
  });
}

function inDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000 - 60 * 60 * 1000).toISOString();
}

async function slotOf(hostId: string, slot: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = row(hostId).querySelector<HTMLElement>(`[data-slot="${slot}"]`);
    if (found === null) throw new Error(`${slot} missing`);
    return found;
  });
}

async function openAdd(): Promise<HTMLElement> {
  await userEvent.setup().click(screen.getByRole('button', { name: 'Add computer…' }));
  return screen.findByRole('dialog', { name: 'Add a computer' });
}

describe('ControlPart (WP-80)', () => {
  it('without computers: an empty list with the way to add one', () => {
    single = startScenario('empty', { select: null });
    render(
      <TooltipProvider>
        <ControlPart />
      </TooltipProvider>,
    );
    expect(screen.getByText(/No computer added yet/)).toBeTruthy();
    // MultiHostSection.test (WP-78b) checks this part by its words.
    expect(document.querySelector('[data-slot="multi-host-control"]')?.textContent).toContain(
      'sharing computers in the same network',
    );
  });

  it('lists the computers in sidebar order with status, address and version', async () => {
    const running = await start();
    expect(rows().map((element) => element.dataset.hostRow)).toEqual([DEMO_HOSTS.b, DEMO_HOSTS.c]);
    expect(within(row(DEMO_HOSTS.b)).getByText('Connected')).toBeTruthy();
    expect(row(DEMO_HOSTS.c).querySelector('[data-slot="host-address"]')?.textContent).toBe(
      'Address 192.0.2.30, port 4713',
    );
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-version"]')?.textContent).toContain(
      'Parallax 0.0.0',
    );
    act(() => {
      running.computers.setReachable(DEMO_HOSTS.c, false);
    });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.c).dataset.status).toBe('unreachable');
    });
    expect(within(row(DEMO_HOSTS.c)).getByText('Not reachable')).toBeTruthy();
  });

  it('adds a computer with its pairing code; a code that is not complete is named first', async () => {
    const running = await start();
    const user = userEvent.setup();
    const dialog = await openAdd();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Computer D');
    await user.type(within(dialog).getByRole('textbox', { name: 'Address' }), '192.0.2.40');
    const code = within(dialog).getByRole('textbox', { name: 'Pairing code' });
    await user.type(code, CODE.slice(0, -1) + (CODE.endsWith('0') ? '1' : '0'));
    expect(dialog.querySelector('[data-slot="host-form-code-hint"]')?.textContent).toBe(
      'This is not a complete pairing code – check every character.',
    );
    expect(code.getAttribute('aria-invalid')).toBe('true');
    await user.click(within(dialog).getByRole('button', { name: 'Pair and add' }));
    expect(commands(running)).toEqual([]);
    await user.clear(code);
    await user.type(code, CODE.toLowerCase());
    await user.click(within(dialog).getByRole('button', { name: 'Pair and add' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(commands(running)).toEqual([
      {
        name: 'hosts.add',
        address: '192.0.2.40',
        port: 4713,
        code: CODE.toLowerCase(),
        displayName: 'Computer D',
      },
    ]);
    await waitFor(() => {
      expect(rows().map((element) => element.dataset.hostRow)).toEqual([
        DEMO_HOSTS.b,
        DEMO_HOSTS.c,
        'computer-d',
      ]);
    });
  });

  it('a failed pairing shows its error in the dialog, which stays open', async () => {
    const running = await start();
    running.scenario.host.multiHost = { unreachableAddresses: ['192.0.2.99'] };
    const user = userEvent.setup();
    const dialog = await openAdd();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Far away');
    await user.type(within(dialog).getByRole('textbox', { name: 'Address' }), '192.0.2.99');
    const port = within(dialog).getByRole('textbox', { name: 'Port' });
    await user.clear(port);
    await user.type(port, '5000');
    await user.type(within(dialog).getByRole('textbox', { name: 'Pairing code' }), CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Pair and add' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('The computer was not added.');
    expect(alert.textContent).toContain('The other computer cannot be reached.');
    expect(commands(running)).toEqual([
      { name: 'hosts.add', address: '192.0.2.99', port: 5000, code: CODE, displayName: 'Far away' },
    ]);
    expect(screen.getByRole('dialog', { name: 'Add a computer' })).toBeTruthy();
  });

  it('edits name and color: only what changed goes to hosts.update', async () => {
    const running = await start();
    const user = userEvent.setup();
    await user.click(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Edit…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Computer B' });
    expect(within(dialog).queryByRole('textbox', { name: 'Pairing code' })).toBeNull();
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Build server');
    await user.click(within(dialog).getByRole('radio', { name: 'Amber' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(commands(running)).toEqual([
      { name: 'hosts.update', hostId: DEMO_HOSTS.b, displayName: 'Build server', color: 'amber' },
    ]);
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).textContent).toContain('Build server');
    });
  });

  it('changes the order and reconnects', async () => {
    const running = await start();
    const user = userEvent.setup();
    expect(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Move Computer B up' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Move Computer B down' }));
    await waitFor(() => {
      expect(rows().map((element) => element.dataset.hostRow)).toEqual([DEMO_HOSTS.c, DEMO_HOSTS.b]);
    });
    expect(within(row(DEMO_HOSTS.c)).getByRole('button', { name: 'Reconnect' })).toHaveProperty(
      'disabled',
      true,
    );
    act(() => {
      running.computers.setReachable(DEMO_HOSTS.c, false);
    });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.c).dataset.status).toBe('unreachable');
    });
    await user.click(within(row(DEMO_HOSTS.c)).getByRole('button', { name: 'Reconnect' }));
    await waitFor(() => {
      expect(commands(running)).toEqual([
        { name: 'hosts.move', hostId: DEMO_HOSTS.b, index: 1 },
        { name: 'hosts.reconnect', hostId: DEMO_HOSTS.c },
      ]);
    });
  });

  it('removes a computer after asking; an unreachable one is told later (WP-124)', async () => {
    const running = await start();
    const user = userEvent.setup();
    await user.click(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Remove…' }));
    const confirm = document.querySelector<HTMLElement>('[data-slot="host-remove-confirm"]');
    if (confirm === null) throw new Error('confirmation missing');
    expect(confirm.textContent).toContain('Remove Computer B?');
    expect(confirm.textContent).toContain('asks Computer B to drop the pairing');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(commands(running)).toEqual([]);

    act(() => {
      running.computers.setReachable(DEMO_HOSTS.c, false);
    });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.c).dataset.status).toBe('unreachable');
    });
    await user.click(within(row(DEMO_HOSTS.c)).getByRole('button', { name: 'Remove…' }));
    const second = document.querySelector<HTMLElement>('[data-slot="host-remove-confirm"]');
    if (second === null) throw new Error('confirmation missing');
    expect(second.textContent).toContain(
      'Parallax removes the pairing there as soon as Computer C can be reached again',
    );
    await user.click(within(second).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(rows().map((element) => element.dataset.hostRow)).toEqual([DEMO_HOSTS.b]);
    });
    expect(commands(running)).toEqual([{ name: 'hosts.remove', hostId: DEMO_HOSTS.c }]);
    expect(document.querySelector('[data-slot="host-done"]')?.textContent).toBe(
      'Computer C was removed here, but has not confirmed the removal yet. Parallax keeps trying (see “Not removed there yet”).',
    );
    expect(pendingRow(DEMO_HOSTS.c)?.textContent).toContain('Computer C');
  });

  it('another version: the hint to update Parallax there; a failed action shows its error', async () => {
    const running = await start();
    act(() => {
      running.computers.makeIncompatible(DEMO_HOSTS.b, '9.9.9');
    });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).dataset.status).toBe('incompatible');
    });
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-hint"]')?.textContent).toBe(
      'Update Parallax on Computer B to 0.0.0.',
    );
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-version"]')?.textContent).toContain(
      'Parallax 9.9.9',
    );
    running.scenario.host.failNext(
      'hosts.reconnect',
      makeError('HOST_INCOMPATIBLE', { version: '9.9.9', protocol: 9 }),
    );
    await userEvent.setup().click(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Reconnect' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The change was not saved.');
  });

  it('pairing removed on the other side: pair again keeps name, color and place', async () => {
    const running = await start();
    act(() => {
      running.computers.revoke(DEMO_HOSTS.b);
    });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).dataset.status).toBe('revoked');
    });
    expect(within(row(DEMO_HOSTS.b)).queryByRole('button', { name: 'Reconnect' })).toBeNull();
    const user = userEvent.setup();
    await user.click(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Pair again…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pair Computer B again' });
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Address' }).value).toBe(
      '192.0.2.20',
    );
    await user.type(within(dialog).getByRole('textbox', { name: 'Pairing code' }), CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Pair again' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // One step: the entry keeps its id, color and place (replaceHostId).
    expect(commands(running)).toEqual([
      {
        name: 'hosts.add',
        address: '192.0.2.20',
        port: 4713,
        code: CODE,
        displayName: 'Computer B',
        replaceHostId: DEMO_HOSTS.b,
      },
    ]);
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).dataset.status).toBe('connected');
    });
    expect(rows().map((element) => element.dataset.hostRow)).toEqual([DEMO_HOSTS.b, DEMO_HOSTS.c]);
  });
});

describe('ControlPart: security of the pairing (WP-124, WP-76 §B.15)', () => {
  const notice = (
    kind: RemoteHostNotice['kind'],
    address: string | null = '192.0.2.66',
  ): RemoteHostNotice => ({
    kind,
    at: '2026-10-15T08:00:00.000Z',
    address,
  });

  it.each([
    ['misuse', 'Pairing deleted because of misuse', 'Computer B deleted the pairing on '],
    ['foreign_instance', 'Foreign process in the pairing', 'most recently on '],
    ['expired', 'Pairing expired', 'Computer B'],
    ['address_changed', 'New address of this computer', '192.0.2.66'],
  ] as const)('notice %s: says what happened, until it is confirmed here', async (kind, title, text) => {
    const running = await start();
    patchHost(running, DEMO_HOSTS.b, { notice: notice(kind) });
    const shown = await slotOf(DEMO_HOSTS.b, 'host-notice');
    expect(shown.dataset.notice).toBe(kind);
    expect(shown.textContent).toContain(title);
    expect(shown.textContent).toContain(text);
    expect(shown.textContent).not.toMatch(/[{}]/);
    expect(row(DEMO_HOSTS.c).querySelector('[data-slot="host-notice"]')).toBeNull();
    await userEvent.setup().click(within(shown).getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-notice"]')).toBeNull();
    });
    expect(commands(running)).toEqual([{ name: 'hosts.dismissNotice', hostId: DEMO_HOSTS.b }]);
  });

  it('a notice without an address says so; one that cannot be confirmed stays', async () => {
    const running = await start();
    patchHost(running, DEMO_HOSTS.b, { notice: notice('foreign_instance', null) });
    const shown = await slotOf(DEMO_HOSTS.b, 'host-notice');
    expect(shown.textContent).toContain('an unknown address');
    running.scenario.host.failNext('hosts.dismissNotice', makeError('INTERNAL_ERROR'));
    await userEvent.setup().click(within(shown).getByRole('button', { name: 'Got it' }));
    expect(await screen.findByText('The change was not saved.')).toBeTruthy();
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-notice"]')).not.toBeNull();
  });

  it('shows until when a pairing lasts; in the last 7 days it warns and offers to pair again', async () => {
    const running = await start();
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-expires"]')).toBeNull();
    patchHost(running, DEMO_HOSTS.b, { couplingExpiresAt: inDays(60) });
    expect((await slotOf(DEMO_HOSTS.b, 'host-expires')).textContent).toContain('Pairing valid until ');
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-expires-soon"]')).toBeNull();
    expect(within(row(DEMO_HOSTS.b)).queryByRole('button', { name: 'Pair again…' })).toBeNull();

    patchHost(running, DEMO_HOSTS.b, { couplingExpiresAt: inDays(7) });
    expect((await slotOf(DEMO_HOSTS.b, 'host-expires-soon')).textContent).toBe(
      'The pairing with Computer B expires in 7 days. Pair again with a new code from Computer B before.',
    );
    expect(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Reconnect' })).toBeTruthy();
    patchHost(running, DEMO_HOSTS.b, { couplingExpiresAt: inDays(1) });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-expires-soon"]')?.textContent).toContain(
        'expires in 1 day.',
      );
    });
    await userEvent.setup().click(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Pair again…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pair Computer B again' });
    await userEvent.setup().type(within(dialog).getByRole('textbox', { name: 'Pairing code' }), CODE);
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Pair again' }));
    // The new pairing lasts again – no warning left.
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-expires-soon"]')).toBeNull();
    });
    expect(commands(running)).toMatchObject([{ name: 'hosts.add', replaceHostId: DEMO_HOSTS.b }]);
  });

  it.each([
    ['misuse', 'The pairing with Computer B was deleted because of misuse.'],
    ['expired', 'The pairing with Computer B has expired.'],
    [undefined, 'Computer B'],
  ] as const)('pairing gone (%s): says why, no end of it, only "Pair again"', async (reason, text) => {
    const running = await start();
    act(() => {
      running.computers.revoke(DEMO_HOSTS.b);
    });
    patchHost(running, DEMO_HOSTS.b, {
      lastError: makeError('HOST_REVOKED', reason === undefined ? {} : { reason }),
      couplingExpiresAt: inDays(2),
    });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-hint"]')?.textContent).toContain(text);
    });
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-expires"]')).toBeNull();
    expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-expires-soon"]')).toBeNull();
    expect(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Pair again…' })).toBeTruthy();
    expect(within(row(DEMO_HOSTS.b)).queryByRole('button', { name: 'Reconnect' })).toBeNull();
  });

  it('another key at the address: never claims that the pairing was removed; both ways are offered', async () => {
    const running = await start();
    act(() => {
      running.computers.setReachable(DEMO_HOSTS.b, false);
    });
    patchHost(running, DEMO_HOSTS.b, { lastError: makeError('HOST_UNREACHABLE', { reason: 'key' }) });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-hint"]')?.textContent).toContain(
        'Computer B was paired anew, or it is another computer',
      );
    });
    expect(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Pair again…' })).toBeTruthy();
    expect(within(row(DEMO_HOSTS.b)).getByRole('button', { name: 'Reconnect' })).toBeTruthy();

    patchHost(running, DEMO_HOSTS.b, { lastError: makeError('HOST_UNREACHABLE', { reason: 'store' }) });
    await waitFor(() => {
      expect(row(DEMO_HOSTS.b).querySelector('[data-slot="host-hint"]')?.textContent).toContain(
        'cannot be read or saved on this computer',
      );
    });
    expect(within(row(DEMO_HOSTS.b)).queryByRole('button', { name: 'Pair again…' })).toBeNull();
  });

  it('pending removals: listed with the last error; giving up is asked first', async () => {
    const running = await start();
    expect(document.querySelector('[data-slot="multi-host-pendingRemovals"]')).toBeNull();
    patchState(running, {
      pendingRemovals: [
        samplePendingRemoval({
          hostId: 'computer-d',
          name: 'Computer D',
          lastError: makeError('HOST_UNREACHABLE', { reason: 'timeout' }),
        }),
        samplePendingRemoval({ hostId: 'computer-e', name: 'Computer E' }),
      ],
    });
    await screen.findByRole('list', { name: 'Pending removals' });
    expect(pendingRow('computer-d')?.querySelector('[data-slot="pending-error"]')?.textContent).toContain(
      'Last attempt: ',
    );
    expect(pendingRow('computer-e')?.querySelector('[data-slot="pending-error"]')).toBeNull();
    const user = userEvent.setup();
    const dropButton = (hostId: string) => {
      const found = pendingRow(hostId);
      if (found === null) throw new Error(`${hostId} missing`);
      return within(found).getByRole('button', { name: 'Give up…' });
    };
    await user.click(dropButton('computer-d'));
    const confirm = () => {
      const found = document.querySelector<HTMLElement>('[data-slot="pending-drop-confirm"]');
      if (found === null) throw new Error('confirmation missing');
      return found;
    };
    expect(confirm().textContent).toContain('Give up the pending removal of Computer D?');
    expect(confirm().textContent).toContain('The pairing stays on Computer D until it expires');
    await user.click(within(confirm()).getByRole('button', { name: 'Keep' }));
    expect(commands(running)).toEqual([]);

    await user.click(dropButton('computer-d'));
    running.scenario.host.failNext('hosts.dropPending', makeError('INTERNAL_ERROR'));
    await user.click(within(confirm()).getByRole('button', { name: 'Give up' }));
    expect(await screen.findByText('The pending removal was not given up.')).toBeTruthy();
    expect(pendingRow('computer-d')).not.toBeNull();
    await user.click(within(confirm()).getByRole('button', { name: 'Give up' }));
    await waitFor(() => {
      expect(pendingRow('computer-d')).toBeNull();
    });
    expect(document.querySelector('[data-slot="pending-drop-confirm"]')).toBeNull();
    expect(pendingRow('computer-e')).not.toBeNull();
    expect(commands(running)).toEqual([
      { name: 'hosts.dropPending', hostId: 'computer-d' },
      { name: 'hosts.dropPending', hostId: 'computer-d' },
    ]);
  });

  it('adding an address that is listed already: pairs that entry again with the same code', async () => {
    const running = await start();
    const dialog = await openAdd();
    const user = userEvent.setup();
    const field = (name: string) => within(dialog).getByRole('textbox', { name });
    await user.type(field('Name'), 'Another name');
    await user.type(field('Address'), '192.0.2.20');
    await user.type(field('Pairing code'), CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Pair and add' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Computer B already has this address and port.');
    await user.click(within(alert).getByRole('button', { name: 'Pair Computer B again' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // The entry keeps its id and name – nothing was added.
    expect(commands(running)).toMatchObject([
      { name: 'hosts.add', displayName: 'Another name' },
      { name: 'hosts.add', displayName: 'Computer B', replaceHostId: DEMO_HOSTS.b, code: CODE },
    ]);
    expect(rows().map((element) => element.dataset.hostRow)).toEqual([DEMO_HOSTS.b, DEMO_HOSTS.c]);
  });
});
