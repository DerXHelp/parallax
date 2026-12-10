import { ListChecksIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useT } from '@web/i18n';
import { IconButton } from '@web/ui/icon-button';
import { KbdGroup } from '@web/ui/kbd';
import type { TooltipContent } from '@web/ui/tooltip';
import { shortcutKeyLabels } from '../shortcuts';
import { startWalkthrough, WALKTHROUGH_START_KEYS } from './driver';

/**
 * WP-159 §3.7: "Go through" next to "Waiting (n)" (SidebarFilter) and in the collapsed rail
 * (SidebarFrame) – starts a round from the top, like Alt+Shift+N; nothing open → "Nothing to do".
 */
export function WalkthroughButton({
  size = 'icon-sm',
  tooltipSide,
  className,
  dataAction = 'walkthrough-start',
}: {
  size?: ComponentProps<typeof IconButton>['size'];
  tooltipSide?: ComponentProps<typeof TooltipContent>['side'];
  className?: string;
  dataAction?: string;
}) {
  const t = useT();
  return (
    <IconButton
      label={t('walkthrough.start')}
      shortcut={<KbdGroup keys={shortcutKeyLabels(WALKTHROUGH_START_KEYS, t)} />}
      aria-keyshortcuts={WALKTHROUGH_START_KEYS}
      size={size}
      tooltipSide={tooltipSide}
      className={className}
      data-action={dataAction}
      onClick={() => {
        startWalkthrough();
      }}
    >
      <ListChecksIcon aria-hidden />
    </IconButton>
  );
}
