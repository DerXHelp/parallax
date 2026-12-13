import { ArrowLeftIcon, HistoryIcon, Maximize2Icon, Minimize2Icon, XIcon } from 'lucide-react';
import { memo, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { pathTail } from '@web/lib/path-display';
import { toLayoutPx, toScreenPx, zoomFactor } from '@web/lib/zoom';
import { useSessionPaths } from '@web/state/host-platform';
import { useSessionFeature, useTerminalAvailable } from '@web/state/hosts';
import { useZoom } from '@web/state/zoom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { Splitter } from '@web/ui/splitter';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@web/ui/tabs';
import { SIDE_PANEL_TABS, type SidePanelTab } from '../requests';
import { useFeatureSlots } from '../slots';
import {
  closeSidePanelItem,
  goBackSidePanelFile,
  openSidePanel,
  setSidePanelWide,
  useSidePanelFile,
  useSidePanelHistory,
  useSidePanelSubagent,
  useSidePanelWide,
  type SidePanelItem,
} from './state';
import {
  SIDE_PANEL_MIN_WIDTH,
  clampSidePanelWidth,
  defaultSidePanelWidth,
  isSidePanelOverlay,
  readSidePanelWidth,
  sidePanelMaxWidth,
  writeSidePanelWidth,
} from './width';

function isSidePanelTab(value: string): value is SidePanelTab {
  return (SIDE_PANEL_TABS as readonly string[]).includes(value);
}

/** The content of one tab: the feature slots (placeholders render nothing). */
const TabContent = memo(function TabContent({ sessionKey, tab }: { sessionKey: string; tab: SidePanelTab }) {
  const { PlanPanel, ChangesPanel, FilePanel, FilesPanel, TasksPanel, SubagentPanel, TerminalPanel } =
    useFeatureSlots();
  const file = useSidePanelFile(sessionKey);
  const subagent = useSidePanelSubagent(sessionKey);
  switch (tab) {
    case 'plan':
      return <PlanPanel sessionKey={sessionKey} />;
    case 'changes':
      return <ChangesPanel sessionKey={sessionKey} />;
    case 'file':
      // `revision` remounts the viewer when the same target is requested again (jump once more).
      return file === null ? null : (
        <FilePanel
          key={file.revision}
          sessionKey={sessionKey}
          path={file.path}
          line={file.line}
          col={file.col}
        />
      );
    case 'files':
      return <FilesPanel sessionKey={sessionKey} />;
    case 'tasks':
      return <TasksPanel sessionKey={sessionKey} />;
    case 'subagent':
      // WP-69: another agent → a fresh panel (its own list, polling and scroll position).
      return subagent === null ? null : (
        <SubagentPanel
          key={subagent.agentId}
          sessionKey={sessionKey}
          agentId={subagent.agentId}
          title={subagent.title}
          subagentType={subagent.subagentType}
        />
      );
    case 'terminal':
      return <TerminalPanel sessionKey={sessionKey} />;
  }
});

/** "Back" and the list of the last files of the viewer tab (state.ts keeps up to 10). */
function FileHistory({ sessionKey }: { sessionKey: string }) {
  const t = useT();
  const history = useSidePanelHistory(sessionKey);
  const rules = useSessionPaths(sessionKey);
  const previous = history[0];
  if (previous === undefined) return null;
  return (
    <>
      <IconButton
        label={t('sidePanel.back', { name: rules.baseName(previous.path) })}
        data-slot="side-panel-back"
        onClick={() => {
          goBackSidePanelFile(sessionKey);
        }}
      >
        <ArrowLeftIcon aria-hidden />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t('sidePanel.history')} showTooltip={false} data-slot="side-panel-history">
            <HistoryIcon aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-96 min-w-56">
          <DropdownMenuLabel>{t('sidePanel.history')}</DropdownMenuLabel>
          {history.map((entry, index) => (
            <DropdownMenuItem
              key={entry.path}
              onSelect={() => {
                goBackSidePanelFile(sessionKey, index);
              }}
            >
              <span className="shrink-0 font-medium">{rules.baseName(entry.path)}</span>
              <span className="text-muted-foreground min-w-0 truncate font-mono text-2xs">
                {pathTail(entry.path, 3)}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Content-box width of `element` (what a ResizeObserver reports as `contentRect.width`). */
function contentWidth(element: HTMLElement): number {
  const style = getComputedStyle(element);
  return element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
}

/**
 * Width of the session area (the parent of the host: transcript + panel) in screen px; null until the
 * first measurement (or without ResizeObserver). WP-152: measured once before the first paint, later
 * changes of the observer land in the next animation frame – a state change inside the observer's
 * callback resized the observed row (and virtua's lists) within the same delivery and Chrome logged
 * "ResizeObserver loop completed with undelivered notifications".
 */
function useAreaWidth(anchorRef: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const parent = anchorRef.current?.parentElement;
    if (parent === null || parent === undefined || typeof ResizeObserver === 'undefined') return undefined;
    const initial = contentWidth(parent);
    if (initial > 0) setWidth(Math.round(initial));
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      const measured = entries[0]?.contentRect.width ?? 0;
      if (measured <= 0) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setWidth(Math.round(measured));
      });
    });
    observer.observe(parent);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [anchorRef]);
  return width;
}

