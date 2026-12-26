import { ChevronRightIcon, HighlighterIcon } from 'lucide-react';
import { useId, useState } from 'react';
import type { DiffStats } from '@web/lib/diff';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { clipText } from '@web/lib/plain-text';
import type { BlockChange } from '@web/lib/plan-compare';
import type { PlanBlock } from '@web/lib/plan-blocks';
import { useFeatureSlots } from '@web/shell/slots';
import { Button } from '@web/ui/button';
import { Toggle } from '@web/ui/toggle';
import { TOOL_LABEL } from '../lib/plan-toolbar';
import { setHighlightChanges, useHighlightChanges } from '../state/bar-store';

/**
 * WP-140 §2 (ADR-291): the parts that show what changed since the previous version – "+N −M to
 * vK" (card, plan tab), the bar and label of a changed/new/moved block, the removed passages
 * (folded, the old text struck through), the removed words below a changed block and the toggle
 * "Highlight changes". A status is never color only: every bar comes with a text.
 */

/** "+3 −1 to v1" (lines); the screen reader hears the whole sentence. */
export function PlanChangeStats({
  stats,
  version,
  className,
}: {
  stats: DiffStats;
  /** The version compared with. */
  version: number;
  className?: string;
}) {
  const t = useT();
  return (
    <span
      data-slot="plan-change-stats"
      className={cn('inline-flex items-baseline gap-1 text-2xs whitespace-nowrap tabular-nums', className)}
    >
      <span aria-hidden className="text-success font-medium">
        {t('decisions.changes.added', { count: stats.added })}
      </span>
      <span aria-hidden className="text-destructive font-medium">
        {t('decisions.changes.removed', { count: stats.removed })}
      </span>
      <span aria-hidden className={cn('text-muted-foreground', TOOL_LABEL)}>
        {t('decisions.changes.to', { version })}
      </span>
      <span className="sr-only">
        {t('decisions.changes.statsLabel', { added: stats.added, removed: stats.removed, version })}
      </span>
    </span>
  );
}

const BAR: Readonly<Record<Exclude<BlockChange, 'same'>, string>> = {
  changed: 'bg-warning',
  added: 'bg-success',
  moved: 'bg-info',
};

const LABEL: Readonly<Record<Exclude<BlockChange, 'same'>, string>> = {
  changed: 'text-warning',
  added: 'text-success',
  moved: 'text-info',
};

/**
 * Bar at the left edge of a changed, new or moved block with its status as text: visible on the
 * first block of a run of the same status (`labelled`; floats right, so only the first line makes
 * room for it), for screen readers on every block. Placed before the block's text (outside the
 * annotated `[data-plan-text]`).
 */
export function ChangeMark({
  change,
  version,
  labelled,
}: {
  change: Exclude<BlockChange, 'same'>;
  version: number;
  labelled: boolean;
}) {
  const t = useT();
  const hint = t(`decisions.changes.statusHint.${change}`, { version });
  return (
    <>
      <span
        aria-hidden
        title={hint}
        data-slot="plan-change-bar"
        className={cn('absolute top-0.5 bottom-0.5 left-1 w-[3px] rounded-full', BAR[change])}
      />
      {labelled ? (
        <span
          aria-hidden
          title={hint}
          data-slot="plan-change-label"
          className={cn('float-right ml-2 text-2xs leading-5 font-medium', LABEL[change])}
        >
          {t(`decisions.changes.status.${change}`)}
        </span>
      ) : null}
      <span className="sr-only">{hint}</span>
    </>
  );
}

/** "Passage removed" where removed blocks stood; unfolds the old text, struck through. */
export function RemovedPassages({
  sessionKey,
  blocks,
  before,
  version,
}: {
  sessionKey: string;
  blocks: readonly PlanBlock[];
  /** The block of the new plan they stand before (`data-plan-removed`, "Show in vN"). */
  before: number;
  version: number;
}) {
  const t = useT();
  const { Markdown } = useFeatureSlots();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div
      data-slot="plan-removed"
      data-plan-removed={before}
      tabIndex={-1}
      className="data-[revealed=true]:ring-ring relative mt-1 pl-6 outline-none data-[revealed=true]:rounded-sm data-[revealed=true]:ring-2"
    >
      <span
        aria-hidden
        className="bg-destructive/60 absolute top-0.5 bottom-0.5 left-1 w-[3px] rounded-full"
      />
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground -ml-2 h-5 px-1.5 text-2xs"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={t('decisions.changes.removedHint', { version })}
        data-action="toggle-removed"
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <ChevronRightIcon aria-hidden className={cn('size-3 transition-transform', open && 'rotate-90')} />
        {t('decisions.changes.removedPassages', { count: blocks.length })}
      </Button>
      {open ? (
        <del
          id={id}
          data-slot="plan-removed-text"
          className="text-muted-foreground decoration-destructive/70 mt-1 grid gap-2 line-through"
        >
          {blocks.map((block) => (
            <Markdown key={block.startLine} text={block.text} sessionKey={sessionKey} />
          ))}
        </del>
      ) : null}
    </div>
  );
}

/** Most removed passages listed below a changed block (more: "…"). */
const REMOVED_WORDS_MAX = 12;
const REMOVED_WORD_CHARS = 80;

/** "Removed: old words · …" below a changed block while changes are highlighted. */
export function RemovedWords({ removed }: { removed: readonly string[] }) {
  const t = useT();
  if (removed.length === 0) return null;
  const shown = removed.slice(0, REMOVED_WORDS_MAX);
  return (
    <p data-slot="plan-removed-words" className="text-muted-foreground mt-0.5 text-2xs">
      <span className="mr-1">{t('decisions.changes.removedWords')}</span>
      {shown.map((passage, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden>{' · '}</span> : null}
          <del className="decoration-destructive/70">{clipText(passage, REMOVED_WORD_CHARS)}</del>
        </span>
      ))}
      {removed.length > shown.length ? (
        <span aria-hidden>
          {' · '}
          {'…'}
        </span>
      ) : null}
    </p>
  );
}

/** The toggle "Highlight changes" (one state per window, not persisted). */
export function HighlightChangesToggle() {
  const t = useT();
  const on = useHighlightChanges();
  return (
    <Toggle
      size="sm"
      variant="outline"
      pressed={on}
      data-action="highlight-changes"
      title={t('decisions.changes.highlightHint')}
      onPressedChange={setHighlightChanges}
    >
      <HighlighterIcon aria-hidden />
      <span className={TOOL_LABEL}>{t('decisions.changes.highlight')}</span>
    </Toggle>
  );
}
