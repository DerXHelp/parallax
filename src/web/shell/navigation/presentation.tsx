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

/** "Presentation mode · 2 hidden sessions waiting · End" – only while the mode is on. */
export function PresentationLine() {
  const t = useT();
  const presentation = usePresentation();
  const waiting = useHiddenAttentionCount();
  if (!presentation.active) return null;
  const nothingMarked = presentation.hiddenProjects.length === 0;
  return (
    <div
      data-slot="presentation-line"
      role="status"
      className="border-brand/40 bg-brand/10 text-sidebar-foreground mx-1.5 mb-1 flex h-7 shrink-0 items-center gap-1.5 rounded-md border pr-0.5 pl-2 text-2xs"
    >
      <EyeOffIcon aria-hidden className="text-brand size-3.5 shrink-0" />
      <span className="shrink-0 font-medium">{t('navigation.presentation.line')}</span>
      {nothingMarked || waiting > 0 ? (
        <span data-slot="presentation-detail" className="text-muted-foreground min-w-0 truncate">
          {nothingMarked
            ? t('navigation.presentation.nothingMarked')
            : t('navigation.presentation.waiting', { count: waiting })}
        </span>
      ) : null}
      <span className="flex-1" />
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
