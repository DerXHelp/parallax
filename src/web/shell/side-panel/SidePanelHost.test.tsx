import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { SAMPLE_IDS, sampleId } from '@shared/samples';
import { toScreenPx } from '@web/lib/zoom';
import { TooltipProvider } from '@web/ui/tooltip';
import { requestShell } from '../requests';
import { installShortcutListener } from '../shortcuts';
import { FeatureSlotsProvider, type FeatureSlots } from '../slots';
import { SidePanelHost } from './SidePanelHost';
import {
  closeSidePanel,
  getSidePanelFile,
  getSidePanelSubagent,
  getSidePanelTab,
  resetSidePanelState,
  SIDE_PANEL_HISTORY_MAX,
} from './state';
import { SIDE_PANEL_MIN_WIDTH, SIDE_PANEL_WIDTH_KEY } from './width';

const KEY = makeSessionKey(LOCAL_HOST_ID, SAMPLE_IDS.entry);
const OTHER = makeSessionKey(LOCAL_HOST_ID, sampleId('en', 2));

const SLOTS: Partial<FeatureSlots> = {
  PlanPanel: () => <p>plan content</p>,
  FilePanel: ({ path, line }) => (
    <p data-testid="viewer">
      <button type="button">inside viewer</button>
      {`${path}@${String(line)}`}
    </p>
  ),
  FilesPanel: () => <p>files content</p>,
  TasksPanel: () => <p>tasks content</p>,
  SubagentPanel: ({ agentId, title, subagentType }) => (
    <p data-testid="subagent">{`${agentId}|${title}|${String(subagentType)}`}</p>
  ),
};

/**
 * A storage whose reads and writes throw (privacy settings, quota), recording the attempts. Tests
 * hand it out through a spy on the `window.localStorage`/`sessionStorage` getter: in happy-dom a
 * spy on `Storage.prototype` misses methods that were used before, and a spy on the storage
 * instance (a Proxy) is not undone by `vi.restoreAllMocks()` (FIX-R5 F4/F5).
 */
function brokenStorage(attempts: string[]): Storage {
  return {
    length: 0,
    clear: () => undefined,
    key: () => null,
    getItem: (key) => {
      attempts.push(`get ${key}`);
      throw new Error('SecurityError');
    },
    setItem: (key) => {
      attempts.push(`set ${key}`);
      throw new Error('QuotaExceededError');
    },
    removeItem: (key) => {
      attempts.push(`remove ${key}`);
      throw new Error('SecurityError');
    },
  };
}

let areaWidth = 1400;
let originalResizeObserver: typeof ResizeObserver;
let removeShortcuts: () => void;

/**
 * happy-dom does not lay out: every observed element reports `areaWidth` – given in layout px, reported
 * as the screen px of the base size (WP-96: × 1.1 at the setting 100 %).
 */
const areaObservers = new Set<AreaResizeObserver>();

class AreaResizeObserver implements ResizeObserver {
  private target: Element | null = null;
  constructor(private readonly callback: ResizeObserverCallback) {}
  /** A later layout change of the area: reports the current `areaWidth` again. */
  report(): void {
    if (this.target !== null) this.observe(this.target);
  }
  observe(target: Element): void {
    this.target = target;
    areaObservers.add(this);
    this.callback(
      [
        {
          target,
          contentRect: {
            width: toScreenPx(areaWidth, 100),
            height: 800,
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: toScreenPx(areaWidth, 100),
            bottom: 800,
            toJSON: () => ({}),
          },
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      this,
    );
  }
  unobserve(): void {
    this.disconnect();
  }
  disconnect(): void {
    this.target = null;
    areaObservers.delete(this);
  }
}

/**
 * WP-152: the panel measures the area once before the first paint (`clientWidth` of the anchor's
 * parent) and takes later observer reports in the next animation frame – this models the layout
 * for the first measurement.
 */
let ownClientWidth: PropertyDescriptor | undefined;

/** happy-dom lays nothing out (every `clientWidth` is 0): the area's parent reports `areaWidth`. */
function installAreaClientWidth(): void {
  ownClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement): number {
      const isArea = this.querySelector(':scope > [data-slot="side-panel-anchor"]') !== null;
      return isArea ? Math.round(toScreenPx(areaWidth, 100)) : 0;
    },
  });
}

