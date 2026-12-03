import { ChevronRightIcon, EllipsisIcon, ListTreeIcon, MessageSquareIcon } from 'lucide-react';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import type { PlanOutline } from '@web/lib/plan-outline';
import { Button } from '@web/ui/button';

/**
 * WP-130 §3 (ADR-275): the outline of the plan tab – its headings as jump marks (a row below the
 * annotation bar; with the side panel "Wide" a narrow column on the left) – and folding a section at
 * its heading: the toggle in the margin and, while folded, a line with the number of hidden passages
 * and of the annotations on them (folding hides, it never drops an annotation).
 */

export function PlanOutlineNav({
  outline,
  folded,
  variant,
  className,
  onJump,
}: {
  outline: PlanOutline;
  /** Folded headings (blocks). */
  folded: ReadonlySet<number>;
  variant: 'row' | 'sidebar';
  className?: string;
  onJump: (block: number) => void;
}) {
  const t = useT();
  const sidebar = variant === 'sidebar';
  return (
    <nav
      aria-label={t('decisions.outline.label')}
      data-slot="plan-outline"
      data-variant={variant}
      className={cn('min-w-0', sidebar ? 'text-xs' : 'flex items-center gap-1 text-2xs', className)}
    >
      {sidebar ? (
        <p className="text-muted-foreground mb-1 px-1.5 text-2xs font-medium">
          {t('decisions.outline.label')}
        </p>
      ) : (
        <ListTreeIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      )}
      <ol className={cn('min-w-0', sidebar ? 'grid gap-px' : 'flex items-center gap-0.5 overflow-x-auto')}>
        {outline.entries.map((entry) => {
          const deeper = entry.level > outline.topLevel;
          const isFolded = folded.has(entry.block);
          return (
            <li key={entry.block} className={cn('min-w-0', sidebar ? (deeper ? 'pl-3' : '') : 'shrink-0')}>
              <button
                type="button"
                data-action="outline-jump"
                data-block={entry.block}
                title={t('decisions.outline.jump', { title: entry.text })}
                aria-label={isFolded ? t('decisions.outline.foldedEntry', { title: entry.text }) : undefined}
                className={cn(
                  'hover:bg-muted focus-visible:ring-ring flex max-w-full min-w-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-left outline-none focus-visible:ring-2',
                  sidebar ? 'w-full' : 'max-w-48',
                  deeper ? 'text-muted-foreground' : 'font-medium',
                )}
                onClick={() => {
                  onJump(entry.block);
                }}
              >
                {isFolded ? <ChevronRightIcon aria-hidden className="size-3 shrink-0" /> : null}
                <span className="truncate">{entry.text}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The fold toggle in the margin left of a heading (visible on hover/focus, always while folded). */
export function SectionFoldButton({
  title,
  folded,
  onToggle,
}: {
  title: string;
  folded: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const label = folded ? t('decisions.outline.unfold', { title }) : t('decisions.outline.fold', { title });
  return (
    <Button
      variant="ghost"
      size="icon"
      data-action="fold-section"
      aria-expanded={!folded}
      aria-label={label}
      title={label}
      className={cn(
        'text-muted-foreground absolute top-0.5 -left-4 size-4 rounded-sm',
        folded ? 'opacity-100' : 'opacity-0 group-hover/block:opacity-100 focus-visible:opacity-100',
      )}
      onClick={onToggle}
    >
      <ChevronRightIcon aria-hidden className={cn('size-3 transition-transform', !folded && 'rotate-90')} />
    </Button>
  );
}

/** "3 passages hidden · 2 annotations" below a folded heading; a click unfolds it. */
export function FoldedSection({
  title,
  hidden,
  annotations,
  onUnfold,
}: {
  title: string;
  /** Hidden blocks. */
  hidden: number;
  /** Annotations on the hidden blocks. */
  annotations: number;
  onUnfold: () => void;
}) {
  const t = useT();
  const unfold = t('decisions.outline.unfold', { title });
  // One sentence for screen readers (the visible parts are separate spans).
  const label = [
    t('decisions.outline.hidden', { count: hidden }),
    annotations === 0 ? null : t('decisions.annotations.count', { count: annotations }),
    unfold,
  ]
    .filter((part) => part !== null)
    .join(', ');
  return (
    <button
      type="button"
      data-slot="plan-folded"
      data-action="unfold-section"
      title={unfold}
      aria-label={label}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring mt-1 inline-flex items-center gap-1.5 rounded-sm text-2xs outline-none focus-visible:ring-2"
      onClick={onUnfold}
    >
      <EllipsisIcon aria-hidden className="size-3.5" />
      <span>{t('decisions.outline.hidden', { count: hidden })}</span>
      {annotations === 0 ? null : (
        <>
          <span aria-hidden>·</span>
          <MessageSquareIcon aria-hidden className="text-warning size-3" />
          <span data-slot="plan-folded-annotations">
            {t('decisions.annotations.count', { count: annotations })}
          </span>
        </>
      )}
    </button>
  );
}
