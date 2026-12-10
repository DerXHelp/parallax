import { ChevronLeftIcon, CircleCheckIcon, EllipsisIcon, ListChecksIcon, XIcon } from 'lucide-react';
import { memo, useMemo } from 'react';
import { useT } from '@web/i18n';
import { walkthroughProgress } from '@web/lib/walkthrough';
import { useSelectedSession } from '@web/state/hooks';
import { setIncludeUnread, useWalkthrough, useWalkthroughPhase } from '@web/state/walkthrough';
import { Button } from '@web/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { KbdGroup } from '@web/ui/kbd';
import { NEXT_WAITING_KEYS } from '../navigation/use-next-waiting';
import { shortcutKeyLabels } from '../shortcuts';
import { stopWalkthrough, useWalkthroughCandidates, walkthroughBack, walkthroughNext } from './driver';

const BAR_CLASSES = 'bg-brand/8 border-brand/25 flex min-h-8 items-center gap-2 border-b px-3 py-1 text-xs';

function ActiveBar() {
  const t = useT();
  const round = useWalkthrough((state) => state.round);
  const hint = useWalkthrough((state) => state.hint);
  const includeUnread = useWalkthrough((state) => state.includeUnread);
  const candidates = useWalkthroughCandidates();
  const progress = useMemo(() => walkthroughProgress(candidates, round), [candidates, round]);
  const keys = shortcutKeyLabels(NEXT_WAITING_KEYS, t);
  return (
    <section
      aria-label={t('walkthrough.region')}
      data-slot="walkthrough-bar"
      data-state="active"
      className={BAR_CLASSES}
    >
      <ListChecksIcon aria-hidden className="text-brand size-3.5 shrink-0" />
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
        <span className="font-medium">{t('walkthrough.label')}</span>
        <span aria-hidden className="text-muted-foreground">
          {t('walkthrough.separator')}
        </span>
        <span data-slot="walkthrough-progress" aria-live="polite" className="tabular-nums">
          {t('walkthrough.progress', { position: Math.max(1, progress.position), total: progress.total })}
        </span>
        {hint === null ? null : (
          <span data-slot="walkthrough-hint" role="status" className="text-muted-foreground">
            {t('walkthrough.nextHint', { keys: keys.join('+') })}
          </span>
        )}
      </p>
      <Button
        size="sm"
        variant="ghost"
        data-action="walkthrough-back"
        disabled={round.index <= 0}
        onClick={() => {
          walkthroughBack();
        }}
      >
        <ChevronLeftIcon aria-hidden />
        {t('walkthrough.back')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        data-action="walkthrough-next"
        aria-keyshortcuts={NEXT_WAITING_KEYS}
        onClick={() => {
          walkthroughNext();
        }}
      >
        {t('walkthrough.next')}
        <KbdGroup keys={keys} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t('walkthrough.menu')} data-action="walkthrough-menu">
            <EllipsisIcon aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuCheckboxItem
            checked={includeUnread}
            data-action="walkthrough-include-unread"
            onCheckedChange={(checked) => {
              setIncludeUnread(checked);
            }}
          >
            {t('walkthrough.includeUnread')}
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton label={t('walkthrough.stop')} data-action="walkthrough-stop" onClick={stopWalkthrough}>
        <XIcon aria-hidden />
      </IconButton>
    </section>
  );
}

function FinishedBar() {
  const t = useT();
  return (
    <section
      aria-label={t('walkthrough.region')}
      data-slot="walkthrough-bar"
      data-state="finished"
      className={BAR_CLASSES}
    >
      <CircleCheckIcon aria-hidden className="text-status-done size-3.5 shrink-0" />
      <p role="status" className="min-w-0 flex-1 font-medium">
        {t('walkthrough.finished')}
      </p>
      <IconButton label={t('walkthrough.close')} data-action="walkthrough-stop" onClick={stopWalkthrough}>
        <XIcon aria-hidden />
      </IconButton>
    </section>
  );
}

/**
 * WP-159 §3.7: the walk-through bar at the top of the session area – "Go through · 2 of 5 · ‹ Back ·
 * Next (Alt+N) · ✕" with the menu "Include unread"; at the end "All done", it closes by itself
 * (`WALKTHROUGH_FINISHED_MS`). Only in the pane of this window's selected session (PaneBanners); the
 * round belongs to the window, so a session window opened without opener never shows one it did not
 * start.
 */
export const WalkthroughBar = memo(function WalkthroughBar({ sessionKey }: { sessionKey: string }) {
  const phase = useWalkthroughPhase();
  const [selected] = useSelectedSession();
  if (phase === 'off' || sessionKey !== selected) return null;
  return phase === 'finished' ? <FinishedBar /> : <ActiveBar />;
});
