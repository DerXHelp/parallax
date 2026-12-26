import { ArrowUpIcon, XIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from 'react';
import type { TranscriptItem, TurnSummary } from '@shared/model';
import type { SessionViewState } from '@shared/sync';
import { useI18n } from '@web/i18n';
import { shortPath } from '@web/lib/path-display';
import { useShellRequestHandler } from '@web/shell/requests';
import { useSessionPaths } from '@web/state/host-platform';
import { useSessionSelector } from '@web/state/hooks';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { useTranscriptSettings } from '../context';
import { sinceFacts, type SinceOpened } from '../lib/since';
import { useSessionCwd } from '../state/tasks';
import { ToolFileLink } from './ToolFileLink';

/** Changed files listed by name; the rest as "and n more". */
const FILES_SHOWN = 5;

const EMPTY_ITEMS: readonly TranscriptItem[] = Object.freeze([]);
const selectItems = (view: SessionViewState): readonly TranscriptItem[] => view.items;

/**
 * WP-159 (walk-through, §3.7 "Ankommen"): the shell request `transcript.revealSinceLastVisit` of this
 * session shows the card again (also after it was closed) and focuses its jump "To the first new
 * message" – the card itself when it has none, the list when there is no card. A request while the
 * view still loads is taken and carried out once it is there (`ready`).
 */
export function useRevealSinceLastVisit({
  sessionKey,
  ready,
  rootRef,
  reopen,
  fallback,
}: {
  sessionKey: string;
  /** The view is there (the card can render). */
  ready: boolean;
  /** The transcript the card stands in. */
  rootRef: RefObject<HTMLElement | null>;
  /** Shows the card again. */
  reopen: () => void;
  /** Focus target without a card (the list). */
  fallback: () => HTMLElement | null;
}): void {
  const [requested, setRequested] = useState(0);
  const handled = useRef(0);
  useShellRequestHandler('transcript.revealSinceLastVisit', (request) => {
    if (request.sessionKey !== sessionKey) return false;
    reopen();
    setRequested((count) => count + 1);
    return true;
  });
  const focus = useEffectEvent(() => {
    const card = rootRef.current?.querySelector<HTMLElement>('[data-slot="since-last-visit"]') ?? null;
    const target = card?.querySelector<HTMLElement>('[data-action="since-jump"]') ?? card ?? fallback();
    target?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (requested === handled.current || !ready) return;
    handled.current = requested;
    focus();
  }, [requested, ready]);
}

/**
 * WP-65 §1.2 "Since you were last here": a closable card at the top of the transcript when at least
 * one turn happened after `since` (the session's `lastSeenAt` when the transcript opened) – turns,
 * changed files (file links, at most 5 + "and n more"), answered and open decisions, the cost of
 * those turns (API-key profiles only, like the turn footer), the last turn summary and "To the first
 * new message". Computed from the loaded items (`lib/since.ts`). WP-167: only what was there when the
 * transcript opened (`opened`, `turnSummary` held by the view); the card stands above the list and takes
 * its own place, so it never covers text.
 */
export function SinceLastVisit({
  sessionKey,
  since,
  opened,
  turnSummary,
  onJump,
  onClose,
}: {
  sessionKey: string;
  since: string;
  opened: SinceOpened;
  /** The last turn's summary when the transcript opened. */
  turnSummary: TurnSummary | null;
  onJump: (itemId: string) => void;
  onClose: () => void;
}) {
  const { t, format } = useI18n();
  const items = useSessionSelector(sessionKey, selectItems, EMPTY_ITEMS);
  const cwd = useSessionCwd(sessionKey);
  const settings = useTranscriptSettings();
  const rules = useSessionPaths(sessionKey);
  const facts = useMemo(() => sinceFacts(items, since, rules, opened), [items, since, rules, opened]);
  if (facts === null) return null;
  const summary =
    turnSummary !== null && Date.parse(turnSummary.at) > Date.parse(since) ? turnSummary.text : null;
  const more = facts.files.length - FILES_SHOWN;
  const firstItemId = facts.firstItemId;
  return (
    <section
      data-slot="since-last-visit"
      aria-labelledby={`since-${sessionKey}`}
      // WP-159: the walk-through focuses the card when it has no jump.
      tabIndex={-1}
      className="bg-card focus-visible:ring-ring/60 mx-auto mt-2 mb-1 grid max-h-[50%] w-[calc(100%-2rem)] max-w-[54rem] shrink-0 gap-1.5 overflow-y-auto rounded-md border px-3 py-2 text-xs outline-none focus-visible:ring-2"
    >
      <div className="flex items-center gap-2">
        <h2 id={`since-${sessionKey}`} className="font-semibold">
          {t('transcript.since.title')}
        </h2>
        <span className="text-muted-foreground" data-slot="since-turns">
          {t('transcript.since.turns', { count: facts.turns })}
          {facts.answered > 0 ? (
            <>
              <span aria-hidden className="mx-1">
                ·
              </span>
              {t('transcript.since.answered', { count: facts.answered })}
            </>
          ) : null}
          {facts.open > 0 ? (
            <>
              <span aria-hidden className="mx-1">
                ·
              </span>
              <span className="text-status-waiting">{t('transcript.since.open', { count: facts.open })}</span>
            </>
          ) : null}
          {settings?.showCost === true && facts.costUsd !== null ? (
            <>
              <span aria-hidden className="mx-1">
                ·
              </span>
              {t('transcript.since.cost', {
                cost: format.number(facts.costUsd, {
                  style: 'currency',
                  currency: 'USD',
                  maximumFractionDigits: 4,
                }),
              })}
            </>
          ) : null}
        </span>
        <span className="flex-1" />
        <IconButton
          label={t('transcript.since.close')}
          size="icon-xs"
          data-action="since-close"
          onClick={onClose}
        >
          <XIcon aria-hidden />
        </IconButton>
      </div>
      {facts.files.length === 0 ? null : (
        <p data-slot="since-files" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-muted-foreground">
            {t('transcript.since.files', { count: facts.files.length })}
          </span>
          {facts.files.slice(0, FILES_SHOWN).map((path) => (
            <span key={path} className="min-w-0 truncate">
              <ToolFileLink sessionKey={sessionKey} path={path} cwd={cwd}>
                {shortPath(path, 2)}
              </ToolFileLink>
            </span>
          ))}
          {more > 0 ? (
            <span className="text-muted-foreground">{t('transcript.since.more', { count: more })}</span>
          ) : null}
        </p>
      )}
      {summary === null ? null : (
        <p data-slot="since-summary" className="min-w-0 break-words">
          <span className="text-muted-foreground mr-1">{t('transcript.since.summary')}</span>
          {summary}
        </p>
      )}
      {firstItemId === null ? null : (
        <Button
          size="sm"
          variant="outline"
          data-action="since-jump"
          className="justify-self-start"
          onClick={() => {
            onJump(firstItemId);
          }}
        >
          {/* The first new message lies above the end the transcript shows: the arrow points up. */}
          <ArrowUpIcon aria-hidden />
          {t('transcript.since.jump')}
        </Button>
      )}
    </section>
  );
}
