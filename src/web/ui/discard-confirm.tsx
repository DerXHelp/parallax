import type { ReactNode, Ref } from 'react';
import { Alert } from './alert';
import { Button } from './button';

export interface DiscardConfirmProps {
  /** `data-slot` of the question (tests, E2E). */
  slot: string;
  /** Texts from `t()`. */
  title: string;
  children?: ReactNode;
  keepLabel: string;
  discardLabel: string;
  /** `data-action` of the two buttons. */
  keepAction: string;
  discardAction: string;
  onKeep: () => void;
  onDiscard: () => void;
  keepRef?: Ref<HTMLButtonElement>;
}

/**
 * The inline question before unsaved changes are lost: "Keep editing" first, with the focus (a
 * repeated Enter discards nothing), then "Discard". The caller treats Esc as "Keep editing" and gives
 * the focus back to where the user typed.
 */
export function DiscardConfirm({
  slot,
  title,
  children,
  keepLabel,
  discardLabel,
  keepAction,
  discardAction,
  onKeep,
  onDiscard,
  keepRef,
}: DiscardConfirmProps) {
  return (
    <Alert
      tone="warning"
      data-slot={slot}
      title={title}
      actions={
        <>
          <Button
            ref={keepRef}
            size="sm"
            variant="outline"
            data-action={keepAction}
            autoFocus
            onClick={onKeep}
          >
            {keepLabel}
          </Button>
          <Button size="sm" variant="ghost" data-action={discardAction} onClick={onDiscard}>
            {discardLabel}
          </Button>
        </>
      }
    >
      {children}
    </Alert>
  );
}