export interface SidePanelFrameProps {
  sessionKey: string;
  tab: SidePanelTab;
  /** The `aside` (focus target, Esc scope of the host). */
  asideRef: Ref<HTMLElement>;
  onClose: () => void;
}

/** Hidden tabs before or after the visible part of a crowded tab row (it scrolls, WP-74). */
interface ScrollEdges {
  before: boolean;
  after: boolean;
}

/**
 * Which edges of `ref`'s horizontal scroll area hide content – the tab row fades out there. Measured
 * before the first paint, then on scroll and on size changes of the row or its tabs (a longer file
 * name, a tab more) in the next animation frame (WP-152: no state change inside the observer).
 */
function useScrollEdges(ref: RefObject<HTMLElement | null>, contentKey: string): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ before: false, after: false });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const update = () => {
      const before = element.scrollLeft > 1;
      const after = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setEdges((current) =>
        current.before === before && current.after === after ? current : { before, after },
      );
    };
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    element.addEventListener('scroll', schedule, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(element);
    for (const child of element.children) observer?.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener('scroll', schedule);
      observer?.disconnect();
    };
  }, [ref, contentKey]);
  return edges;
}

/** The fade of a crowded tab row at the edges that hide tabs (an alpha mask, no color). */
function edgeFade(edges: ScrollEdges): string | undefined {
  if (edges.before && edges.after) {
    return '[mask-image:linear-gradient(to_right,transparent,black_1.5rem,black_calc(100%-1.5rem),transparent)]';
  }
  if (edges.after) return '[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]';
  if (edges.before) return '[mask-image:linear-gradient(to_left,black_calc(100%-1.5rem),transparent)]';
  return undefined;
}

/** The trigger of `tab` in the tab row. */
function tabTrigger(list: HTMLElement | null, tab: SidePanelTab): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`[role="tab"][data-tab="${tab}"]`) ?? null;
}

/**
 * The open panel (lazy chunk of SidePanelHost.tsx): a frame of the remembered width with the
 * splitter on its left edge, the tab row (Plan · File – only with an open file · Files · Tasks ·
 * Agent – WP-69, only once a subagent was opened), "Back" for the viewer, "Wide" (WP-93: as wide
 * as allowed until the splitter moves) and "Close". Below 680 px of session area (no room for the panel and 360 px of transcript) it lies over the transcript
 * (anchored at the right edge, no focus trap).
 */
