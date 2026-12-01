import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleRemoteAccessState, sampleRemoteNotice, sampleRemotePeer } from '@shared/samples';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { resetClientStore } from '@web/state/store';
import { localMultiHostCommands as commands } from './commands';

/**
 * WP-124 (WP-76 §B.15): what the section really sends. The flags that end something (`replace`, `stopWork`)
 * are only there when they were chosen – the server takes a missing one as "no".
 */

let running: RunningScenario | null = null;

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
});

async function sharing(): Promise<RunningScenario> {
  running = startScenario('empty', { select: null });
  const { host, connection } = running;
  host.multiHost = {};
  await vi.waitFor(() => {
    expect(connection.status()).toBe('open');
  });
  host.setHostState({
    ...host.hostState,
    multiHost: { ...host.hostState.multiHost, role: 'share' },
    remoteAccess: sampleRemoteAccessState({
      peer: sampleRemotePeer(),
      notices: [sampleRemoteNotice({ id: 'nt_1' })],
    }),
  });
  return running;
}

const sent = (scenario: RunningScenario) =>
  scenario.host.commands.filter((cmd) => cmd.name.startsWith('remoteAccess.'));

describe('localMultiHostCommands', () => {
  it('pair: `replace` only when it was asked for; without it a pairing is refused', async () => {
    const scenario = await sharing();
    await expect(commands.pair('control', false)).rejects.toMatchObject({
      error: { code: 'VALIDATION_FAILED', params: { reason: 'paired' } },
    });
    await commands.pair('manage', true);
    expect(sent(scenario)).toEqual([
      { name: 'remoteAccess.pair', level: 'control' },
      { name: 'remoteAccess.pair', level: 'manage', replace: true },
    ]);
  });

  it('unpair and renewKey: `stopWork` only when it was chosen', async () => {
    const scenario = await sharing();
    await commands.unpair(false);
    await commands.unpair(true);
    await commands.renewKey(false);
    await commands.renewKey(true);
    expect(sent(scenario)).toEqual([
      { name: 'remoteAccess.unpair' },
      { name: 'remoteAccess.unpair', stopWork: true },
      { name: 'remoteAccess.renewKey' },
      { name: 'remoteAccess.renewKey', stopWork: true },
    ]);
  });

  it('events: the filter of the log; dismissNotice: the notice that was seen', async () => {
    const scenario = await sharing();
    await commands.events('all');
    await commands.events('rejected');
    await commands.events('security');
    await commands.dismissNotice('nt_1');
    expect(sent(scenario)).toEqual([
      { name: 'remoteAccess.events', onlyRejected: false },
      { name: 'remoteAccess.events', onlyRejected: true },
      { name: 'remoteAccess.events', onlyRejected: false, onlySecurity: true },
      { name: 'remoteAccess.dismissNotice', noticeId: 'nt_1' },
    ]);
    expect(scenario.host.hostState.remoteAccess?.notices).toEqual([]);
  });
});
