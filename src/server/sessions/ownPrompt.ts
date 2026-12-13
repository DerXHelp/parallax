/**
 * The core of an own prompt of the user (`session.sendPrompt`; WP-161: also a message scheduled for later,
 * laterPrompts.ts) – inside the lifecycle lock, after the attachments were checked and materialized:
 * stop epoch, then the prompt is accepted (no auto-retry, no scheduled "continue", the run of a plan ends
 * its automatic continue, the prompt title), a dormant session starts, the prompt goes out. A throw means
 * it was NOT sent (`deliverPrompt` refuses before `agent.send`).
 */
import type { ClientId, PromptPriority } from '@shared/common';
import type { PromptAttachments } from './attachments';
import { cancelContinue } from './continuePlan';
import { assertNotStopped, type EngineCore, type EntryState, type StopEpoch } from './entryState';
import { deliverPrompt, startRuntime } from './runtime';
import { titleFromPrompt } from './summary';

/** An own prompt: no auto-retry, no scheduled "continue" (ADR-112), the prompt title. */
export function acceptOwnPrompt(s: EntryState, text: string): void {
  s.cancelRetry();
  cancelContinue(s);
  // WP-160 (§4.7): the user took over this run – no automatic "continue" for it any more.
  const run = s.entry.scheduledRun;
  if (run !== null && !run.autoContinueEnded) {
    s.patch((e) => ({ ...e, scheduledRun: { ...run, autoContinueEnded: true } }));
  }
  // WP-161 (§2 D): and Parallax never stops it for the plan's maximum run time.
  s.markAttended();
  if (s.entry.titleSource === 'none') {
    const title = titleFromPrompt(text);
    if (title !== null) {
      s.promptTitle = title;
      s.patch((e) => ({ ...e, title, titleSource: 'prompt' }));
    }
  }
}

export interface OwnPrompt {
  text: string;
  /** Checked and materialized (attachments.ts). */
  attachments: PromptAttachments;
  pastes: readonly string[];
  priority: PromptPriority;
  /** The stop epoch when the command (or timer) arrived. */
  since: StopEpoch;
  /** The window that sent it (null: a timer of Parallax). */
  byClientId: ClientId | null;
}

/** Accepts, starts if needed and sends (inside the lifecycle lock); returns the message uuid. */
export async function deliverOwnPrompt(core: EngineCore, s: EntryState, prompt: OwnPrompt): Promise<string> {
  assertNotStopped(core, prompt.since, s.id);
  // CR2-04: only a prompt past every check changes plan, retry and title.
  acceptOwnPrompt(s, prompt.text);
  if (s.runtime === null) await startRuntime(s, core, { byClientId: prompt.byClientId, since: prompt.since });
  return deliverPrompt(s, core, prompt.text, prompt.priority, prompt.since, {
    attachments: prompt.attachments,
    pastes: prompt.pastes,
    own: true,
  });
}