function removeAreaClientWidth(): void {
  if (ownClientWidth === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  else Object.defineProperty(HTMLElement.prototype, 'clientWidth', ownClientWidth);
}

function renderHost() {
  return render(
    <TooltipProvider>
      <FeatureSlotsProvider slots={SLOTS}>
        <button type="button">opener</button>
        <div data-testid="area" style={{ display: 'flex' }}>
          <main>transcript</main>
          <SidePanelHost sessionKey={KEY} />
        </div>
      </FeatureSlotsProvider>
    </TooltipProvider>,
  );
}

function panel(): HTMLElement {
  const aside = document.querySelector<HTMLElement>('[data-slot="side-panel"]');
  if (aside === null) throw new Error('panel closed');
  return aside;
}

/** Inline width of `layout` px at the setting 100 % (the base size, WP-96). */
function drawn(layout: number): string {
  return `${String(toScreenPx(layout, 100))}px`;
}

function anchorWidth(): string {
  return document.querySelector<HTMLElement>('[data-slot="side-panel-anchor"]')?.style.width ?? '';
}

beforeAll(async () => {
  // The frame is a lazy chunk: resolve it once, then hosts render it synchronously
  // (SidePanelHost.lazy.test covers the first open before the chunk is there).
  render(
    <FeatureSlotsProvider slots={SLOTS}>
      <SidePanelHost sessionKey={OTHER} />
    </FeatureSlotsProvider>,
  );
  act(() => {
    requestShell({ kind: 'sidePanel', sessionKey: OTHER, tab: 'plan' });
  });
  await screen.findByRole('complementary');
  cleanup();
  resetSidePanelState();
});

beforeEach(() => {
  areaWidth = 1400;
  originalResizeObserver = window.ResizeObserver;
  window.ResizeObserver = AreaResizeObserver;
  globalThis.ResizeObserver = AreaResizeObserver;
  installAreaClientWidth();
  removeShortcuts = installShortcutListener();
});

afterEach(() => {
  cleanup();
  removeShortcuts();
  window.ResizeObserver = originalResizeObserver;
  globalThis.ResizeObserver = originalResizeObserver;
  removeAreaClientWidth();
  areaObservers.clear();
  resetSidePanelState();
  // Restore first: a test may have replaced the storages (brokenStorage).
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('SidePanelHost (WP-54, ADR-150)', () => {
  it('is closed until a request opens a tab; the file tab appears only with an open file', async () => {
    const user = userEvent.setup();
    renderHost();
    expect(screen.queryByRole('complementary')).toBeNull();
    act(() => {
      expect(requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'files' })).toBe(true);
    });
    expect(screen.getByRole('complementary', { name: 'Files' })).toBe(panel());
    expect(panel().getAttribute('data-tab')).toBe('files');
    const tabs = within(screen.getByRole('tablist', { name: 'Side panel' })).getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('data-tab'))).toEqual(['plan', 'files', 'tasks']);
    expect(screen.getByText('files content')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(getSidePanelTab(KEY)).toBe('tasks');
    expect(screen.getByText('tasks content')).toBeTruthy();
    // Only the active tab is mounted.
    expect(screen.queryByText('files content')).toBeNull();
    // A request for another session is not ours.
    expect(requestShell({ kind: 'sidePanel', sessionKey: OTHER, tab: 'plan' })).toBe(false);
  });

  it('openFile shows the viewer tab with path and line; the same target again remounts it', () => {
    renderHost();
    act(() => {
      requestShell({ kind: 'openFile', sessionKey: KEY, path: 'D:\\work\\a.ts', line: 3, col: null });
    });
    expect(panel().getAttribute('data-tab')).toBe('file');
    const fileTab = screen.getByRole('tab', { name: 'File: a.ts' });
    expect(fileTab.getAttribute('aria-selected')).toBe('true');
    const viewer = screen.getByTestId('viewer');
    expect(viewer.textContent).toContain('D:\\work\\a.ts@3');
    act(() => {
      requestShell({ kind: 'openFile', sessionKey: KEY, path: 'd:\\WORK\\a.ts', line: 3, col: null });
    });
    expect(screen.getByTestId('viewer')).not.toBe(viewer);
    expect(getSidePanelFile(KEY)?.revision).toBe(1);
  });

  it('WP-69: openSubagent shows the tab "Agent" with the latest subagent; it stays while other tabs show', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      expect(
        requestShell({
          kind: 'openSubagent',
          sessionKey: KEY,
          agentId: 'a1',
          title: 'Explore',
          subagentType: 'Explore',
        }),
      ).toBe(true);
    });
    expect(panel().getAttribute('data-tab')).toBe('subagent');
    expect(document.activeElement).toBe(panel());
    const tab = screen.getByRole('tab', { name: 'Agent transcript: Explore' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('subagent').textContent).toBe('a1|Explore|Explore');
    const tabs = within(screen.getByRole('tablist', { name: 'Side panel' })).getAllByRole('tab');
    expect(tabs.map((candidate) => candidate.getAttribute('data-tab'))).toEqual([
      'plan',
      'files',
      'tasks',
      'subagent',
    ]);
    // Another agent replaces the tab's agent (a fresh panel).
    const first = screen.getByTestId('subagent');
    act(() => {
      requestShell({ kind: 'openSubagent', sessionKey: KEY, agentId: 'b2', title: 'Fix the build' });
    });
    expect(screen.getByTestId('subagent')).not.toBe(first);
    expect(screen.getByTestId('subagent').textContent).toBe('b2|Fix the build|null');
    expect(getSidePanelSubagent(KEY)).toEqual({ agentId: 'b2', title: 'Fix the build', subagentType: null });
    // Other tabs unmount the panel (its polling stops); the tab stays and brings it back.
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(screen.queryByTestId('subagent')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Agent transcript: Fix the build' }));
    expect(screen.getByTestId('subagent').textContent).toBe('b2|Fix the build|null');
    // A request for another session is not ours.
    expect(requestShell({ kind: 'openSubagent', sessionKey: OTHER, agentId: 'c3', title: 'x' })).toBe(false);
  });

  it('WP-74: × at the file tab returns to the tab it was opened from; the tab stays gone', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'tasks' });
    });
    act(() => {
      requestShell({
        kind: 'openFile',
        sessionKey: KEY,
        path: 'D:\\work\\task_agent.output',
        line: null,
        col: null,
      });
    });
    act(() => {
      requestShell({ kind: 'openFile', sessionKey: KEY, path: 'D:\\work\\b.ts', line: null, col: null });
    });
    expect(panel().getAttribute('data-tab')).toBe('file');
    // The tab row never scrolls vertically.
    expect(screen.getByRole('tablist', { name: 'Side panel' }).className).toContain('overflow-y-hidden');
    await user.click(screen.getByRole('button', { name: 'Close b.ts' }));
    expect(panel().getAttribute('data-tab')).toBe('tasks');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Tasks' }));
    expect(getSidePanelFile(KEY)).toBeNull();
    expect(screen.queryByRole('tab', { name: /^File: / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to task_agent.output' })).toBeNull();
    // Closed and reopened: no file tab comes back.
    act(() => {
      closeSidePanel(KEY);
    });
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'files' });
    });
    const tabs = within(screen.getByRole('tablist', { name: 'Side panel' })).getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('data-tab'))).toEqual(['plan', 'files', 'tasks']);
  });

  it('WP-74: a file opened while the panel was closed closes the panel with it; × on an inactive tab keeps the view', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      requestShell({ kind: 'openFile', sessionKey: KEY, path: 'D:\\work\\a.ts', line: null, col: null });
    });
    await user.click(screen.getByRole('button', { name: 'Close a.ts' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(getSidePanelTab(KEY)).toBeNull();
    // Agent tab closed while "Files" shows: the view stays, only the tab goes.
    act(() => {
      requestShell({ kind: 'openSubagent', sessionKey: KEY, agentId: 'a1', title: 'Explore' });
    });
    await user.click(screen.getByRole('tab', { name: 'Files' }));
    await user.click(screen.getByRole('button', { name: 'Close the agent transcript “Explore”' }));
    expect(panel().getAttribute('data-tab')).toBe('files');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Files' }));
    expect(getSidePanelSubagent(KEY)).toBeNull();
    expect(screen.queryByRole('tab', { name: /^Agent transcript/ })).toBeNull();
  });

  it('WP-74: a subagent opened from "Tasks" closes back to "Tasks"', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'tasks' });
    });
    act(() => {
      requestShell({ kind: 'openSubagent', sessionKey: KEY, agentId: 'a1', title: 'Explore' });
    });
    expect(panel().getAttribute('data-tab')).toBe('subagent');
    await user.click(screen.getByRole('button', { name: 'Close the agent transcript “Explore”' }));
    expect(panel().getAttribute('data-tab')).toBe('tasks');
  });

  it('a crowded tab row: labels never shrink below their text, the row fades at its edges and scrolls with the wheel', async () => {
    renderHost();
    act(() => {
      requestShell({
        kind: 'openFile',
        sessionKey: KEY,
        path: 'D:\\work\\a-long-file-name.ts',
        line: null,
        col: null,
      });
    });
    const list = screen.getByRole('tablist', { name: 'Side panel' });
    // Fixed tabs keep their width; the file tab shortens only its name (a grid track of at least 2rem).
    expect(screen.getByRole('tab', { name: 'Files' }).className).toContain('shrink-0');
    expect(screen.getByRole('tab', { name: 'File: a-long-file-name.ts' }).className).toContain(
      'grid-cols-[auto_minmax(2rem,max-content)]',
    );
    expect(list.getAttribute('data-overflow')).toBeNull();
    expect(list.className).not.toContain('mask-image');
    // Wider than the row: a fade at the hidden end, the wheel scrolls sideways.
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 500 });
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 200 });
    fireEvent.scroll(list);
    await waitFor(() => {
      expect(list.getAttribute('data-overflow')).toBe('true');
    });
    expect(list.className).toContain(
      'mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)',
    );
    fireEvent.wheel(list, { deltaY: 120 });
    expect(list.scrollLeft).toBe(120);
  });

  it('opening by request focuses the panel; Esc inside and the close button return the focus', async () => {
    const user = userEvent.setup();
    renderHost();
    const opener = screen.getByRole('button', { name: 'opener' });
    opener.focus();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(document.activeElement).toBe(panel());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(opener);

    act(() => {
      requestShell({ kind: 'openFile', sessionKey: KEY, path: 'D:\\work\\a.ts', line: null, col: null });
    });
    // A link inside the panel opens the next file: the original opener is kept.
    screen.getByRole('button', { name: 'inside viewer' }).focus();
    act(() => {
      requestShell({ kind: 'openFile', sessionKey: KEY, path: 'D:\\work\\b.ts', line: null, col: null });
    });
    await user.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('Esc outside the panel does not close it (no focus trap, non-modal)', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    screen.getByRole('button', { name: 'opener' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('complementary')).toBeTruthy();
  });

  it('"Back" returns to the previous file; the history keeps the last 10 files', async () => {
    const user = userEvent.setup();
    renderHost();
    for (let index = 0; index < SIDE_PANEL_HISTORY_MAX + 2; index++) {
      act(() => {
        requestShell({
          kind: 'openFile',
          sessionKey: KEY,
          path: `D:\\work\\f${String(index)}.ts`,
          line: null,
          col: null,
        });
      });
    }
    await user.click(screen.getByRole('button', { name: 'Back to f10.ts' }));
    expect(screen.getByTestId('viewer').textContent).toContain('D:\\work\\f10.ts');
    await user.click(screen.getByRole('button', { name: 'Recently opened files' }));
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(SIDE_PANEL_HISTORY_MAX - 1);
    expect(items[0]?.textContent).toContain('f9.ts');
    await user.click(items[2] ?? items[0] ?? document.body);
    expect(screen.getByTestId('viewer').textContent).toContain('D:\\work\\f7.ts');
  });

  it('splitter: arrows ± 16 px (inverted: the panel is right of it), Home/End; the width is remembered', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    const splitter = screen.getByRole('separator', { name: 'Resize panel' });
    expect(splitter.getAttribute('aria-orientation')).toBe('vertical');
    // Default: min(672, 45 % of 1400) = 630; max 70 % = 980.
    expect(splitter.getAttribute('aria-valuenow')).toBe('630');
    expect(splitter.getAttribute('aria-valuemax')).toBe('980');
    expect(anchorWidth()).toBe(drawn(630));
    splitter.focus();
    await user.keyboard('{ArrowLeft}');
    expect(splitter.getAttribute('aria-valuenow')).toBe('646');
    expect(splitter.getAttribute('aria-valuetext')).toBe('646 px');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(splitter.getAttribute('aria-valuenow')).toBe('614');
    expect(localStorage.getItem(SIDE_PANEL_WIDTH_KEY)).toBe('614');
    expect(sessionStorage.getItem(SIDE_PANEL_WIDTH_KEY)).toBe('614');
    await user.keyboard('{Home}');
    expect(splitter.getAttribute('aria-valuenow')).toBe(String(SIDE_PANEL_MIN_WIDTH));
    await user.keyboard('{End}');
    expect(splitter.getAttribute('aria-valuenow')).toBe('980');
    expect(anchorWidth()).toBe(drawn(980));

    cleanup();
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('980');
  });

  it('WP-93: "Wide" takes the largest width (70 %) until the splitter moves; it toggles back', async () => {
    const user = userEvent.setup();
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(anchorWidth()).toBe(drawn(630));
    const wide = screen.getByRole('button', { name: 'Make panel wide' });
    expect(wide.getAttribute('aria-pressed')).toBe('false');
    await user.click(wide);
    expect(anchorWidth()).toBe(drawn(980));
    await user.click(screen.getByRole('button', { name: 'Normal panel width' }));
    expect(anchorWidth()).toBe(drawn(630));
    await user.click(screen.getByRole('button', { name: 'Make panel wide' }));
    const splitter = screen.getByRole('separator', { name: 'Resize panel' });
    splitter.focus();
    await user.keyboard('{ArrowRight}');
    // Resizing ends "Wide": the splitter moves from the wide width.
    expect(anchorWidth()).toBe(drawn(964));
    expect(screen.getByRole('button', { name: 'Make panel wide' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('a remembered width is clamped to 70 % of a smaller area', () => {
    localStorage.setItem(SIDE_PANEL_WIDTH_KEY, '5000');
    areaWidth = 1200;
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('840');
  });

  it('works with broken storage (throws on access): default width, no error', async () => {
    const user = userEvent.setup();
    // A remembered width that only a working storage would deliver (control for the spies below).
    localStorage.setItem(SIDE_PANEL_WIDTH_KEY, '900');
    sessionStorage.setItem(SIDE_PANEL_WIDTH_KEY, '900');
    // Until FIX-R5 F5 this test spied on Storage.prototype, which happy-dom ignored: it was green
    // with a working storage.
    const local: string[] = [];
    const session: string[] = [];
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue(brokenStorage(local));
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(brokenStorage(session));
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    const splitter = screen.getByRole('separator');
    expect(splitter.getAttribute('aria-valuenow')).toBe('630');
    splitter.focus();
    await user.keyboard('{ArrowLeft}');
    expect(splitter.getAttribute('aria-valuenow')).toBe('646');
    // Both areas were really asked (and failed) for reading and for writing the width.
    for (const attempts of [local, session]) {
      expect(attempts).toContain(`get ${SIDE_PANEL_WIDTH_KEY}`);
      expect(attempts).toContain(`set ${SIDE_PANEL_WIDTH_KEY}`);
    }
  });

  it('below 680 px of session area the panel lies over the transcript (overlay), Esc still closes', async () => {
    const user = userEvent.setup();
    areaWidth = 600;
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(panel().getAttribute('data-mode')).toBe('overlay');
    expect(panel().style.width).toBe(drawn(320));
    // The anchor takes no room in the row: the transcript keeps the full width.
    expect(anchorWidth()).toBe('');
    // No focus trap (R5W-11: really pressed): from the last control of the panel, Tab leaves it.
    const controls = [...panel().querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter(
      (element) => !element.hasAttribute('disabled'),
    );
    const last = controls.at(-1);
    if (last === undefined) throw new Error('no control in the panel');
    last.focus();
    expect(panel().contains(document.activeElement)).toBe(true);
    await user.tab();
    expect(panel().contains(document.activeElement)).toBe(false);
    // …and Shift+Tab from the first control leaves it backwards (to the opener before it).
    const first = controls[0];
    if (first === undefined) throw new Error('no control in the panel');
    first.focus();
    await user.tab({ shift: true });
    expect(panel().contains(document.activeElement)).toBe(false);
    panel().focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('WP-152: a later size change of the area applies in the next frame, not inside the observer callback', async () => {
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(panel().getAttribute('data-mode')).toBe('inline');
    areaWidth = 600;
    act(() => {
      for (const observer of areaObservers) observer.report();
    });
    // Still the old layout: the observer's report waits for the next animation frame.
    expect(panel().getAttribute('data-mode')).toBe('inline');
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    });
    expect(panel().getAttribute('data-mode')).toBe('overlay');
  });

  it('a tab that is not shown is not mounted: its polling stops and starts again with it (R5W-11)', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let ticks = 0;
      const POLL_MS = 2000;
      function PollingViewer() {
        useEffect(() => {
          const timer = setInterval(() => {
            ticks += 1;
          }, POLL_MS);
          return () => {
            clearInterval(timer);
          };
        }, []);
        return <p>polling viewer</p>;
      }
      render(
        <TooltipProvider>
          <FeatureSlotsProvider slots={{ ...SLOTS, FilePanel: PollingViewer }}>
            <SidePanelHost sessionKey={KEY} />
          </FeatureSlotsProvider>
        </TooltipProvider>,
      );
      act(() => {
        requestShell({ kind: 'openFile', sessionKey: KEY, path: 'D:\\work\\a.ts', line: null, col: null });
      });
      act(() => {
        vi.advanceTimersByTime(3 * POLL_MS);
      });
      expect(ticks).toBe(3);
      // Another tab: the viewer is unmounted, its poll is gone.
      act(() => {
        requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'tasks' });
      });
      expect(screen.queryByText('polling viewer')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(5 * POLL_MS);
      });
      expect(ticks).toBe(3);
      // Back on the file tab: polling again.
      act(() => {
        requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'file' });
      });
      act(() => {
        vi.advanceTimersByTime(POLL_MS);
      });
      expect(ticks).toBe(4);
      // A closed panel does not poll either.
      act(() => {
        requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: null });
      });
      act(() => {
        vi.advanceTimersByTime(5 * POLL_MS);
      });
      expect(ticks).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('680 px and more: inline next to the transcript (WP-99 test: a window that is not maximized)', () => {
    areaWidth = 1000;
    renderHost();
    act(() => {
      requestShell({ kind: 'sidePanel', sessionKey: KEY, tab: 'plan' });
    });
    expect(panel().getAttribute('data-mode')).toBe('inline');
    // The anchor takes its width in the row: the transcript shrinks to the visible part.
    expect(anchorWidth()).toBe(drawn(450));
  });
});
