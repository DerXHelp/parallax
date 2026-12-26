import { Suspense, useRef, type RefObject } from 'react';
import { SlotBoundary } from '@web/shell/SlotBoundary';
import { PopoverContent } from '@web/ui/popover';
import { Spinner } from '@web/ui/spinner';
import type { LaterWhen } from '../lib/send-later';
import type { SendLaterBlock } from '../SendLater';
import { SendGuardContent, SendLaterContent } from './lazy-parts';
import type { GuardState, LaterState } from './types';

/** WP-161: the popover "Send later" at the send button (its content is a lazy chunk). */
export function SendLaterPopover({
  sessionKey,
  headingId,
  rootRef,
  later,
  block,
  scheduledCount,
  onSchedule,
  onCancel,
  focusField,
}: {
  sessionKey: string;
  headingId: string;
  /** The composer: writing the message meanwhile keeps the popover open. */
  rootRef: RefObject<HTMLDivElement | null>;
  later: LaterState;
  /** What keeps the field's content from being scheduled. */
  block: SendLaterBlock | null;
  scheduledCount: number;
  onSchedule: (when: LaterWhen) => void;
  onCancel: () => void;
  focusField: () => void;
}) {
  /** Closed with Escape – the focus returns to the field. */
  const escapeRef = useRef(false);
  return (
    <PopoverContent
      side="top"
      align="end"
      data-slot="send-later-popover"
      aria-labelledby={headingId}
      className="w-80"
      onOpenAutoFocus={(event) => {
        // The content focuses its first choice itself (also when its chunk comes later).
        event.preventDefault();
      }}
      onInteractOutside={(event) => {
        // Writing the message (or adding an attachment) meanwhile keeps it open.
        const target = event.target;
        if (target instanceof Node && rootRef.current?.contains(target) === true) event.preventDefault();
      }}
      onEscapeKeyDown={() => {
        escapeRef.current = true;
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (!escapeRef.current) return;
        escapeRef.current = false;
        focusField();
      }}
    >
      <SlotBoundary resetKey={sessionKey} className="p-0">
        <Suspense fallback={<Spinner className="size-3" />}>
          <SendLaterContent
            sessionKey={sessionKey}
            headingId={headingId}
            preset={later.preset}
            block={block}
            scheduledCount={scheduledCount}
            busy={later.busy}
            error={later.error}
            onSchedule={onSchedule}
            onCancel={onCancel}
            focusField={focusField}
          />
        </Suspense>
      </SlotBoundary>
    </PopoverContent>
  );
}

/** WP-159: the popover of the send guard at the send button (its content is a lazy chunk). */
export function SendGuardPopover({
  sessionKey,
  headingId,
  guard,
  count,
  tooLong,
  onAnswersFirst,
  onSendAnyway,
  onReview,
  onArchive,
  focusField,
}: {
  sessionKey: string;
  headingId: string;
  guard: GuardState;
  /** Written answers. */
  count: number;
  /** The answers alone are too long to go first: the sentence that says so. */
  tooLong: string | null;
  onAnswersFirst: () => void;
  onSendAnyway: () => void;
  onReview: () => void;
  onArchive: () => void;
  focusField: () => void;
}) {
  /** Closed with Escape – the focus returns to the field. */
  const escapeRef = useRef(false);
  return (
    <PopoverContent
      side="top"
      align="end"
      data-slot="text-questions-guard-popover"
      aria-labelledby={headingId}
      className="w-80"
      onOpenAutoFocus={(event) => {
        // The content focuses its first choice itself (also when its chunk comes later).
        event.preventDefault();
      }}
      onEscapeKeyDown={() => {
        escapeRef.current = true;
      }}
      onCloseAutoFocus={(event) => {
        // "Review answers" moves the focus into the card; Escape returns to the field.
        event.preventDefault();
        if (!escapeRef.current) return;
        escapeRef.current = false;
        focusField();
      }}
    >
      <SlotBoundary resetKey={sessionKey} className="p-0">
        <Suspense fallback={<Spinner className="size-3" />}>
          <SendGuardContent
            headingId={headingId}
            variant={guard.variant}
            count={count}
            tooLong={tooLong}
            busy={guard.busy}
            error={guard.error}
            onAnswersFirst={onAnswersFirst}
            onSendAnyway={onSendAnyway}
            onReview={onReview}
            onArchive={onArchive}
          />
        </Suspense>
      </SlotBoundary>
    </PopoverContent>
  );
}
