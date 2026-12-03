import { MessageSquareIcon, PencilIcon, ReplaceIcon, StrikethroughIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { LIMITS } from '@shared/common';
import type { PlanAnnotation, PlanAnnotationKind } from '@shared/model';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import type { TextQuote } from '@web/lib/text-anchor';
import { Button } from '@web/ui/button';
import { Textarea } from '@web/ui/textarea';

/**
 * WP-93 (ADR-234): the editor of an annotation and the note below its passage. WP-130 §4 (ADR-276):
 * "replace" edits two fields (the replacement, required and different from the quote, and the
 * optional reason) and shows the quote struck with "→ replacement" below it; a strike of a whole
 * heading reads "Strike whole section".
 */

export interface AnnotationDraft extends TextQuote {
  /** The annotation being edited; null = a new one. */
  id: string | null;
  kind: PlanAnnotationKind;
  block: number;
  /** The comment; for strike and replace the reason. */
  text: string;
  /** WP-130 §4: the replacement ("replace" only, else ''). */
  replacement: string;
  /** What the editor opened with (a label's text, the saved annotation): unchanged = nothing to lose. */
  initial: { text: string; replacement: string };
}

/** The editor holds text the user would lose (changed since it opened). */
export function isDraftDirty(draft: AnnotationDraft): boolean {
  return (
    draft.text.trim() !== draft.initial.text.trim() ||
    draft.replacement.trim() !== draft.initial.replacement.trim()
  );
}

/** A replacement is required and must differ from the quote; a comment needs text; a strike nothing. */
export function canSaveDraft(draft: AnnotationDraft): boolean {
  if (draft.kind === 'strike') return true;
  if (draft.kind === 'replace') {
    const replacement = draft.replacement.trim();
    return replacement !== '' && replacement !== draft.quote.trim();
  }
  return draft.text.trim() !== '';
}

/** The editor of an open draft (focused when it opens). */
export function AnnotationEditor({
  draft,
  onChange,
  onSave,
  onCancel,
}: {
  draft: AnnotationDraft;
  onChange: (next: AnnotationDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const firstRef = useRef<HTMLTextAreaElement>(null);
  const canSave = canSaveDraft(draft);
  const replace = draft.kind === 'replace';
  // Opened: a replacement starts as the quote, all of it selected (typing replaces it); a label's
  // text keeps the caret at its end (the user goes on writing).
  // (`replace` never changes while an editor is open: this runs once, when it opens.)
  useEffect(() => {
    const field = firstRef.current;
    if (field === null) return;
    field.focus();
    if (replace) field.select();
    else field.setSelectionRange(field.value.length, field.value.length);
  }, [replace]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSave) onSave();
    }
  };
  const reason = (
    <Textarea
      ref={replace ? undefined : firstRef}
      value={draft.text}
      maxLength={LIMITS.planAnnotationChars}
      aria-label={replace ? t('decisions.annotations.reasonLabel') : t('decisions.annotations.editorLabel')}
      placeholder={
        draft.kind === 'comment'
          ? t('decisions.annotations.placeholder')
          : t('decisions.annotations.reasonPlaceholder')
      }
      className={cn('max-h-48 bg-background', replace ? 'min-h-8' : 'min-h-10')}
      onChange={(event) => {
        onChange({ ...draft, text: event.target.value });
      }}
      onKeyDown={onKeyDown}
    />
  );
  return (
    <div
      data-slot="plan-annotation-editor"
      data-kind={draft.kind}
      className="bg-muted/40 mt-1.5 grid gap-1.5 rounded-md border p-2"
    >
      {draft.quote === '' ? null : (
        <p
          className={cn(
            'text-muted-foreground line-clamp-2 border-l-2 pl-2 text-xs italic',
            replace && 'decoration-success line-through',
          )}
        >
          {draft.quote}
        </p>
      )}
      {replace ? (
        <Textarea
          ref={firstRef}
          value={draft.replacement}
          maxLength={LIMITS.planAnnotationChars}
          aria-label={t('decisions.annotations.replacementLabel')}
          placeholder={t('decisions.annotations.replacementPlaceholder')}
          className="max-h-48 min-h-10 bg-background"
          onChange={(event) => {
            onChange({ ...draft, replacement: event.target.value });
          }}
          onKeyDown={onKeyDown}
        />
      ) : null}
      {reason}
      <div className="flex items-center justify-end gap-1.5">
        {replace && !canSave ? (
          <span className="text-muted-foreground mr-auto text-2xs" data-slot="plan-replace-hint">
            {t('decisions.annotations.replacementHint')}
          </span>
        ) : null}
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t('decisions.annotations.cancel')}
        </Button>
        <Button size="sm" data-action="save-annotation" disabled={!canSave} onClick={onSave}>
          {t('decisions.annotations.save')}
        </Button>
      </div>
    </div>
  );
}

