/**
 * WP-160: the host of the dialog "Schedules" in the AppShell (`SchedulesHost`) – takes the request
 * `schedules` only when features/schedules filled the slot, hands a further request to the open dialog
 * (`seq` + 1, no new mount) and closes on `onClose`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { sampleId } from '@shared/samples';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { resetClientStore } from '@web/state/store';
import { AppShell } from './AppShell';
import { requestShell } from './requests';
import { FeatureSlotsProvider, type SchedulesSlotProps } from './slots';

// The whole shell renders per test (see render-isolation.test.tsx).
vi.setConfig({ testTimeout: 30_000 });

let running: RunningScenario | null = null;
const life = { mounts: 0, unmounts: 0 };

function TestSchedules({ request, seq, onClose }: SchedulesSlotProps) {
  useEffect(() => {
    life.mounts++;
    return () => {
      life.unmounts++;
    };
  }, []);
  return (
    <div role="dialog" aria-label="Schedules">
      <span>seq {seq}</span>
      <span>host {request.hostId ?? 'none'}</span>
      <span>schedule {request.scheduleId ?? 'none'}</span>
      <span>draft {request.draft?.cwd ?? 'none'}</span>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

// Reset before each test: the render of the previous test unmounts after this file's afterEach.
beforeEach(() => {
  life.mounts = 0;
  life.unmounts = 0;
});

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
});

async function start(withSlot: boolean): Promise<void> {
  running = startScenario('overview');
  const shell = <AppShell />;
  render(
    withSlot ? (
      <FeatureSlotsProvider slots={{ Schedules: TestSchedules }}>{shell}</FeatureSlotsProvider>
    ) : (
      shell
    ),
  );
  await screen.findByRole('heading', { level: 1, name: 'Sample session' });
}

function ask(request: Parameters<typeof requestShell>[0]): boolean {
  let taken = false;
  act(() => {
    taken = requestShell(request);
  });
  return taken;
}

describe('SchedulesHost (WP-160)', () => {
  it('without features/schedules (placeholder) nobody takes the request', async () => {
    await start(false);
    expect(ask({ kind: 'schedules' })).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Schedules' })).toBeNull();
  });

  it('renders the slot on the request; a further request replaces it without a new mount', async () => {
    await start(true);
    expect(screen.queryByRole('dialog', { name: 'Schedules' })).toBeNull();
    expect(life.mounts).toBe(0);

    expect(ask({ kind: 'schedules', hostId: LOCAL_HOST_ID })).toBe(true);
    const dialog = screen.getByRole('dialog', { name: 'Schedules' });
    expect(dialog.textContent).toContain('seq 1');
    expect(dialog.textContent).toContain(`host ${LOCAL_HOST_ID}`);
    expect(dialog.textContent).toContain('schedule none');

    const scheduleId = sampleId('sc', 1);
    expect(ask({ kind: 'schedules', hostId: LOCAL_HOST_ID, scheduleId })).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Schedules' }).textContent).toContain('seq 2');
    expect(screen.getByRole('dialog', { name: 'Schedules' }).textContent).toContain(`schedule ${scheduleId}`);

    expect(ask({ kind: 'schedules', draft: { cwd: 'D:\\work\\sample', worktree: true } })).toBe(true);
    const replaced = screen.getByRole('dialog', { name: 'Schedules' });
    expect(replaced.textContent).toContain('seq 3');
    expect(replaced.textContent).toContain('host none');
    expect(replaced.textContent).toContain('draft D:\\work\\sample');
    expect(life).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('onClose closes the dialog; the next request opens it anew (seq from 1)', async () => {
    await start(true);
    ask({ kind: 'schedules' });
    ask({ kind: 'schedules' });
    expect(screen.getByRole('dialog', { name: 'Schedules' }).textContent).toContain('seq 2');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Schedules' })).toBeNull();
    expect(life).toEqual({ mounts: 1, unmounts: 1 });

    expect(ask({ kind: 'schedules' })).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Schedules' }).textContent).toContain('seq 1');
    expect(life).toEqual({ mounts: 2, unmounts: 1 });
  });
});
