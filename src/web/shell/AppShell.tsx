import { useEffect, useState } from 'react';
import { takeSchedulesFromHash } from '@web/state/selection';
import { TooltipProvider } from '@web/ui/tooltip';
import { HostGate } from './HostGate';
import { NavigationLayer } from './navigation/NavigationLayer';
import { NewSessionDialog } from './NewSessionDialog';
import { NotificationCenter } from './NotificationCenter';
import { PaneLayout } from './PaneLayout';
import { ShellBanners } from './ShellBanners';
import { ShortcutHelp } from './ShortcutHelp';
import { SidebarFrame } from './SidebarFrame';
import type { ShellRequestOf } from './requests';
import { useShellRequestHandler } from './requests';
import { DEFAULT_FEATURE_SLOTS, useFeatureSlots } from './slots';

/**
 * WP-160: the dialog "Schedules" (slot `Schedules`, features/schedules). The host takes the request
 * `schedules` at once – the slot itself may be lazy and loads only when it opens (like the settings
 * page). A request while open hands the new request to the open dialog (`seq` + 1), never a new mount.
 * WP-161: `#schedules=…` in the URL (the click on a plan notice) opens it too – at start and on
 * `hashchange`, taken out of the URL at once.
 */
function SchedulesHost() {
  const { Schedules } = useFeatureSlots();
  const available = Schedules !== DEFAULT_FEATURE_SLOTS.Schedules;
  const [open, setOpen] = useState<{ request: ShellRequestOf<'schedules'>; seq: number } | null>(null);
  useShellRequestHandler('schedules', (request) => {
    if (!available) return false;
    setOpen((current) => ({ request, seq: (current?.seq ?? 0) + 1 }));
    return true;
  });
  useEffect(() => {
    if (!available) return undefined;
    const read = () => {
      const target = takeSchedulesFromHash();
      if (target === null) return;
      const request: ShellRequestOf<'schedules'> = {
        kind: 'schedules',
        hostId: target.hostId,
        ...(target.scheduleId === null ? {} : { scheduleId: target.scheduleId }),
      };
      setOpen((current) => ({ request, seq: (current?.seq ?? 0) + 1 }));
    };
    read();
    window.addEventListener('hashchange', read);
    return () => {
      window.removeEventListener('hashchange', read);
    };
  }, [available]);
  if (open === null) return null;
  return (
    <Schedules
      request={open.request}
      seq={open.seq}
      onClose={() => {
        setOpen(null);
      }}
    />
  );
}

/**
 * WP-110 (Ausbau 1): window-wide feature dialogs that open on a shell request – the worktree cleanup
 * (`worktree.cleanup`, WP-114), the full-text search (`search.open`, WP-115) and the schedules (WP-160). Placeholders render
 * nothing; the features register their request handlers while mounted.
 */
function FeatureDialogs() {
  const { WorktreeCleanup, SearchDialog } = useFeatureSlots();
  return (
    <>
      <WorktreeCleanup />
      <SearchDialog />
      <SchedulesHost />
    </>
  );
}

/**
 * The app frame (Plan "Layout"): sidebar on the left (collapsible, a rail below 900 px window
 * width – SidebarFrame, V3-14), the selected session on the right (pane-capable), banners on top,
 * hints bottom right (local notices + in-app server notifications), `?` shortcut help, "New
 * session" dialog, navigation layer (quick switcher, earlier conversations, session info, rename –
 * WP-35), WP-110 feature dialogs (worktree cleanup, search). Feature content comes from the
 * FeatureSlots (slots.tsx, set in App.tsx).
 * Theme/language/title: ShellEffects.
 */
export function AppShell() {
  return (
    <TooltipProvider>
      <HostGate>
        <div className="flex h-full min-h-0">
          <SidebarFrame />
          <main className="flex min-w-0 flex-1 flex-col">
            <ShellBanners />
            <PaneLayout />
          </main>
        </div>
        <NotificationCenter />
        <NewSessionDialog />
        <NavigationLayer />
        <FeatureDialogs />
      </HostGate>
      <ShortcutHelp />
    </TooltipProvider>
  );
}
