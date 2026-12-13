import {
  ChevronDownIcon,
  ClockAlertIcon,
  ClockIcon,
  PaperclipIcon,
  PencilIcon,
  SendHorizontalIcon,
  TrashIcon,
} from 'lucide-react';
import { memo, useState, type ReactNode } from 'react';
import { parseSessionKey } from '@shared/common';
import type { LaterPromptView } from '@shared/model';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { dueParts } from '@web/lib/schedules';
import { reportOwnAction } from '@web/shell/own-actions';
import { followTranscript } from '@web/shell/transcript-follow';
import { useNow } from '@web/state/clock';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand, useSessionConnectionStatus, useSessionSelector } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { Spinner } from '@web/ui/spinner';

const NO_PROMPTS: readonly LaterPromptView[] = Object.freeze([]);
/** Once a minute: enough for "today" and the hour of a due time. */
const CLOCK_MS = 60_000;

type Action = 'sendNow' | 'discard' | 'edit';

export interface LaterPromptsBarProps {
  sessionKey: string;
  /**
   * "Edit": the composer takes the message back into its field (`session.laterPrompt take`; it decides
   * what happens with a draft) – resolves when done.
   */
  onEdit: (prompt: LaterPromptView) => Promise<void>;
}

/**
 * WP-161 (§2 C, ADR-319): the messages of this session scheduled for later (`detail.laterPrompts`, due
 * time ascending), above the message field. One: "Scheduled message · Mon 09:00 – “Please check …”" with
 * "Send now", "Edit", "Discard"; several: one compact line ("3 scheduled messages · next 09:00 · 1 held")
 * that opens the list. A held message (`held`) names its reason – emergency stop, missed by more than an
 * hour, a failed send (the error's text) – and offers only "Send now" and "Discard". Actions:
 * `session.laterPrompt` (level `control`); failures as a notice. Its own chunk (`React.lazy`).
 */
export const LaterPromptsBar = memo(function LaterPromptsBar({ sessionKey, onEdit }: LaterPromptsBarProps) {
  const { t, language } = useI18n();
  const prompts = useSessionSelector(sessionKey, (view) => view.detail.laterPrompts, NO_PROMPTS);
  const now = useNow(CLOCK_MS);
  const online = useSessionConnectionStatus(sessionKey) === 'open';
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  if (prompts.length === 0) return null;

  const busy = (laterId: string, on: boolean) => {
    setPending((current) => {
      const next = new Set(current);
      if (on) next.add(laterId);
      else next.delete(laterId);
      return next;
    });
  };

  const run = (prompt: LaterPromptView, action: Action) => {
    const entryId = parseSessionKey(sessionKey)?.entryId;
    if (entryId === undefined || pending.has(prompt.id)) return;
    busy(prompt.id, true);
    if (action === 'edit') {
      void onEdit(prompt).finally(() => {
        busy(prompt.id, false);
      });
      return;
    }
    sendCommand(sessionKey, { name: 'session.laterPrompt', entryId, laterId: prompt.id, action })
      .then(() => {
        if (action !== 'sendNow') return;
        // Like sending: the message (and Claude's answer) comes into view; an own action.
        followTranscript(sessionKey);
        reportOwnAction(sessionKey, 'message');
      })
      .catch((caught: unknown) => {
        showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `composer.later.${sessionKey}` });
      })
      .finally(() => {
        busy(prompt.id, false);
      });
  };

  const whenOf = (prompt: LaterPromptView): string => {
    const parts = dueParts(prompt.sendAt, now, language);
    const at = t(`composer.later.bar.at.${parts.when}`, {
      weekday: parts.weekday,
      date: parts.date,
      time: parts.time,
    });
    return prompt.afterReset && prompt.held === null ? t('composer.later.bar.afterReset', { when: at }) : at;
  };

  const rows = (list: readonly LaterPromptView[], single: boolean) =>
    list.map((prompt) => (
      <LaterPromptRow
        key={prompt.id}
        prompt={prompt}
        when={whenOf(prompt)}
        single={single}
        online={online}
        pending={pending.has(prompt.id)}
        onAction={(action) => {
          run(prompt, action);
        }}
      />
    ));

  const label = t('composer.later.bar.label');
  if (prompts.length === 1) {
    return (
      <section data-slot="later-prompts" aria-label={label} className={BAR_CLASS}>
        <ul className="grid">{rows(prompts, true)}</ul>
      </section>
    );
  }

  const held = prompts.filter((prompt) => prompt.held !== null).length;
  const next = prompts.find((prompt) => prompt.held === null) ?? null;
  const listId = `later-prompts-${sessionKey}`;
  return (
    <section
      data-slot="later-prompts"
      data-expanded={expanded || undefined}
      aria-label={label}
      className={BAR_CLASS}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {held > 0 ? (
          <ClockAlertIcon aria-hidden className="text-warning size-3.5 shrink-0" />
        ) : (
          <ClockIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
        )}
        <span data-slot="later-prompts-summary" className="min-w-0 flex-1 truncate">
          <span className="font-medium">{t('composer.later.bar.count', { count: prompts.length })}</span>
          {next === null ? null : (
            <>
              <Separator />
              {t('composer.later.bar.next', { when: whenOf(next) })}
            </>
          )}
          {held === 0 ? null : (
            <>
              <Separator />
              <span className="text-warning font-medium">
                {t('composer.later.bar.heldCount', { count: held })}
              </span>
            </>
          )}
        </span>
        <IconButton
          label={expanded ? t('composer.later.bar.collapse') : t('composer.later.bar.expand')}
          size="icon-xs"
          data-action="later-toggle"
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          onClick={() => {
            setExpanded((open) => !open);
          }}
        >
          <ChevronDownIcon aria-hidden className={cn('transition-transform', expanded && 'rotate-180')} />
        </IconButton>
      </div>
      {expanded ? (
        <ul id={listId} className="mt-1 grid gap-1 border-t pt-1">
          {rows(prompts, false)}
        </ul>
      ) : null}
    </section>
  );
});

