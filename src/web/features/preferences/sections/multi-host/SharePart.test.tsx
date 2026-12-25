import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@web/i18n';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { useHostState } from '@web/state/hooks';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { MultiHostSection } from '../MultiHostSection';
import { MultiHostCommandsProvider } from './commands';
import { createFakeMultiHost } from './fake-commands';
import { multiHostVariant } from './MultiHostDemo';

/**
 * WP-160 (§4.11): part "Share" says that a plan a managing computer created here keeps running after
 * unpairing, and that ending the running Claude work pauses it – only on a computer with plans.
 */

vi.setConfig({ testTimeout: 60_000 });

let running: RunningScenario | null = null;

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
  act(() => {
    setLanguage('en');
  });
});

function Section() {
  const hostState = useHostState();
  return <MultiHostSection hostState={hostState} />;
}

async function start(schedules: boolean): Promise<void> {
  running = startScenario('empty', { select: null });
  const scenario = running;
  const paired = multiHostVariant(scenario.host.hostState, 'paired');
  act(() => {
    scenario.host.setHostState({ ...paired, features: { ...paired.features, schedules } });
  });
  const fake = createFakeMultiHost(scenario.host);
  render(
    <TooltipProvider>
      <MultiHostCommandsProvider value={fake.commands}>
        <Section />
      </MultiHostCommandsProvider>
    </TooltipProvider>,
  );
  await waitFor(() => {
    expect(document.querySelector('[data-slot="multi-host-share"]')).not.toBeNull();
  });
}

function sentence(): string | null {
  return document.querySelector('[data-slot="share-schedules"]')?.textContent ?? null;
}

describe('part "Share": plans after unpairing (WP-160)', () => {
  it('a computer with plans: they keep running, "End running Claude work" pauses them (also German)', async () => {
    await start(true);
    expect(sentence()).toBe(
      'Schedules that a managing computer created here keep running after the pairing is removed. “End running Claude work on this computer” pauses all schedules of this computer.',
    );
    // Below the paired computer.
    expect(screen.getByRole('button', { name: 'Remove pairing…' })).toBeTruthy();
    act(() => {
      setLanguage('de');
    });
    await waitFor(() => {
      expect(sentence()).toBe(
        'Zeitpläne, die ein verwaltender Rechner hier angelegt hat, laufen nach dem Aufheben der Kopplung weiter. „Laufende Claude-Arbeit auf diesem Rechner beenden“ pausiert alle Zeitpläne dieses Rechners.',
      );
    });
  });

  it('a computer without plans: no word about them', async () => {
    await start(false);
    expect(sentence()).toBeNull();
  });
});
