/** WP-164 (ADR-325): the presentation mode in the settings – switch and marked projects. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import type { PresentationSettings } from '@shared/model';
import { sampleSettings } from '@shared/samples';
import { selectPresentation } from '@web/state/presentation';
import { clientStore, resetClientStore } from '@web/state/store';
import { PresentationField } from './PresentationField';

afterEach(() => {
  resetClientStore();
});

const SHOP = 'D:\\work\\shop';
const LAB = '/srv/lab';

function setPresentation(presentation: PresentationSettings): void {
  clientStore.setState({ localSettings: sampleSettings({ presentation }) });
}

const presentation = () => selectPresentation(clientStore.getState());

describe('PresentationField (WP-164)', () => {
  it('lists the marked projects while the mode is off; "Remove" takes one off', () => {
    setPresentation({
      active: false,
      hiddenProjects: [
        { hostId: LOCAL_HOST_ID, path: SHOP },
        { hostId: 'computer-b', path: LAB },
      ],
    });
    render(<PresentationField />);
    const list = screen.getByRole('list', { name: 'Projects hidden while presenting' });
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining(SHOP),
      expect.stringContaining('Computer not connected'),
    ]);
    fireEvent.click(within(list).getByRole('button', { name: 'Show shop while presenting' }));
    expect(presentation().hiddenProjects).toEqual([{ hostId: 'computer-b', path: LAB }]);
  });

  it('the switch turns the mode on; then only the count shows', () => {
    setPresentation({ active: false, hiddenProjects: [{ hostId: LOCAL_HOST_ID, path: SHOP }] });
    render(<PresentationField />);
    const toggle = screen.getByRole('switch', { name: 'Presentation mode' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    act(() => {
      fireEvent.click(toggle);
    });
    expect(presentation().active).toBe(true);
    expect(screen.queryByRole('list')).toBeNull();
    expect(document.body.textContent).not.toContain(SHOP);
    expect(document.body.textContent).toContain('1 project marked.');
  });

  it('says so when nothing is marked', () => {
    setPresentation({ active: false, hiddenProjects: [] });
    render(<PresentationField />);
    expect(screen.getByText('No project is marked.')).toBeTruthy();
  });
});
