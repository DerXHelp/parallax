import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StartSessionSummary } from './components/StartSessionSummary';
import { START_SESSION_TOOL_NAME, startSessionInput } from './lib/start-session';

describe('start_session (WP-165)', () => {
  it('reads only its own tool; an unreadable input falls back to JSON', () => {
    expect(startSessionInput('Bash', { folder: 'D:\\x' })).toBeNull();
    expect(startSessionInput(START_SESSION_TOOL_NAME, { folder: 1 })).toBeNull();
    expect(startSessionInput(START_SESSION_TOOL_NAME, { folder: 'D:\\x', title: ' ' })).toEqual({
      folder: 'D:\\x',
      createFolder: false,
      title: null,
      prompt: null,
    });
  });

  it('shows folder, whether it is created, title and the whole first message', () => {
    const prompt = `Plan the garden.\n${'x'.repeat(900)}`;
    render(
      <StartSessionSummary input={{ folder: 'D:\\garden', createFolder: true, title: 'Garden', prompt }} />,
    );
    expect(screen.getByText('Folder (created if missing)')).toBeTruthy();
    expect(screen.getByText('D:\\garden')).toBeTruthy();
    expect(screen.getByText('Garden')).toBeTruthy();
    expect(document.querySelector('[data-field="prompt"] dd')?.textContent).toBe(prompt);
  });

  it('says when the session starts without a message', () => {
    render(
      <StartSessionSummary
        input={{ folder: 'D:\\garden', createFolder: false, title: null, prompt: null }}
      />,
    );
    expect(screen.getByText('None – the session waits for you.')).toBeTruthy();
  });
});