export function SidePanelFrame({ sessionKey, tab, asideRef, onClose }: SidePanelFrameProps) {
  const t = useT();
  const anchorRef = useRef<HTMLDivElement>(null);
  // WP-92: the width rules work in layout px (CSS px at a 16 px root); the panel is drawn at the zoom.
  const zoom = useZoom();
  const measured = useAreaWidth(anchorRef);
  const area = measured === null ? null : Math.round(toLayoutPx(measured, zoom));
  const overlay = isSidePanelOverlay(area);
  const [stored, setStored] = useState<number | null>(readSidePanelWidth);
  const [dragging, setDragging] = useState(false);
  // WP-93: "Wide" (next to "Close") uses the largest width until the user resizes the panel.
  const wide = useSidePanelWide(sessionKey);
  const width = wide
    ? sidePanelMaxWidth(area)
    : clampSidePanelWidth(stored ?? defaultSidePanelWidth(area), area);
  const file = useSidePanelFile(sessionKey);
  const subagent = useSidePanelSubagent(sessionKey);
  const rules = useSessionPaths(sessionKey);
  const terminalAvailable = useTerminalAvailable(sessionKey);
  const gitAvailable = useSessionFeature(sessionKey, 'git');
  const tabs = SIDE_PANEL_TABS.filter((candidate) => {
    // WP-110: only for a host with the git service (Ausbau 1).
    if (candidate === 'changes') return gitAvailable || tab === 'changes';
    if (candidate === 'file') return file !== null || tab === 'file';
    if (candidate === 'subagent') return subagent !== null || tab === 'subagent';
    // WP-99: only for sessions of this computer whose server has a pseudo console.
    if (candidate === 'terminal') return terminalAvailable;
    return true;
  });
  // WP-74 (ADR-203): the file and subagent tabs close like browser tabs – back to where they were
  // opened from, else the whole panel.
  // The focus moves to the tab that shows afterwards (the × itself disappears).
  const tabListRef = useRef<HTMLDivElement>(null);
  const edges = useScrollEdges(
    tabListRef,
    [...tabs, file === null ? '' : file.path, subagent === null ? '' : subagent.title].join('|'),
  );
  const focusActiveTabRef = useRef(false);
  const closeItem = (item: SidePanelItem) => {
    const next = closeSidePanelItem(sessionKey, item);
    if (next === null) onClose();
    else if (next === tab) tabTrigger(tabListRef.current, tab)?.focus();
    else focusActiveTabRef.current = true;
  };
  // WP-74: the active tab scrolls into view in a crowded tab row.
  useLayoutEffect(() => {
    const active = tabTrigger(tabListRef.current, tab);
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focusActiveTabRef.current) {
      focusActiveTabRef.current = false;
      active?.focus();
    }
  }, [tab]);

  return (
    <div
      ref={anchorRef}
      data-slot="side-panel-anchor"
      className={overlay ? 'relative w-0 shrink-0' : 'flex min-h-0 shrink-0'}
      style={overlay ? undefined : { width: toScreenPx(width, zoom) }}
    >
      <aside
        ref={asideRef}
        data-side-panel={sessionKey}
        data-slot="side-panel"
        data-tab={tab}
        data-mode={overlay ? 'overlay' : 'inline'}
        aria-label={t(`sidePanel.tab.${tab}`)}
        tabIndex={-1}
        style={overlay ? { width: toScreenPx(width, zoom) } : undefined}
        className={cn(
          'bg-background focus-visible:ring-ring relative flex min-h-0 flex-col border-l outline-none focus-visible:ring-2 focus-visible:ring-inset',
          overlay ? 'absolute inset-y-0 right-0 z-30 shadow-xl' : 'w-full',
        )}
      >
        <Splitter
          className="absolute inset-y-0 left-0 z-10"
          value={width}
          min={SIDE_PANEL_MIN_WIDTH}
          max={sidePanelMaxWidth(area)}
          invert
          scale={zoomFactor(zoom)}
          label={t('sidePanel.resize')}
          valueText={t('sidePanel.width', { width })}
          onChange={(next) => {
            setSidePanelWide(sessionKey, false);
            setStored(next);
          }}
          onCommit={writeSidePanelWidth}
          onDraggingChange={setDragging}
        />
        <Tabs
          value={tab}
          onValueChange={(value) => {
            if (isSidePanelTab(value)) openSidePanel(sessionKey, value);
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="flex h-9 shrink-0 items-center gap-1 border-b pr-1 pl-3">
            <TabsList
              ref={tabListRef}
              aria-label={t('sidePanel.tabs')}
              // WP-74: no vertical scrollbar (the tabs reach 1 px below the row), no visible horizontal one.
              className={cn(
                '-mb-px h-9 w-auto min-w-0 flex-1 gap-3 overflow-x-auto overflow-y-hidden border-b-0 [scrollbar-width:none]',
                edgeFade(edges),
              )}
              data-overflow={edges.before || edges.after ? 'true' : undefined}
              // Without a scrollbar the mouse wheel scrolls the crowded row sideways.
              onWheel={(event) => {
                if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
                  event.currentTarget.scrollLeft += event.deltaY;
              }}
            >
              {tabs.map((value) => {
                const closeLabel =
                  value === 'file' && file !== null
                    ? t('sidePanel.closeFile', { name: rules.baseName(file.path) })
                    : value === 'subagent' && subagent !== null
                      ? t('sidePanel.closeSubagent', { title: subagent.title })
                      : null;
                // A crowded row: every tab keeps its label; only the name of the file or agent tab
                // shortens, down to 2rem (a grid track: a flex item could shrink below its label),
                // then the row scrolls.
                const trigger = (
                  <TabsTrigger
                    key={value}
                    value={value}
                    data-tab={value}
                    aria-label={
                      value === 'file' && file !== null
                        ? t('sidePanel.fileTab', { name: rules.baseName(file.path) })
                        : value === 'subagent' && subagent !== null
                          ? t('sidePanel.subagentTab', { title: subagent.title })
                          : undefined
                    }
                    title={value === 'subagent' && subagent !== null ? subagent.title : undefined}
                    className={cn(
                      'h-9',
                      closeLabel === null
                        ? 'shrink-0'
                        : 'inline-grid grid-cols-[auto_minmax(2rem,max-content)]',
                    )}
                  >
                    {t(`sidePanel.tab.${value}`)}
                    {value === 'file' && file !== null ? (
                      <span className="text-muted-foreground max-w-32 truncate font-mono text-2xs font-normal">
                        {rules.baseName(file.path)}
                      </span>
                    ) : null}
                    {value === 'subagent' && subagent !== null ? (
                      <span className="text-muted-foreground max-w-32 truncate text-2xs font-normal">
                        {subagent.title}
                      </span>
                    ) : null}
                  </TabsTrigger>
                );
                if (closeLabel === null || (value !== 'file' && value !== 'subagent')) return trigger;
                const item: SidePanelItem = value;
                // The close button sits next to the trigger (never a button inside the tab button).
                return (
                  <span key={value} data-slot="side-panel-closable-tab" className="flex items-center">
                    {trigger}
                    <IconButton
                      label={closeLabel}
                      size="icon-xs"
                      showTooltip={false}
                      data-slot="side-panel-close-tab"
                      data-tab-close={value}
                      className="text-muted-foreground -ml-1 shrink-0"
                      onClick={() => {
                        closeItem(item);
                      }}
                    >
                      <XIcon aria-hidden />
                    </IconButton>
                  </span>
                );
              })}
            </TabsList>
            {tab === 'file' ? <FileHistory sessionKey={sessionKey} /> : null}
            <IconButton
              label={wide ? t('sidePanel.narrow') : t('sidePanel.wide')}
              data-action="side-panel-wide"
              aria-pressed={wide}
              onClick={() => {
                setSidePanelWide(sessionKey, !wide);
              }}
            >
              {wide ? <Minimize2Icon aria-hidden /> : <Maximize2Icon aria-hidden />}
            </IconButton>
            <IconButton label={t('sidePanel.close')} onClick={onClose}>
              <XIcon aria-hidden />
            </IconButton>
          </div>
          {tabs.map((value) => (
            <TabsContent
              key={value}
              value={value}
              tabIndex={-1}
              className={cn(
                'flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden',
                dragging && 'pointer-events-none select-none',
              )}
            >
              <TabContent sessionKey={sessionKey} tab={value} />
            </TabsContent>
          ))}
        </Tabs>
      </aside>
    </div>
  );
}

export default SidePanelFrame;
