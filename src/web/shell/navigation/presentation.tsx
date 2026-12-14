import { EyeOffIcon } from 'lucide-react';
import { useT } from '@web/i18n';
import { useHiddenAttentionCount } from '@web/state/hooks';
import { setPresentationActive, togglePresentation, usePresentation } from '@web/state/presentation';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { useShortcut } from '../shortcuts';

/**
 * WP-164 (ADR-325): the presentation mode in the sidebar – Alt+Shift+P, the line under the title
 * row while it is on (with the number of hidden sessions that wait, never their names) and the icon
 * of the collapsed sidebar. Turning it on and off: settings menu, this line, the shortcut.
 */

export const PRESENTATION_KEYS = 'Alt+Shift+P';

/** Registers Alt+Shift+P (in the Sidebar: it stays mounted while collapsed). */
export function usePresentationShortcut(): void {
  useShortcut({
    id: 'navigation.presentation',
    keys: PRESENTATION_KEYS,
    description: 'navigation.shortcuts.presentation',
    allowInInputs: true,
    run: () => {
      togglePresentation();
      return true;
    },
  });
}

/**
 * "Presentation mode … End" – only while the mode is on; below it, when there is one, the detail
 * ("2 hidden sessions waiting", "no project marked") on a line of its own: the w-72 sidebar has no
 * room for both.
 */
export function PresentationLine() {
  const t = useT();
  const presentation = usePresentation();
  const waiting = useHiddenAttentionCount();
  if (!presentation.active) return null;
  let detail: string | null = null;
  if (presentation.hiddenProjects.length === 0) detail = t('navigation.presentation.nothingMarked');
  else if (waiting > 0) detail = t('navigation.presentation.waiting', { count: waiting });
  return (
    <div
      data-slot="presentation-line"
      role="status"
      className="border-brand/40 bg-brand/10 text-sidebar-foreground mx-1.5 mb-1 grid shrink-0 gap-px rounded-md border py-0.5 pr-0.5 pl-2 text-2xs"
    >
      <div className="flex min-h-6 items-center gap-1.5">
        <EyeOffIcon aria-hidden className="text-brand size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{t('navigation.presentation.line')}</span>
        <Button
          variant="ghost"
          size="sm"
          data-action="presentation-end"
          className="h-6 shrink-0 px-1.5 text-2xs"
          onClick={() => {
            setPresentationActive(false);
          }}
        >
          {t('navigation.presentation.end')}
        </Button>
      </div>
      {detail === null ? null : (
        // Under the text, past the icon (size-3.5 + gap-1.5).
        <span data-slot="presentation-detail" className="text-muted-foreground pr-1.5 pb-0.5 pl-5">
          {detail}
        </span>
      )}
    </div>
  );
}

/** The icon of the collapsed sidebar while the mode is on; a click ends it. */
export function PresentationRailButton() {
  const t = useT();
  const presentation = usePresentation();
  const waiting = useHiddenAttentionCount();
  if (!presentation.active) return null;
  return (
    <IconButton
      label={
        waiting > 0
          ? t('navigation.presentation.railWaiting', { count: waiting })
          : t('navigation.presentation.rail')
      }
      tooltipSide="right"
      size="icon"
      data-action="rail-presentation-end"
      className="text-brand"
      onClick={() => {
        setPresentationActive(false);
      }}
    >
      <EyeOffIcon aria-hidden />
    </IconButton>
  );
}