const NOTE_STYLE: Readonly<Record<PlanAnnotationKind, string>> = {
  comment: 'border-warning/40 bg-warning/10',
  strike: 'border-destructive/30 bg-destructive/5',
  replace: 'border-success/40 bg-success/5',
};

function NoteIcon({ kind }: { kind: PlanAnnotationKind }) {
  if (kind === 'strike')
    return <StrikethroughIcon aria-hidden className="text-destructive mt-0.5 size-3.5 shrink-0" />;
  if (kind === 'replace')
    return <ReplaceIcon aria-hidden className="text-success mt-0.5 size-3.5 shrink-0" />;
  return <MessageSquareIcon aria-hidden className="text-warning mt-0.5 size-3.5 shrink-0" />;
}

/** "→ replacement" (WP-130 §4) – the arrow is decoration, a screen reader hears "Replace with". */
export function ReplacementLine({ replacement, className }: { replacement: string; className?: string }) {
  const t = useT();
  return (
    <span
      data-slot="plan-annotation-replacement"
      className={cn('text-success flex min-w-0 gap-1 font-medium', className)}
    >
      <span aria-hidden>{t('decisions.annotations.replacementArrow')}</span>
      <span className="sr-only">{t('decisions.annotations.replacementLabel')}</span>
      <span className="min-w-0 break-words whitespace-pre-wrap">{replacement.trim()}</span>
    </span>
  );
}

/** The note of one annotation below its passage (edit and delete while the version is open). */
export function AnnotationNote({
  annotation,
  section,
  active,
  editable,
  onActivate,
  onEdit,
  onRemove,
}: {
  annotation: PlanAnnotation;
  /** WP-130 §4: a strike of a whole heading (it strikes its section). */
  section: boolean;
  active: boolean;
  editable: boolean;
  onActivate: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { kind } = annotation;
  const comment = annotation.comment.trim();
  let quote = annotation.quote;
  if (quote === '')
    quote = section ? t('decisions.annotations.wholeSection') : t('decisions.annotations.wholeBlock');
  return (
    <div
      data-slot="plan-annotation"
      data-annotation-id={annotation.id}
      data-kind={kind}
      data-section={section ? 'true' : undefined}
      data-active={active ? 'true' : undefined}
      className={cn(
        'group/note mt-1.5 flex gap-2 rounded-md border px-2 py-1.5 text-xs transition-colors',
        NOTE_STYLE[kind],
        active && 'ring-ring ring-2',
      )}
      onClick={onActivate}
    >
      <NoteIcon kind={kind} />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p
          className={cn(
            'text-muted-foreground line-clamp-1 italic',
            kind === 'replace' && 'decoration-success line-through',
          )}
        >
          {quote}
        </p>
        {kind === 'strike' ? (
          <p className="font-medium">
            {section ? t('decisions.annotations.struckSection') : t('decisions.annotations.struck')}
          </p>
        ) : null}
        {kind === 'replace' ? <ReplacementLine replacement={annotation.replacement} /> : null}
        {comment === '' ? null : <p className="break-words whitespace-pre-wrap">{comment}</p>}
      </div>
      {editable ? (
        <div className="flex shrink-0 items-start gap-0.5 opacity-60 group-hover/note:opacity-100 focus-within:opacity-100">
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t('decisions.annotations.edit')}
            title={t('decisions.annotations.edit')}
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
          >
            <PencilIcon aria-hidden className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            data-action="remove-annotation"
            aria-label={t('decisions.annotations.remove')}
            title={t('decisions.annotations.remove')}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
          >
            <Trash2Icon aria-hidden className="size-3.5" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
