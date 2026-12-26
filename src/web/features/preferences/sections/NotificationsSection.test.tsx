import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@web/i18n';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { useHostState } from '@web/state/hooks';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { useSettingsEditor } from '../state/settings-editor';
import { NotificationsSection } from './NotificationsSection';

/** WP-160 (§4.10): the notices about plans follow the row "Error" – the section says so. */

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
  const editor = useSettingsEditor();
  const hostState = useHostState();
  if (hostState === null) return null;
  return <NotificationsSection editor={editor} hostState={hostState} />;
}

async function start(schedules: boolean): Promise<HTMLElement> {
  running = startScenario('empty', { select: null });
  const scenario = running;
  act(() => {
    scenario.host.setHostState({
      ...scenario.host.hostState,
      features: { ...scenario.host.hostState.features, schedules },
    });
  });
  render(
    <TooltipProvider>
      <Section />
    </TooltipProvider>,
  );
  return waitFor(() => {
    const events = document.querySelector<HTMLElement>('[data-setting="events"]');
    if (events === null) throw new Error('events missing');
    return events;
  });
}

describe('notifications: the plans (WP-160)', () => {
  it('a computer with plans: the description of the events names the row "Error"', async () => {
    const events = await start(true);
    expect(events.textContent).toContain(
      'Notices about schedules (missed, skipped or failed runs) follow the row “Error”.',
    );
    act(() => {
      setLanguage('de');
    });
    await waitFor(() => {
      expect(events.textContent).toContain(
        'Meldungen zu Zeitplänen (verpasste, ausgelassene oder gescheiterte Termine) folgen der Zeile „Fehler“.',
      );
    });
  });

  it('a computer without plans: no word about them', async () => {
    const events = await start(false);
    expect(events.textContent).toContain('Parallax shows every notification only once.');
    expect(events.textContent).not.toContain('schedules');
  });
});
