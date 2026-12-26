/**
 * WP-156 in the transcript: CLAUDE_TERMS_PENDING shows the text of its reason (where to answer the updated
 * Consumer Terms) and, with an http(s) `params.url`, "Open claude.ai" – the page opens through
 * `openExternalLink` (here without an installed opener: `window.open`). CLAUDE_RESUME_NOT_FOUND and the
 * reasons of CLAUDE_STARTUP_FAILED have their own texts.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import { SAMPLE_IDS, sampleSystemItems } from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { resetClientStore } from '@web/state/store';
import { resetExpansion } from '../state/expansion';
import { SystemRow } from './SystemRow';

afterEach(() => {
  setLanguage('en');
  resetClientStore();
  resetExpansion();
  vi.restoreAllMocks();
});

const KEY = `${LOCAL_HOST_ID}:${SAMPLE_IDS.entry}`;
const URL = 'https://claude.ai/terms';

function renderError(...args: Parameters<typeof makeError>) {
  return render(<SystemRow item={sampleSystemItems.error({ error: makeError(...args) })} sessionKey={KEY} />);
}

describe('Consumer Terms at start (WP-156)', () => {
  it('accept on the web: text of the reason and "Open claude.ai" opens the link', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderError('CLAUDE_TERMS_PENDING', { reason: 'consumer_terms_accept_on_web', url: URL });
    expect(screen.getByText(/Accept them on claude\.ai/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open claude.ai' }));
    expect(open).toHaveBeenCalledWith(URL, '_blank', 'noopener,noreferrer');
  });

  it('review in a terminal, a missing or non-http link: no button (German text)', () => {
    setLanguage('de');
    const { unmount } = renderError('CLAUDE_TERMS_PENDING', { reason: 'consumer_terms_review_in_terminal' });
    expect(screen.getByText(/Starte claude einmal in einem Terminal/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'claude.ai öffnen' })).toBeNull();
    unmount();
    renderError('CLAUDE_TERMS_PENDING', {
      reason: 'consumer_terms_accept_on_web',
      url: 'javascript:alert(1)',
    });
    expect(screen.queryByRole('button', { name: 'claude.ai öffnen' })).toBeNull();
  });

  it('a link on another code gets no button', () => {
    renderError('CLAUDE_STARTUP_FAILED', { reason: 'consumer_terms_accept_on_web', url: URL });
    expect(screen.queryByRole('button', { name: 'Open claude.ai' })).toBeNull();
  });
});

describe('other startup failures (WP-156)', () => {
  it('resume target not found and reasons of CLAUDE_STARTUP_FAILED have their own texts', () => {
    const { unmount } = renderError('CLAUDE_RESUME_NOT_FOUND', { reason: 'resume_target_not_found' });
    expect(screen.getByText(/cannot find the conversation to resume/)).toBeTruthy();
    unmount();
    const root = renderError('CLAUDE_STARTUP_FAILED', { reason: 'bypass_root' });
    expect(screen.getByText(/while it runs as root/)).toBeTruthy();
    root.unmount();
    renderError('CLAUDE_STARTUP_FAILED', { reason: 'initialize_not_first' });
    expect(screen.getByText('Claude Code failed to start.')).toBeTruthy();
  });
});

describe('a crash (WP-167)', () => {
  it('says that the next message continues the session – only there', async () => {
    const { unmount } = renderError('CLAUDE_PROCESS_CRASHED');
    expect(await screen.findByText('Your next message continues the session.')).toBeTruthy();
    unmount();
    renderError('TURN_FAILED', { subtype: 'error_during_execution' });
    expect(document.querySelector('[data-slot="crash-continue"]')).toBeNull();
  });
});
