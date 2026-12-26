import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu';

/** Lets Radix see an exit animation: the closed menu stays mounted until `animationend`. */
const ANIMATIONS = `
  [data-slot='dropdown-menu-content'][data-state='open'] { animation-name: enter; }
  [data-slot='dropdown-menu-content'][data-state='closed'] { animation-name: exit; }
`;

let style: HTMLStyleElement;
beforeEach(() => {
  style = document.createElement('style');
  style.textContent = ANIMATIONS;
  document.head.append(style);
});
afterEach(() => {
  style.remove();
});

const content = () => document.querySelector('[data-slot="dropdown-menu-content"]');

/** Radix starts listening for outside presses in a timeout after the menu mounts. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openThenChoose(): Promise<HTMLElement> {
  render(
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <p>Elsewhere</p>
    </>,
  );
  const trigger = screen.getByRole('button', { name: 'More' });
  fireEvent.pointerDown(trigger, { button: 0 });
  await settle();
  expect(content()?.getAttribute('data-state')).toBe('open');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
  await settle();
  // Closed, but still mounted for its exit animation.
  expect(content()?.getAttribute('data-state')).toBe('closed');
  return trigger;
}

describe('DropdownMenu (ui)', () => {
  it('opens again when its trigger is pressed during the exit animation', async () => {
    const trigger = await openThenChoose();
    fireEvent.pointerDown(trigger, { button: 0 });
    await settle();
    expect(content()?.getAttribute('data-state')).toBe('open');
  });

  it('still closes on a press anywhere else after that', async () => {
    const trigger = await openThenChoose();
    fireEvent.pointerDown(trigger, { button: 0 });
    await settle();
    fireEvent.pointerDown(screen.getByText('Elsewhere'), { button: 0 });
    await settle();
    expect(content()?.getAttribute('data-state')).toBe('closed');
  });
});
