import type { RefObject } from 'react';
import type { PromptPriority } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { NativeCommand } from '../lib/slash';
import type { SendGuardVariant } from '../lib/text-question-answers';

/** The message field (focus, caret). */
export type FieldRef = RefObject<HTMLTextAreaElement | null>;

/** `primary` = Enter / main button, `answer` = explicit "Send as answer" (decision not the Enter target). */
export type Via = 'primary' | 'answer' | 'message' | 'now';

/** WP-159 §3.5: what the send guard held back – it goes out unchanged after "Send anyway". */
export type GuardRequest =
  | { kind: 'message'; message: string; priority: PromptPriority }
  /** A slash command passed to Claude Code (`/compact`, a skill); `keepDraft`: not from the field. */
  | { kind: 'command'; message: string; priority: PromptPriority; keepDraft: boolean }
  /** A native command that sends a prompt (`/plan <text>`): asked before the mode switches. */
  | { kind: 'native'; command: NativeCommand; args: string }
  | { kind: 'exit' };

export interface GuardState {
  request: GuardRequest;
  variant: SendGuardVariant;
  /** The field when the guard asked: what the user writes after that is never sent or cleared with it. */
  typed: string;
  busy: boolean;
  error: ErrorPayload | null;
}

/** WP-161: the popover "Send later" (`preset`: the rate-limit banner opened it with "after the reset"). */
export interface LaterState {
  preset: 'afterReset' | null;
  /** `session.schedulePrompt` is on its way. */
  busy: boolean;
  error: ErrorPayload | null;
}

export interface SendOptions {
  /** The send guard asked already (or must not, e.g. the answers themselves): no question. */
  bypassGuard?: boolean;
  /** A command passed to Claude Code: never mixed into the answers. */
  command?: boolean;
  /** WP-159: the "questions in text" whose answers this prompt carries. */
  textQuestionIds?: readonly string[];
  /** Only this text goes: the field (a command, a side question, an answer) and the attachments stay. */
  keepDraft?: boolean;
  /** The failure for the caller to show (the guard's popover); default a notice. */
  onError?: (error: ErrorPayload) => void;
}
