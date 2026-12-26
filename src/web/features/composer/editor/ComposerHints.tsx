import {
  CircleDotIcon,
  CornerDownRightIcon,
  GitBranchIcon,
  PaperclipIcon,
  TimerOffIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { LIMITS } from '@shared/common';
import type { WorktreeSetup } from '@shared/model';
import type { ScheduleRunStopped } from '@shared/schedules';
import { useFormat, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { useSessionSelector, useSummarySelector } from '@web/state/hooks';
import type { ComposerDecision } from '../lib/commands';
import { ownPromptSince } from '../lib/turn';
import { decisionHint } from './decision-target';

/** The quiet lines above the message field: an icon and one sentence. */
function HintLine({
  id,
  slot,
  state,
  icon: Icon,
  waiting = false,
  children,
}: {
  id?: string;
  slot: string;
  state?: string;
  icon: LucideIcon;
  waiting?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      data-slot={slot}
      data-state={state}
      className={cn(
        'mb-1 flex items-start gap-1.5 text-2xs',
        waiting ? 'text-status-waiting' : 'text-muted-foreground',
      )}
    >
      <Icon aria-hidden className="mt-px size-3 shrink-0" />
      {children}
    </p>
  );
}

/** WP-161: Parallax stopped a scheduled run after its maximum run time – until Claude works again or the user writes. */
export function RunStoppedHint({ sessionKey, working }: { sessionKey: string; working: boolean }) {
  const t = useT();
  const format = useFormat();
  const runStopped = useSummarySelector<ScheduleRunStopped | null>(
    sessionKey,
    (s) => s.scheduledRun?.stopped ?? null,
    null,
  );
  const stoppedAt = runStopped?.at ?? null;
  const continuedAfterStop = useSessionSelector<boolean>(
    sessionKey,
    (v) => stoppedAt !== null && ownPromptSince(v.items, stoppedAt),
    false,
  );
  if (runStopped === null || working || continuedAfterStop) return null;
  return (
    <HintLine slot="composer-run-stopped" icon={TimerOffIcon}>
      {t('composer.runStopped', { duration: format.duration(runStopped.minutes * 60_000) })}
    </HintLine>
  );
}

/** WP-114: the worktree is being created or its setup command runs – nothing is sent meanwhile. */
export function WorktreeSetupHint({ id, state }: { id: string; state: WorktreeSetup['state'] | null }) {
  const t = useT();
  if (state !== 'creating' && state !== 'setup') return null;
  return (
    <HintLine id={id} slot="composer-worktree-setup" state={state} icon={GitBranchIcon}>
      {t(`composer.worktreeSetup.${state}`)}
    </HintLine>
  );
}

/** Which decision Enter answers (`target`) or that one waits while Enter sends a message (`pending`). */
export function DecisionHint({
  id,
  decision,
  variant,
}: {
  id: string;
  decision: ComposerDecision;
  variant: 'target' | 'pending';
}) {
  const t = useT();
  const pending = variant === 'pending';
  return (
    <HintLine
      id={id}
      slot={pending ? 'composer-pending' : 'composer-target'}
      icon={pending ? CircleDotIcon : CornerDownRightIcon}
      waiting={pending}
    >
      {decisionHint(decision, variant, t)}
    </HintLine>
  );
}

/** An answer (and a side question, WP-66) carries no images: the chips stay for the next message (R4W-26). */
export function ImagesLaterHint({ id }: { id: string }) {
  const t = useT();
  return (
    <HintLine id={id} slot="composer-images-later" icon={PaperclipIcon}>
      {t('composer.attachments.notWithAnswer')}
    </HintLine>
  );
}

/** What of the attachments keeps the message from going out (next to the send buttons). */
export function UploadsNote({
  busy,
  failed,
  tooMany,
  tooLarge,
}: {
  busy: boolean;
  failed: boolean;
  tooMany: boolean;
  tooLarge: boolean;
}) {
  const t = useT();
  let text: string;
  if (busy) text = t('composer.attachments.pending');
  else if (failed) text = t('composer.attachments.removeFailed');
  else if (tooMany) text = t('composer.attachments.tooMany', { max: LIMITS.attachmentsMax });
  else if (tooLarge) text = t('composer.attachments.removeTooLarge');
  else return null;
  return (
    <span
      data-slot="composer-uploads"
      className={cn('text-2xs', busy ? 'text-muted-foreground' : 'text-destructive')}
    >
      {text}
    </span>
  );
}
