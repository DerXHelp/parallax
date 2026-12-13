import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_HOST_FEATURES, type HostState, type SettingsPatch } from '@shared/model';
import { sampleHostState, sampleSettings } from '@shared/samples';
import { TooltipProvider } from '@web/ui/tooltip';
import type { SettingsEditor } from '../state/settings-editor';
import { SessionsSection } from './SessionsSection';

/** WP-115: the idle-sleep hint names pinned sessions on a computer with the overview additions. */

const editor: SettingsEditor = {
  settings: sampleSettings(),
  save: () => undefined,
  error: null,
  dismissError: () => undefined,
};

afterEach(() => {
  cleanup();
});

function show(hostState: HostState | null): string {
  cleanup();
  render(
    <TooltipProvider>
      <SessionsSection editor={editor} hostState={hostState} />
    </TooltipProvider>,
  );
  const toggle = screen.getByRole('switch', { name: 'Put idle sessions to sleep' });
  const id = toggle.getAttribute('aria-describedby') ?? '';
  return document.getElementById(id)?.textContent ?? '';
}

describe('settings section "Sessions" (WP-115)', () => {
  it('"Pinned sessions do not fall asleep" only with features.overview', () => {
    const withOverview = show(
      sampleHostState({
        features: {
          git: false,
          search: false,
          overview: true,
          favorites: false,
          folderIcons: false,
          planReplace: false,
          planReview: false,
          textQuestions: false,
          schedules: false,
          schedulesV2: false,
        },
      }),
    );
    expect(withOverview).toContain('A session shown in a window in front never sleeps.');
    expect(withOverview).toContain('Pinned sessions do not fall asleep.');
  });

  it('an older computer (no overview feature) keeps the plain hint', () => {
    expect(show(sampleHostState())).not.toContain('Pinned sessions');
    expect(show(null)).not.toContain('Pinned sessions');
  });
});

describe('settings section "Sessions": questions in text (WP-159)', () => {
  function withFeature(): HostState {
    return sampleHostState({ features: { ...NO_HOST_FEATURES, textQuestions: true } });
  }

  it('the switch only on a computer that detects questions in text', () => {
    show(sampleHostState());
    expect(screen.queryByRole('switch', { name: 'Detect questions in text' })).toBeNull();
    show(null);
    expect(screen.queryByRole('switch', { name: 'Detect questions in text' })).toBeNull();
    show(withFeature());
    const toggle = screen.getByRole('switch', { name: 'Detect questions in text' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    const hint = document.getElementById(toggle.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(hint).toContain('Questions in text');
  });

  it('saves the setting', async () => {
    const saved: SettingsPatch[] = [];
    render(
      <TooltipProvider>
        <SessionsSection
          editor={{
            ...editor,
            save: (patch) => {
              saved.push(patch);
            },
          }}
          hostState={withFeature()}
        />
      </TooltipProvider>,
    );
    await userEvent.setup().click(screen.getByRole('switch', { name: 'Detect questions in text' }));
    expect(saved).toEqual([{ textQuestionDetection: false }]);
  });
});
