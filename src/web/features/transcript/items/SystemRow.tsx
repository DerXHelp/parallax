import {
  BellIcon,
  BookOpenIcon,
  CircleStopIcon,
  CornerDownLeftIcon,
  ExternalLinkIcon,
  LayersIcon,
  MessageSquareCheckIcon,
  MessageSquareDashedIcon,
  MessageSquareIcon,
  MessageSquareLockIcon,
  MessageSquareXIcon,
  RotateCwIcon,
  ScissorsIcon,
  ShieldXIcon,
  SquarePenIcon,
  SquareTerminalIcon,
  WebhookIcon,
  type LucideIcon,
} from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { parseSessionKey } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import { isHttpUrl, type SystemItem } from '@shared/model';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { openExternalLink } from '@web/lib/external-link';
import { shortPath } from '@web/lib/path-display';
import { LoginButton } from '@web/shell/login/LoginButton';
import { useHookDisplay } from '@web/state/hook-display';
import { useSummarySelector } from '@web/state/hooks';
import { TONE_ICON, type AlertTone } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { CappedContent } from '../components/CappedContent';
import { Disclosure } from '../components/Disclosure';
import { ToolFileLink } from '../components/ToolFileLink';
import { useLazyTranscriptT, type LazyTranscriptKey, type LazyTranscriptT } from '../i18n-lazy';
import { isBlockingHook, isFailedHook, isHookShown } from '../lib/grouping';
import { deniedTitleKey } from '../lib/permission-denied';
import { isKnownRateLimitWindow } from '../lib/rate-limit';
import { readAgentInput } from '../lib/tool-input';
import { getToolRenderer } from '../renderers';
import { TerminalOutput, toolLabel } from '../renderers/parts';
import { expansionKey } from '../state/expansion';
import { useToolCall } from '../state/item-index';

/**
 * System items (Plan "System-Elemente", architecture §6). Transcript notices have no live-region
 * role: the transcript is history (rows re-mount while scrolling); live hints come from the shell
 * (notifications, banners).
 */

const NOTICE_TONE: Readonly<Record<AlertTone, string>> = {
  info: 'border-info/30 bg-info/8 [&>svg]:text-info',
  warning: 'border-warning/35 bg-warning/8 [&>svg]:text-warning',
  error: 'border-destructive/35 bg-destructive/8 [&>svg]:text-destructive',
  success: 'border-success/30 bg-success/8 [&>svg]:text-success',
};

function Notice({
  tone,
  title,
  icon,
  children,
}: {
  tone: AlertTone;
  title: ReactNode;
  /** Instead of the tone's icon. */
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <div
      data-tone={tone}
      className={cn(
        'grid grid-cols-[auto_1fr] items-start gap-x-2 rounded-md border px-3 py-1.5 text-xs [&>svg]:mt-0.5 [&>svg]:size-3.5',
        NOTICE_TONE[tone],
      )}
    >
      <Icon aria-hidden />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5">
        <div className="font-medium">{title}</div>
        {children === undefined ? null : <div className="text-muted-foreground break-words">{children}</div>}
      </div>
    </div>
  );
}

