import { KeyboardIcon } from 'lucide-react';
import { useId } from 'react';
import { useT, type TranslationKey } from '@web/i18n';
import { openShortcutHelp } from '@web/shell/ShortcutHelp';
import { shortcutKeyLabels } from '@web/shell/shortcuts';
import { Button } from '@web/ui/button';
import { KbdGroup } from '@web/ui/kbd';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { PLAN_KEYS } from '../lib/plan-shortcuts';

/**
 * WP-140 §4 (ADR-293): the overview of the plan tab's shortcuts – `?` inside the tab or the keyboard
 * button in its header. Non-modal (Radix popover: Escape and a click outside close it, the focus goes
 * back to the button); "All shortcuts" opens the window's `?` help.
 */

const ROWS: readonly { keys: string; label: TranslationKey }[] = [
  { keys: PLAN_KEYS.next, label: 'decisions.planShortcuts.next' },
  { keys: PLAN_KEYS.previous, label: 'decisions.planShortcuts.previous' },
  { keys: PLAN_KEYS.comment, label: 'decisions.planShortcuts.comment' },
  { keys: PLAN_KEYS.changes, label: 'decisions.planShortcuts.changes' },
  { keys: PLAN_KEYS.help, label: 'decisions.planShortcuts.help' },
  { keys: 'Escape', label: 'decisions.planShortcuts.escape' },
];

export function PlanShortcutsHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const titleId = useId();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          data-action="plan-shortcuts"
          aria-label={t('decisions.planShortcuts.open')}
          title={t('decisions.planShortcuts.openHint', { key: PLAN_KEYS.help })}
        >
          <KeyboardIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="grid w-80 gap-2"
        data-slot="plan-shortcuts"
        aria-labelledby={titleId}
      >
        <h3 id={titleId} className="text-ui font-semibold">
          {t('decisions.planShortcuts.title')}
        </h3>
        <dl className="divide-border grid divide-y text-xs">
          {ROWS.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 py-1.5">
              <dt>{t(row.label)}</dt>
              <dd>
                <KbdGroup keys={shortcutKeyLabels(row.keys, t)} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground text-2xs">{t('decisions.planShortcuts.scope')}</p>
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          data-action="all-shortcuts"
          onClick={() => {
            onOpenChange(false);
            openShortcutHelp();
          }}
        >
          {t('decisions.planShortcuts.all')}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
