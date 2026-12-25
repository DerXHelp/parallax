import { LIMITS } from '@shared/common';
import type { PlanAnnotation, PlanAnnotationKind } from '@shared/model';
import { newAnnotationId } from '@web/lib/ids';
import type { TextQuote } from '@web/lib/text-anchor';

/**
 * The open editor of a plan annotation (WP-93) as plain data: what it holds, whether it can be saved and
 * the annotations with it. WP-167: it counts as unsent, and an answer that sends the annotations takes it
 * along – typed text is never dropped silently.
 */

export interface AnnotationDraft extends TextQuote {
  /** The annotation being edited; null = a new one. */
  id: string | null;
  kind: PlanAnnotationKind;
  block: number;
  /** The comment; for strike and replace the reason. */
  text: string;
  /** WP-140 §4: the replacement ("replace" only, else ''). */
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

/** Saving the editor would change the annotations (a new one, or a changed one). */
export function isDraftUnsaved(draft: AnnotationDraft): boolean {
  return canSaveDraft(draft) && (draft.id === null || isDraftDirty(draft));
}

/** The annotations with the editor's content saved, and the id of that annotation. */
export function applyAnnotationDraft(
  annotations: readonly PlanAnnotation[],
  draft: AnnotationDraft,
): { annotations: readonly PlanAnnotation[]; id: string } {
  const comment = draft.text.trim();
  const replacement = draft.kind === 'replace' ? draft.replacement.trim() : '';
  if (draft.id !== null) {
    const { id } = draft;
    return {
      id,
      annotations: annotations.map((annotation) =>
        annotation.id === id ? { ...annotation, comment, replacement } : annotation,
      ),
    };
  }
  const annotation: PlanAnnotation = {
    id: newAnnotationId(),
    kind: draft.kind,
    block: draft.block,
    quote: draft.quote,
    prefix: draft.prefix,
    suffix: draft.suffix,
    comment,
    replacement,
    createdAt: new Date().toISOString(),
  };
  return { id: annotation.id, annotations: [...annotations, annotation] };
}

/** The annotations an answer would send: with the open editor's content when it can be saved. */
export function withOpenDraft(
  annotations: readonly PlanAnnotation[],
  draft: AnnotationDraft | null,
): readonly PlanAnnotation[] {
  if (draft === null || !isDraftUnsaved(draft)) return annotations;
  if (draft.id === null && annotations.length >= LIMITS.planAnnotations) return annotations;
  return applyAnnotationDraft(annotations, draft).annotations;
}
