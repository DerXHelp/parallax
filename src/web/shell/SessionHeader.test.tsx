import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import {
  SAMPLE_IDS,
  sampleContextGauge,
  sampleHostState,
  sampleStatusFacts,
  sampleSummary,
  sampleTime,
  sampleWorktreeRef,
} from '@shared/samples';
import { clientStore, emptyHostRecord, resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { SessionHeader, showsPermissionMode } from './SessionHeader';

const KEY = makeSessionKey(LOCAL_HOST_ID, SAMPLE_IDS.entry);

afterEach(() => {
  resetClientStore();
});

describe('SessionHeader layout (V3-05, WP-147)', () => {
  function showLong(patch: Partial<SessionSummary>): void {
    clientStore.setState({
      hosts: {
        [LOCAL_HOST_ID]: {
          ...emptyHostRecord(LOCAL_HOST_ID),
          hostState: sampleHostState(),
          summaries: {
            [SAMPLE_IDS.entry]: sampleSummary({
              title: 'Ein sehr langer Sessiontitel '.repeat(4).trim(),
              cwd: 'D:\\proj\\beta-mit-einem-sehr-langen-ordnernamen-fuer-den-lauf-der-kopfzeile',
              model: 'claude-opus-5-5',
              // Older than sampleHostState's SDK expects (2.1.296): the red badge shows.
              cliVersion: '2.1.200',
              permissionMode: 'acceptEdits',
              context: sampleContextGauge({ percentage: 40 }),
              ...patch,
            }),
          },
        },
      },
    });
    render(
      <TooltipProvider>
        <SessionHeader sessionKey={KEY} />
      </TooltipProvider>,
    );
  }

  it('only the paths shrink (with an ellipsis); CLI version, mode and context keep their width', () => {
    showLong({});
    const facts = document.querySelector<HTMLElement>('[data-slot="header-facts"]');
    if (facts === null) throw new Error('facts missing');
    const items = [...facts.children];
    expect(items).toHaveLength(4);
    for (const item of items) {
      // A fact that may shrink must truncate; everything else never shrinks (no overlap).
      const truncates = item.querySelector('.truncate') !== null;
      expect(truncates || item.classList.contains('shrink-0')).toBe(true);
    }
    const cli = document.querySelector('[data-slot="header-cli-version"]')?.parentElement;
    expect(cli?.classList.contains('shrink-0')).toBe(true);
    expect(cli?.classList.contains('min-w-0')).toBe(false);
    // WP-147: the facts give way long before the title, which keeps a minimum; the list never gets
    // narrower than its fixed facts (no min-w-0), the paths add nothing to that minimum.
    expect(facts.className).toContain('shrink-[100000000]');
    expect(facts.className.split(' ')).not.toContain('min-w-0');
    for (const path of facts.querySelectorAll('[data-slot="header-fact-path"]')) {
      expect(path.className).toContain('grid-cols-[minmax(0,max-content)]');
    }
    const title = screen.getByRole('heading', { level: 1 }).className.split(' ');
    expect(title).toEqual(expect.arrayContaining(['min-w-24', 'shrink', 'truncate']));
  });

  it('WP-147: what shows follows the width of the bar (container queries), not of the window', () => {
    showLong({});
    const bar = document.querySelector<HTMLElement>('[data-slot="session-bar"]');
    expect(bar?.className).toContain('@container/bar');
    expect(document.querySelector('[data-slot="header-status"]')?.className).toContain('@3xl/bar:inline');
    const context = document.querySelector('[data-slot="header-context"]')?.closest('dd')?.parentElement;
    expect(context?.className).toContain('@md/bar:flex');
  });

  it('WP-167: an open decision in the session line says the status – it does not stand there twice', () => {
    const status = sampleStatusFacts({
      runState: 'working',
      decisions: {
        permission: 1,
        question: 0,
        plan: 0,
        elicitation: 0,
        expired: 0,
        oldestKind: 'permission',
        oldestAt: sampleTime(1),
      },
    });
    showLong({
      status,
      activity: { kind: 'tool', tool: 'Bash', target: 'pnpm test', awaiting: true },
    });
    expect(document.querySelector('[data-slot="header-line"]')?.textContent).toContain(
      'Waiting for approval',
    );
    expect(document.querySelector('[data-slot="header-status"]')).toBeNull();
  });

  it('WP-147: no model, no effort; a fitting CLI version and the normal mode stay out', () => {
    showLong({ cliVersion: '2.1.300', permissionMode: 'default', effort: 'high' });
    expect(document.querySelector('[data-slot="header-model"]')).toBeNull();
    expect(document.querySelector('[data-slot="header-effort"]')).toBeNull();
    expect(document.querySelector('[data-slot="header-cli-version"]')).toBeNull();
    expect(document.querySelector('[data-slot="header-mode"]')).toBeNull();
    expect(document.querySelector('[data-slot="header-facts"]')?.textContent).not.toContain(
      'claude-opus-5-5',
    );
  });
});

describe('showsPermissionMode (WP-147)', () => {
  it('only a mode that differs from the normal one – and always "Bypass permissions"', () => {
    expect(showsPermissionMode(null, null)).toBe(false);
    expect(showsPermissionMode('default', null)).toBe(false);
    expect(showsPermissionMode('acceptEdits', null)).toBe(true);
    expect(showsPermissionMode('acceptEdits', 'acceptEdits')).toBe(false);
    expect(showsPermissionMode('default', 'plan')).toBe(true);
    expect(showsPermissionMode('bypassPermissions', 'bypassPermissions')).toBe(true);
  });
});

describe('SessionHeader folder (WP41-02)', () => {
  function showCwd(cwd: string): void {
    clientStore.setState({
      hosts: {
        [LOCAL_HOST_ID]: {
          ...emptyHostRecord(LOCAL_HOST_ID),
          hostState: sampleHostState(),
          summaries: { [SAMPLE_IDS.entry]: sampleSummary({ cwd }) },
        },
      },
    });
  }

  function headerPath(): HTMLElement {
    const element = document.querySelector<HTMLElement>('[data-slot="header-path"]');
    if (element === null) throw new Error('no folder in the header');
    return element;
  }

  it('sibling project folders under one long folder stay apart: the last segment never shrinks', () => {
    showCwd('C:\\Users\\me\\AppData\\Local\\Temp\\parallax-live2-20261018-183959\\p1');
    render(
      <TooltipProvider>
        <SessionHeader sessionKey={KEY} />
      </TooltipProvider>,
    );
    expect(headerPath().textContent).toBe('parallax-live2-20261018-183959\\p1');
    const head = headerPath().querySelector('[data-slot="path-head"]');
    expect(head?.textContent).toBe('parallax-live2-20261018-183959');
    expect(head?.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    const last = headerPath().querySelector('[data-slot="path-last"]');
    expect(last?.textContent).toBe('\\p1');
    expect(last?.className.split(' ')).toContain('shrink-0');
  });
});

describe('SessionHeader working directory (WP-130, ADR-275)', () => {
  function show(workDir: string | null): void {
    clientStore.setState({
      hosts: {
        [LOCAL_HOST_ID]: {
          ...emptyHostRecord(LOCAL_HOST_ID),
          hostState: sampleHostState(),
          summaries: { [SAMPLE_IDS.entry]: sampleSummary({ cwd: 'D:\\work\\sample', workDir }) },
        },
      },
    });
  }

  it("shows the CLI's worktree next to the start folder (which stays); nothing without one", () => {
    show('D:\\work\\sample\\.claude\\worktrees\\fix-login');
    const { unmount } = render(
      <TooltipProvider>
        <SessionHeader sessionKey={KEY} />
      </TooltipProvider>,
    );
    expect(document.querySelector('[data-slot="header-path"]')?.textContent).toBe('work\\sample');
    const workDir = document.querySelector('[data-slot="header-workdir"]');
    expect(workDir?.textContent).toBe('worktrees\\fix-login');
    // The item may shrink: it truncates (the layout rule of V3-05).
    expect(workDir?.querySelector('.truncate')).not.toBeNull();
    unmount();
    show(null);
    render(
      <TooltipProvider>
        <SessionHeader sessionKey={KEY} />
      </TooltipProvider>,
    );
    expect(document.querySelector('[data-slot="header-workdir"]')).toBeNull();
  });
});

describe('SessionHeader worktree ports and live line (WP-151)', () => {
  function show(patch: Partial<SessionSummary>): void {
    clientStore.setState({
      hosts: {
        [LOCAL_HOST_ID]: {
          ...emptyHostRecord(LOCAL_HOST_ID),
          hostState: sampleHostState(),
          summaries: { [SAMPLE_IDS.entry]: sampleSummary(patch) },
        },
      },
    });
    render(
      <TooltipProvider>
        <SessionHeader sessionKey={KEY} />
      </TooltipProvider>,
    );
  }

  it('a live worktree with a port block shows its ports as a fixed-width fact', () => {
    const worktree = sampleWorktreeRef({ portBase: 41020 });
    show({ cwd: worktree.path, worktree });
    const ports = document.querySelector<HTMLElement>('[data-slot="header-ports"]');
    expect(ports?.textContent).toBe('41020–41029');
    const item = ports?.parentElement;
    expect(item?.classList.contains('shrink-0')).toBe(true);
    expect(item?.className).toContain('@xl/bar:flex');
    expect(item?.querySelector('dt')?.textContent).toBe('Worktree ports');
  });

  it('no ports without a block or once the worktree is removed', () => {
    const worktree = sampleWorktreeRef({ portBase: null });
    show({ cwd: worktree.path, worktree });
    expect(document.querySelector('[data-slot="header-ports"]')).toBeNull();
    cleanup();
    resetClientStore();
    show({ worktree: sampleWorktreeRef({ removedAt: sampleTime(9) }) });
    expect(document.querySelector('[data-slot="header-ports"]')).toBeNull();
  });

  it('a tool that waits for a decision reads "Waiting for approval: …"', () => {
    show({
      activity: { kind: 'tool', tool: 'Bash', target: 'pnpm test', awaiting: true },
      status: sampleStatusFacts({ runState: 'working' }),
    });
    expect(document.querySelector('[data-slot="header-line"]')?.textContent).toContain(
      'Waiting for approval: pnpm test',
    );
  });
});