const BAR_CLASS = 'bg-muted/40 mb-1.5 rounded-md border px-2 py-1 text-xs';

/** Quiet "·" between the parts of a line (decorative). */
function Separator() {
  return (
    <span aria-hidden className="mx-1 opacity-60">
      ·
    </span>
  );
}

interface LaterPromptRowProps {
  prompt: LaterPromptView;
  /** "Mon 09:00" (or "after the limit reset (≈ 17:42)"). */
  when: string;
  /** The only message: its line starts with "Scheduled message ·". */
  single: boolean;
  online: boolean;
  pending: boolean;
  onAction: (action: Action) => void;
}

function LaterPromptRow({ prompt, when, single, online, pending, onAction }: LaterPromptRowProps) {
  const { t, tError } = useI18n();
  const textId = `later-prompt-${prompt.id}`;
  let reason: string | null = null;
  if (prompt.held === 'stop') reason = t('composer.later.bar.held.stop');
  else if (prompt.held === 'late') reason = t('composer.later.bar.held.late');
  else if (prompt.held === 'failed') {
    reason =
      prompt.error === null
        ? t('composer.later.bar.held.failedPlain')
        : t('composer.later.bar.held.failed', { error: tError(prompt.error) });
  }
  const extras: ReactNode[] = [];
  if (prompt.attachmentCount > 0) {
    extras.push(
      <span key="attachments" className="inline-flex items-center gap-0.5">
        <PaperclipIcon aria-hidden className="size-3" />
        {t('composer.later.bar.attachments', { count: prompt.attachmentCount })}
      </span>,
    );
  }
  if (prompt.pasteCount > 0) {
    extras.push(<span key="pastes">{t('composer.later.bar.pastes', { count: prompt.pasteCount })}</span>);
  }
  const Icon = prompt.held === null ? ClockIcon : ClockAlertIcon;
  const disabled = !online || pending;
  return (
    <li
      data-slot="later-prompt"
      data-held={prompt.held ?? undefined}
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
    >
      <span id={textId} className="flex min-w-0 flex-1 items-center gap-1.5">
        <Icon
          aria-hidden
          className={cn('size-3.5 shrink-0', prompt.held === null ? 'text-muted-foreground' : 'text-warning')}
        />
        <span className="min-w-0 truncate">
          <span className="font-medium">{single ? t('composer.later.bar.one', { when }) : when}</span>
          {reason === null ? null : (
            <>
              <Separator />
              <span data-slot="later-prompt-reason" className="text-warning font-medium">
                {reason}
              </span>
            </>
          )}
          {prompt.preview === '' ? null : (
            <span data-slot="later-prompt-preview" className="text-muted-foreground ml-1">
              {t('composer.later.bar.preview', { text: prompt.preview })}
            </span>
          )}
          {extras.length === 0 ? null : (
            <span className="text-muted-foreground">
              <Separator />
              {extras}
            </span>
          )}
        </span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {pending ? <Spinner className="size-3" /> : null}
        <Button
          size="sm"
          variant="outline"
          data-action="later-send-now"
          aria-describedby={textId}
          disabled={disabled}
          onClick={() => {
            onAction('sendNow');
          }}
        >
          <SendHorizontalIcon aria-hidden />
          {t('composer.later.bar.sendNow')}
        </Button>
        {prompt.held === null ? (
          <Button
            size="sm"
            variant="ghost"
            data-action="later-edit"
            aria-describedby={textId}
            disabled={disabled}
            onClick={() => {
              onAction('edit');
            }}
          >
            <PencilIcon aria-hidden />
            {t('composer.later.bar.edit')}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          data-action="later-discard"
          aria-describedby={textId}
          disabled={disabled}
          onClick={() => {
            onAction('discard');
          }}
        >
          <TrashIcon aria-hidden />
          {t('composer.later.bar.discard')}
        </Button>
      </span>
    </li>
  );
}
