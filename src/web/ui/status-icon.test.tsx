import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISPLAY_STATUS_KINDS } from '@shared/status';
import { setLanguage, translate } from '@web/i18n';
import { Gauge, gaugeLevel } from './gauge';
import { CALM_SPIN_DURATION, STATUS_PRESENTATION, StatusIcon } from './status-icon';

// The first test renders every status icon: 0.4 s in a full `pnpm test`, over 3 s when several
// runs load the machine (docs/wp/FLAKES.md).
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  act(() => {
    setLanguage('en');
  });
});

describe('StatusIcon', () => {
  it('has an icon and a text for every display status (never color only)', () => {
    for (const kind of DISPLAY_STATUS_KINDS) {
      expect(STATUS_PRESENTATION[kind].icon).toBeTruthy();
      const { container, unmount } = render(<StatusIcon kind={kind} />);
      expect(container.querySelector(`[data-status="${kind}"] svg`)).not.toBeNull();
      expect(screen.getByText(translate('en', `status.${kind}`)).className).toContain('sr-only');
      unmount();
    }
  });

  it('gives needs-resume its own icon', () => {
    const live = new Set([
      STATUS_PRESENTATION['needs-permission'].icon,
      STATUS_PRESENTATION['needs-answer'].icon,
      STATUS_PRESENTATION['needs-review'].icon,
    ]);
    expect(live.has(STATUS_PRESENTATION['needs-resume'].icon)).toBe(false);
  });

  it('WP-126 calm: spinning icons turn slowly, only motion-safe; nothing else moves', () => {
    const motionOf = (kind: (typeof DISPLAY_STATUS_KINDS)[number], calm = true) => {
      const { container, unmount } = render(<StatusIcon kind={kind} calm={calm} />);
      const root = container.querySelector<HTMLElement>('[data-slot="status-icon"]');
      const svg = container.querySelector<SVGElement>('svg');
      const classes = svg?.getAttribute('class')?.split(/\s+/) ?? [];
      const result = {
        spin: root?.dataset.spin ?? null,
        duration: svg?.style.animationDuration ?? '',
        animations: classes.filter((c) => c.includes('animate-')),
        extra: container.querySelectorAll('[data-slot="status-icon"] > :not(svg)').length,
      };
      unmount();
      return result;
    };
    for (const kind of ['working', 'starting'] as const) {
      expect(motionOf(kind)).toEqual({
        spin: 'slow',
        duration: CALM_SPIN_DURATION,
        animations: ['motion-safe:animate-spin'],
        // Only the screen-reader text next to the icon – no pulsing disc.
        extra: 1,
      });
    }
    for (const kind of ['background', 'idle', 'done', 'sleeping', 'needs-permission', 'error'] as const) {
      expect(motionOf(kind)).toMatchObject({ spin: null, duration: '', animations: [] });
    }
    // Without `calm` (header, decision cards): the regular spin.
    expect(motionOf('working', false)).toMatchObject({
      spin: null,
      duration: '',
      animations: ['motion-safe:animate-spin'],
    });
  });

  it('shows the label visibly on request and follows the language', () => {
    render(<StatusIcon kind="needs-review" showLabel />);
    expect(screen.getByText('Plan ready for review').className).not.toContain('sr-only');
    act(() => {
      setLanguage('de');
    });
    expect(screen.getByText('Plan prüfen')).toBeTruthy();
  });
});

describe('Gauge', () => {
  it('maps levels at 70 % and 85 % and exposes a meter', () => {
    expect([gaugeLevel(69), gaugeLevel(70), gaugeLevel(84), gaugeLevel(85)]).toEqual([
      'normal',
      'warning',
      'warning',
      'danger',
    ]);
    render(<Gauge value={72} label="Context" />);
    const meter = screen.getByRole('meter', { name: 'Context' });
    expect(meter.getAttribute('aria-valuenow')).toBe('72');
    expect(meter.dataset.level).toBe('warning');
    expect(screen.getByText('72%')).toBeTruthy();
  });
});