function Line({
  icon: Icon,
  children,
  className,
}: {
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('text-muted-foreground flex min-w-0 items-start gap-1.5 text-xs', className)}>
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

/**
 * Horizontal divider with a label (compaction, new conversation, console handoff). The lines are
 * decoration only – the label stays readable (a `separator` role would hide its text).
 */
function Divider({ icon: Icon, children, slot }: { icon: LucideIcon; children: ReactNode; slot?: string }) {
  return (
    <div data-slot={slot} className="text-muted-foreground flex items-center gap-2 py-1 text-2xs">
      <span aria-hidden className="bg-border h-px flex-1" />
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 text-center">{children}</span>
      <span aria-hidden className="bg-border h-px flex-1" />
    </div>
  );
}

type DeniedItem = Extract<SystemItem, { event: 'permission_denied' }>;

/**
 * fix/ablehnung-im-agenten: a tool call the CLI denied without asking (auto mode, a rule, a background agent
 * that cannot ask …): who decided (title) and when, what was attempted (the summary of the denied call), the
 * reason, and – folded – the text the CLI returned to Claude (instructions for the model, not for the user).
 * A subagent's denial is nested in its Agent card next to the call; an older entry stored at top level
 * names the subagent its call ran in.
 */
const PermissionDeniedRow = memo(function PermissionDeniedRow({
  item,
  sessionKey,
}: {
  item: DeniedItem;
  sessionKey: string;
}) {
  const { t, format } = useI18n();
  const lt = useLazyTranscriptT();
  const call = useToolCall(sessionKey, item.toolUseId);
  const agent = useToolCall(sessionKey, item.parentToolUseId === null ? (call?.parentToolUseId ?? '') : '');
  const tool = toolLabel(item.toolName === '' ? (call?.toolName ?? '') : item.toolName, t);
  const summary = call === null ? null : (getToolRenderer(call.toolName).summary?.(call, t) ?? null);
  const agentName =
    agent === null
      ? null
      : (readAgentInput(agent.input)?.description ?? agent.task?.description ?? agent.toolName);
  const reason = item.reason?.trim() ?? '';
  const message = item.message.trim();
  return (
    <div data-slot="permission-denied" data-item-id={item.id} data-reason-type={item.reasonType ?? undefined}>
      <Notice
        tone="error"
        icon={ShieldXIcon}
        title={
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="min-w-0">{lt(deniedTitleKey(item.reasonType), { tool })}</span>
            <time dateTime={item.at} className="text-muted-foreground text-2xs font-normal tabular-nums">
              {format.time(item.at)}
            </time>
          </span>
        }
      >
        {agentName === null ? null : (
          <span data-slot="permission-denied-agent" className="block">
            {lt('system.denied.subagent', { name: agentName })}
          </span>
        )}
        {summary === null || summary === '' ? null : (
          <span data-slot="permission-denied-call" className="text-foreground block truncate">
            {summary}
          </span>
        )}
        {reason === '' ? null : (
          <span data-slot="permission-denied-reason" className="block">
            {lt('system.denied.reason', { reason })}
          </span>
        )}
        {message === '' ? null : (
          <Disclosure
            stateKey={expansionKey(sessionKey, item.id)}
            header={<span className="text-muted-foreground text-xs">{lt('system.denied.message')}</span>}
          >
            <p className="mt-1 whitespace-pre-wrap">{message}</p>
          </Disclosure>
        )}
      </Notice>
    </div>
  );
});

type HookItem = Extract<SystemItem, { event: 'hook' }>;

/** `PreToolUse:Write` → `Write` (the tool a tool hook ran for); null for other hooks. */
function hookTool(item: HookItem): string | null {
  const colon = item.hookName.indexOf(':');
  if (colon < 0 || !item.hookEvent.endsWith('ToolUse')) return null;
  const tool = item.hookName.slice(colon + 1).trim();
  return tool === '' ? null : tool;
}

/** WP-167: what to do after a crash – nothing special. */
function CrashHint() {
  const lt = useLazyTranscriptT();
  return (
    <p data-slot="crash-continue" className="text-muted-foreground">
      {lt('system.crashContinue')}
    </p>
  );
}

/**
 * A hook run (WP-69, setting `hookDisplay` – the list hides what the setting leaves out; nested rows
 * check it here): a failed run as an error notice – "blocked" for exit code 2 (the tool call, the
 * prompt, the stop), else "failed" with its exit code – and its output to open; a successful or
 * running one as a quiet line (output to open when there is any).
 */
const HookRow = memo(function HookRow({ item, sessionKey }: { item: HookItem; sessionKey: string }) {
  const { t } = useI18n();
  const lt = useLazyTranscriptT();
  const hooks = useHookDisplay();
  if (!isHookShown(item, hooks)) return null;
  const output =
    item.output.text.trim() === '' ? null : (
      <CappedContent text={item.output.text} truncated={item.output.truncated} sessionKey={sessionKey}>
        {(text) => <TerminalOutput text={text} />}
      </CappedContent>
    );
  if (isFailedHook(item)) {
    const tool = hookTool(item);
    let title: string;
    if (isBlockingHook(item)) {
      title =
        tool === null
          ? lt('system.hookBlocked', { name: item.hookName })
          : lt('system.hookBlockedTool', { event: item.hookEvent, tool });
    } else {
      title =
        item.exitCode === null
          ? lt('system.hookFailed', { name: item.hookName })
          : lt('system.hookFailedCode', { name: item.hookName, code: item.exitCode });
    }
    return (
      <div data-slot="hook-failed" data-hook={item.hookName}>
        <Notice tone="error" title={title}>
          {output === null ? undefined : (
            <Disclosure
              stateKey={expansionKey(sessionKey, item.id)}
              header={<span className="text-muted-foreground text-xs">{lt('system.hookOutput')}</span>}
            >
              <div className="mt-1">{output}</div>
            </Disclosure>
          )}
        </Notice>
      </div>
    );
  }
  const label = (
    <span className="text-muted-foreground text-xs">
      {joined([
        t('transcript.system.hook', { name: item.hookName }),
        item.outcome === null
          ? null
          : t('transcript.system.hookOutcome', { event: item.hookEvent, outcome: item.outcome }),
      ])}
    </span>
  );
  if (output === null) {
    return (
      <div data-slot="hook" data-hook={item.hookName}>
        <Line icon={WebhookIcon}>{label}</Line>
      </div>
    );
  }
  return (
    <div data-slot="hook" data-hook={item.hookName}>
      <Disclosure stateKey={expansionKey(sessionKey, item.id)} header={label}>
        <div className="mt-1 ml-5">{output}</div>
      </Disclosure>
    </div>
  );
});

type AttachmentsMissingItem = Extract<SystemItem, { event: 'attachments_missing' }>;

/**
 * WP-95: files a message sent by reference (Remote Control, the Claude app) did not arrive – a
 * warning: "2 of 3 attached files did not arrive", "Claude continues without them."
 */
function AttachmentsMissingRow({ item }: { item: AttachmentsMissingItem }) {
  const lt = useLazyTranscriptT();
  const missing = item.missingCount;
  let title: string;
  if (missing <= 0) title = lt('system.attachmentsMissing.unknown');
  else if (missing < item.sentCount)
    title = lt('system.attachmentsMissing.some', { count: missing, sent: item.sentCount });
  else title = lt('system.attachmentsMissing.all', { count: missing });
  return (
    <div data-slot="attachments-missing">
      <Notice tone="warning" title={title}>
        {lt('system.attachmentsMissing.detail', { count: missing })}
      </Notice>
    </div>
  );
}

type PeerHoldItem = Extract<SystemItem, { event: 'peer_message_hold' }>;

/** The known causes of a hold (`cause`); others are shown as the CLI sent them. */
const HOLD_CAUSES: ReadonlyMap<string, LazyTranscriptKey> = new Map<string, LazyTranscriptKey>([
  ['explicit-setting', 'system.peerHold.cause.explicitSetting'],
  ['managed-setting', 'system.peerHold.cause.managedSetting'],
  ['repo-setting', 'system.peerHold.cause.repoSetting'],
  ['invalid-setting', 'system.peerHold.cause.invalidSetting'],
  ['bypass-default', 'system.peerHold.cause.bypassDefault'],
  ['mode-unknown', 'system.peerHold.cause.modeUnknown'],
  ['mode-mismatch', 'system.peerHold.cause.modeMismatch'],
  ['no-mode-asserted', 'system.peerHold.cause.noModeAsserted'],
]);

/** The known outcomes of a message that was not delivered (`outcome`); others as sent. */
const HOLD_OUTCOMES: ReadonlyMap<string, LazyTranscriptKey> = new Map<string, LazyTranscriptKey>([
  ['expired', 'system.peerHold.outcome.expired'],
  ['refused', 'system.peerHold.outcome.refused'],
  ['dropped', 'system.peerHold.outcome.dropped'],
  ['discarded', 'system.peerHold.outcome.discarded'],
]);

/** A cause/outcome: translated when known, else as sent; null when not reported. */
function holdReason(
  value: string | null,
  known: ReadonlyMap<string, LazyTranscriptKey>,
  lt: LazyTranscriptT,
): string | null {
  const raw = value?.trim() ?? '';
  if (raw === '') return null;
  const key = known.get(raw);
  return key === undefined ? raw : lt(key);
}

/** The sender of a held message: its display name, else its address; null when neither is reported. */
function senderOf(item: PeerHoldItem): string | null {
  for (const value of [item.fromName, item.from]) {
    const name = value?.trim() ?? '';
    if (name !== '') return name;
  }
  return null;
}

/**
 * WP-95: a message of another session that the receive rule held back – one quiet line, updated in
 * place: held (with its cause), let through, not delivered (with its outcome); an unknown state as
 * the CLI sent it. The sender is `fromName`, else `from`.
 */
function PeerHoldRow({ item }: { item: PeerHoldItem }) {
  const lt = useLazyTranscriptT();
  const from = senderOf(item) ?? lt('system.peerHold.anotherSession');
  let icon: LucideIcon;
  let label: string;
  switch (item.state) {
    case 'held':
      icon = MessageSquareLockIcon;
      label = joined([lt('system.peerHold.held', { from }), holdReason(item.cause, HOLD_CAUSES, lt)]);
      break;
    case 'released':
      icon = MessageSquareCheckIcon;
      label = lt('system.peerHold.released', { from });
      break;
    case 'dropped':
      icon = MessageSquareXIcon;
      label = joined([lt('system.peerHold.dropped', { from }), holdReason(item.outcome, HOLD_OUTCOMES, lt)]);
      break;
    default:
      icon = MessageSquareIcon;
      label = lt('system.peerHold.unknownState', { from, state: item.state });
  }
  return (
    <div data-slot="peer-hold" data-state={item.state}>
      <Line icon={icon}>{label}</Line>
    </div>
  );
}

/** WP-70: error codes that "Sign in" (the profile's sign-in from Parallax) can fix. */
const SIGN_IN_CODES: ReadonlySet<string> = new Set(['CLAUDE_AUTH_FAILED', 'CLAUDE_NOT_LOGGED_IN']);

/** "Sign in" under a sign-in error of the session's profile; gone once the profile signed in after it. */
function SignInAction({ sessionKey, at }: { sessionKey: string; at: string }) {
  const profileId = useSummarySelector(sessionKey, (summary) => summary.profileId, null);
  if (profileId === null) return null;
  return (
    <div className="mt-1">
      <LoginButton profileId={profileId} hostId={parseSessionKey(sessionKey)?.hostId} since={at} />
    </div>
  );
}

/** WP-156: the Consumer Terms page of a CLAUDE_TERMS_PENDING error (`params.url`), null without one. */
function termsPageOf(error: ErrorPayload): string | null {
  if (error.code !== 'CLAUDE_TERMS_PENDING') return null;
  const url = error.params.url;
  return typeof url === 'string' && isHttpUrl(url) ? url : null;
}

/** "Open claude.ai" under CLAUDE_TERMS_PENDING: the page opens in the default browser (`openExternalLink`). */
function TermsAction({ url }: { url: string }) {
  const { t } = useI18n();
  return (
    <div className="mt-1">
      <Button size="sm" variant="outline" data-action="open-terms" onClick={() => openExternalLink(url)}>
        <ExternalLinkIcon aria-hidden />
        {t('transcript.system.openTermsPage')}
      </Button>
    </div>
  );
}

/** Parts joined with " · " (computed outside JSX). */
function joined(parts: readonly (string | null | undefined)[]): string {
  return parts
    .filter((part): part is string => part !== null && part !== undefined && part !== '')
    .join(' · ');
}

export const SystemRow = memo(function SystemRow({
  item,
  sessionKey,
}: {
  item: SystemItem;
  sessionKey: string;
}) {
  const { t, tError, format } = useI18n();
  switch (item.event) {
    case 'compact_boundary': {
      const label = joined([
        item.trigger === 'auto' ? t('transcript.system.compact.auto') : t('transcript.system.compact.manual'),
        item.preTokens === null || item.postTokens === null
          ? null
          : t('transcript.system.compact.tokens', {
              before: format.compact(item.preTokens),
              after: format.compact(item.postTokens),
            }),
      ]);
      return <Divider icon={ScissorsIcon}>{label}</Divider>;
    }
    case 'conversation_reset':
      return (
        <Divider icon={SquarePenIcon}>
          {item.trigger === null || item.trigger === ''
            ? t('transcript.system.conversationReset')
            : t('transcript.system.conversationResetTrigger', { trigger: item.trigger })}
        </Divider>
      );
    case 'api_retry': {
      const status =
        item.errorStatus === null
          ? null
          : t('transcript.system.apiRetry.status', { status: item.errorStatus });
      if (!item.active) {
        return (
          <Line icon={RotateCwIcon}>
            {joined([t('transcript.system.apiRetry.done', { count: item.attempt }), status])}
          </Line>
        );
      }
      return (
        <Notice
          tone="warning"
          title={t('transcript.system.apiRetry.active', {
            attempt: item.attempt,
            max: item.maxRetries,
            delay: format.duration(item.retryDelayMs),
          })}
        >
          {joined([tError({ code: item.errorCode, params: {} }), status])}
        </Notice>
      );
    }
    case 'rate_limit': {
      const { info } = item;
      // WP-63 §1.2: warnings only feed the limit bar (older logs still hold them; the list leaves
      // them out – this is the safety net for nested rows).
      if (info.status !== 'rejected') return null;
      const details = joined([
        info.utilization === null
          ? null
          : t('transcript.system.rateLimit.utilization', { percent: format.percent(info.utilization * 100) }),
        info.resetsAt === null
          ? null
          : t('transcript.system.rateLimit.resetsAt', { time: format.dateTime(info.resetsAt) }),
        // V3-13: the known windows translated, an unknown one as the SDK sent it.
        info.rateLimitType !== null && isKnownRateLimitWindow(info.rateLimitType)
          ? t(`transcript.system.rateLimit.windows.${info.rateLimitType}`)
          : info.rateLimitType,
      ]);
      return (
        <Notice tone="error" title={t('transcript.system.rateLimit.rejected')}>
          {details === '' ? undefined : details}
        </Notice>
      );
    }
    case 'notification':
      return (
        <Line icon={BellIcon}>
          <span className="sr-only">{t('transcript.system.notification')}</span>
          {item.text}
        </Line>
      );
    case 'informational': {
      const warning = item.level === 'warning' || item.level === 'error';
      return (
        <Notice
          tone={warning ? 'warning' : 'info'}
          title={warning ? t('transcript.system.informationalWarning') : t('transcript.system.informational')}
        >
          <CappedContent text={item.text.text} truncated={item.text.truncated} sessionKey={sessionKey}>
            {(text) => <span className="whitespace-pre-wrap">{text}</span>}
          </CappedContent>
          {item.preventContinuation ? (
            <span className="block">{t('transcript.system.preventContinuation')}</span>
          ) : null}
        </Notice>
      );
    }
    case 'hook':
      return <HookRow item={item} sessionKey={sessionKey} />;
    case 'permission_denied':
      return <PermissionDeniedRow item={item} sessionKey={sessionKey} />;
    case 'memory_recall':
      return (
        <Disclosure
          stateKey={expansionKey(sessionKey, item.id)}
          header={
            <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
              <BookOpenIcon aria-hidden className="size-3.5" />
              {t('transcript.system.memoryRecall', { count: item.memories.length })}
            </span>
          }
        >
          <ul className="mt-1 ml-5 grid gap-1.5">
            {item.memories.map((memory, index) => (
              <li key={index} className="grid gap-0.5 text-xs">
                <span className="font-mono">{joined([memory.path, memory.scope])}</span>
                {memory.content === null ? null : (
                  <CappedContent
                    text={memory.content.text}
                    truncated={memory.content.truncated}
                    sessionKey={sessionKey}
                  >
                    {(text) => (
                      <span className="text-muted-foreground line-clamp-6 whitespace-pre-wrap">{text}</span>
                    )}
                  </CappedContent>
                )}
              </li>
            ))}
          </ul>
        </Disclosure>
      );
    case 'local_command_output':
      return (
        <div className="grid gap-1">
          <span className="text-muted-foreground text-2xs">{t('transcript.system.localCommandOutput')}</span>
          <CappedContent text={item.text.text} truncated={item.text.truncated} sessionKey={sessionKey}>
            {(text) => <TerminalOutput text={text} />}
          </CappedContent>
        </div>
      );
    case 'model_fallback':
      return (
        <Notice
          tone="warning"
          title={t('transcript.system.modelFallback', { from: item.originalModel, to: item.fallbackModel })}
        >
          {item.text === '' ? undefined : item.text}
        </Notice>
      );
    case 'interrupted':
      return (
        <Line icon={CircleStopIcon}>
          {item.forToolUse ? t('transcript.system.interruptedTool') : t('transcript.system.interrupted')}
        </Line>
      );
    case 'task_notification':
      return (
        <Line icon={LayersIcon}>
          {joined([
            t('transcript.system.taskNotification', {
              description: item.task.description === '' ? item.task.taskId : item.task.description,
            }),
            item.task.status,
          ])}
          {item.task.summary === null || item.task.summary === '' ? null : (
            <span className="block whitespace-pre-wrap">{item.task.summary}</span>
          )}
          {item.task.outputFile === null || item.task.outputFile === '' ? null : (
            <span data-slot="task-output" className="flex min-w-0 items-center gap-1">
              <span className="shrink-0">{t('transcript.system.taskOutput')}</span>
              {/* The output file is absolute (task_notification.output_file). */}
              <ToolFileLink sessionKey={sessionKey} path={item.task.outputFile} cwd={null}>
                {shortPath(item.task.outputFile, 3)}
              </ToolFileLink>
            </span>
          )}
        </Line>
      );
    case 'error': {
      const termsPage = termsPageOf(item.error);
      return (
        <Notice tone="error" title={t('transcript.system.error')}>
          {tError(item.error)}
          {item.error.code === 'CLAUDE_PROCESS_CRASHED' ? <CrashHint /> : null}
          {SIGN_IN_CODES.has(item.error.code) ? <SignInAction sessionKey={sessionKey} at={item.at} /> : null}
          {termsPage === null ? null : <TermsAction url={termsPage} />}
        </Notice>
      );
    }
    case 'attachments_missing':
      return <AttachmentsMissingRow item={item} />;
    case 'peer_message_hold':
      return <PeerHoldRow item={item} />;
    case 'handoff': {
      // ADR-104: handed off to an external console / taken back (with the turns made there).
      let label: string;
      if (item.phase === 'external') label = t('transcript.system.handoff.external');
      else if (item.importedItems === 0) label = t('transcript.system.handoff.returnedNone');
      else label = t('transcript.system.handoff.returned', { count: item.importedItems });
      return (
        <Divider
          icon={item.phase === 'external' ? SquareTerminalIcon : CornerDownLeftIcon}
          slot={`handoff-${item.phase}`}
        >
          {joined([label, format.time(item.at)])}
        </Divider>
      );
    }
    case 'unknown':
      return (
        <Disclosure
          stateKey={expansionKey(sessionKey, item.id)}
          header={
            <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
              <MessageSquareDashedIcon aria-hidden className="size-3.5" />
              {t('transcript.system.unknown', {
                type: item.sdkSubtype === null ? item.sdkType : `${item.sdkType}/${item.sdkSubtype}`,
              })}
            </span>
          }
        >
          <pre className="bg-muted/40 mt-1 ml-5 max-h-60 overflow-auto rounded-md border p-2 font-mono text-2xs whitespace-pre-wrap">
            {item.preview}
          </pre>
        </Disclosure>
      );
  }
});
