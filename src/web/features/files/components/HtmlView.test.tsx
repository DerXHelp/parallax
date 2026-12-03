import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { HtmlView } from './HtmlView';

afterEach(() => {
  cleanup();
});

function frame(): HTMLIFrameElement | null {
  return document.querySelector('iframe');
}

describe('HtmlView (WP-129, ADR-271)', () => {
  it('a second load means the page navigated away: the frame goes, a notice offers to reload', async () => {
    const user = userEvent.setup();
    render(<HtmlView src="fake:///page" name="report.html" version={1} external onOpenDefault={null} />);
    const first = frame();
    if (first === null) throw new Error('frame missing');
    expect(first.getAttribute('sandbox')).toBe('allow-scripts');
    fireEvent.load(first);
    expect(frame()).toBe(first);
    expect(document.querySelector('[data-slot="html-external"]')).not.toBeNull();

    // The page followed a link or redirected itself.
    fireEvent.load(first);
    expect(frame()).toBeNull();
    expect(document.querySelector('[data-slot="html-left"]')?.textContent).toContain(
      'The page tried to open another address.',
    );
    expect(document.querySelector('[data-slot="html-external"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Reload page' }));
    const again = frame();
    expect(again).not.toBeNull();
    expect(again).not.toBe(first);
    if (again === null) throw new Error('frame missing');
    fireEvent.load(again);
    expect(frame()).toBe(again);
  });

  it('the notice also offers the default program (the browser) when the host allows it', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(
      <HtmlView
        src="fake:///page"
        name="report.html"
        version={1}
        external={false}
        onOpenDefault={() => {
          opened.push('default');
        }}
      />,
    );
    const first = frame();
    if (first === null) throw new Error('frame missing');
    fireEvent.load(first);
    fireEvent.load(first);
    await user.click(screen.getByRole('button', { name: 'Open with default program' }));
    expect(opened).toEqual(['default']);
  });

  it('a new version of the file mounts a fresh frame with its own count', () => {
    const { rerender } = render(
      <HtmlView src="fake:///page" name="report.html" version={1} external={false} onOpenDefault={null} />,
    );
    const first = frame();
    if (first === null) throw new Error('frame missing');
    fireEvent.load(first);
    rerender(
      <HtmlView src="fake:///page" name="report.html" version={2} external={false} onOpenDefault={null} />,
    );
    const second = frame();
    if (second === null) throw new Error('frame missing');
    expect(second).not.toBe(first);
    fireEvent.load(second);
    expect(frame()).toBe(second);
    expect(document.querySelector('[data-slot="html-left"]')).toBeNull();
  });
});
