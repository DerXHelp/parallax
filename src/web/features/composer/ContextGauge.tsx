import { MinimizeIcon } from 'lucide-react';
import { memo, useRef, useState } from 'react';
import { parseSessionKey } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { ContextBreakdown, ContextGauge as ContextGaugeData } from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { contextDisplay } from '@web/lib/context-display';
import { ContextCompactIcon, useContextTexts } from '@web/shell/context-display';
import { errorPayloadOf } from '@web/state/connection';
import {
  sendCommand,
  useSessionConnectionStatus,
  useSessionSelector,
  useSummarySelector,
} from '@web/state/hooks';
import { Button } from '@web/ui/button';
import { Gauge } from '@web/ui/gauge';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { Spinner } from '@web/ui/spinner';
import { categoryKey, knownCategoryId } from './lib/context';

type Breakdown =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; data: ContextBreakdown }
  | { state: 'failed'; error: ErrorPayload };

/** The CLI's compact command (Plan "Context-Gauge … Compact-Button"; slash commands go as prompts). */
export const COMPACT_COMMAND = '/compact';

/**
 * The gauge in the button – WP-65 §1.6: the context rule of WP-63/WP-126 (`@web/lib/context-display`,
 * as in the sidebar and the header): bar and percent run up to the autocompact, the color weighs the
 * model window (ADR-266), a symbol says "autocompact soon".
 */
function GaugeFace({ context }: { context: ContextGaugeData }) {
  const t = useT();
  const texts = useContextTexts(context);
  return (
    <span className="inline-flex items-center gap-1">
      <Gauge
        value={texts.display.fill}
        level={texts.display.level}
        valueText={texts.short}
        valueLabel={texts.compactSoon === null ? texts.detail : `${texts.detail} · ${texts.compactSoon}`}
        label={t('composer.context.label')}
      />
      {texts.compactSoon === null ? null : <ContextCompactIcon />}
    </span>
  );
}

/**
 * Context gauge (C.1, Plan "Kopfleiste"; WP-65: the WP-63 rule, `GaugeFace`). A click shows the
 * facts of the summary and loads the breakdown (`session.getContext`, only while the session runs);
 * "Compact now" closes the popover and hands over to `onCompact` – the composer sends `/compact` the way
 * it sends a typed one (with the question about written answers) and takes the focus. Categories are identified by their stable SDK `id`
 * (WP-57; named in the UI language when known), else by kind and name as before.
 */
export const ContextGauge = memo(function ContextGauge({
  sessionKey,
  compactDisabled = false,
  onCompact,
}: {
  sessionKey: string;
  /** Nothing can be sent right now (besides a lost connection, which the gauge knows itself). */
  compactDisabled?: boolean;
  onCompact: () => void;
}) {
  const { t, format, tError } = useI18n();
  const context = useSummarySelector<ContextGaugeData | null>(sessionKey, (s) => s.context, null);
  const slashCommands = useSessionSelector<readonly string[] | null>(
    sessionKey,
    (view) => view.detail.init?.slashCommands ?? null,
    null,
  );
  const online = useSessionConnectionStatus(sessionKey) === 'open';
  const [breakdown, setBreakdown] = useState<Breakdown>({ state: 'idle' });
  const [open, setOpen] = useState(false);
  /** "Compact now" was chosen: runs once the popover is gone (its closing would dismiss the question). */
  const compactRef = useRef(false);
  const canCompact = slashCommands === null || slashCommands.includes(COMPACT_COMMAND.slice(1));

  const load = async () => {
    const parsed = parseSessionKey(sessionKey);
    if (parsed === null) return;
    setBreakdown({ state: 'loading' });
    try {
      const result = await sendCommand(sessionKey, {
        name: 'session.getContext',
        entryId: parsed.entryId,
        detail: 'summary',
      });
      setBreakdown({ state: 'ready', data: result.context });
    } catch (caught) {
      setBreakdown({ state: 'failed', error: errorPayloadOf(caught) });
    }
  };

  // WP-57: a known stable id names the category in the UI language; else the SDK's name as before.
  const categoryLabel = (category: ContextBreakdown['categories'][number]): string => {
    const id = knownCategoryId(category.id);
    return id === null ? category.name : t(`composer.context.categories.${id}`);
  };

  const percent = context?.percentage ?? null;
  const shown = breakdown.state === 'ready' ? breakdown.data : context;
  const shownDisplay = shown === null ? null : contextDisplay(shown);
  const total = shown === null ? 0 : shown.maxTokens;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && online) void load();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-slot="context-gauge"
          data-level={context === null ? 'unknown' : contextDisplay(context).level}
          aria-label={
            percent === null
              ? t('composer.context.unknown')
              : t('composer.context.button', { percent: format.percent(percent) })
          }
        >
          {context === null ? (
            <span className="text-muted-foreground text-2xs">{t('composer.context.label')}</span>
          ) : (
            <GaugeFace context={context} />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        data-slot="context-popover"
        className="w-80"
        onCloseAutoFocus={(event) => {
          if (!compactRef.current) return;
          compactRef.current = false;
          event.preventDefault();
          onCompact();
        }}
      >
        {/* `grid-cols-1` = minmax(0, 1fr): long names are cut instead of widening the popover. */}
        <div className="grid grid-cols-1 gap-2 text-xs">
          <div className="font-semibold">{t('composer.context.title')}</div>
          {shown === null || shownDisplay === null ? (
            <p className="text-muted-foreground">{t('composer.context.unknown')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-1">
              <Gauge
                value={shownDisplay.fill}
                level={shownDisplay.level}
                valueText={format.percent(Math.floor(shownDisplay.windowPercent))}
                label={t('composer.context.label')}
                barClassName="w-full"
                className="w-full"
              />
              <span>
                {t('composer.context.tokens', {
                  used: format.number(shown.totalTokens),
                  max: format.number(shown.maxTokens),
                })}
              </span>
              <span className="text-muted-foreground">{t(`composer.context.source.${shown.source}`)}</span>
              {shown.model === null ? null : (
                <span className="text-muted-foreground">
                  {t('composer.context.model', { model: shown.model })}
                </span>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 gap-1 border-t pt-2">
            <div className="font-medium">{t('composer.context.breakdown')}</div>
            {breakdown.state === 'loading' ? (
              <span className="text-muted-foreground inline-flex items-center gap-1.5">
                <Spinner className="size-3" />
                {t('composer.context.loading')}
              </span>
            ) : null}
            {breakdown.state === 'failed' ? (
              <span className="text-muted-foreground">
                {breakdown.error.code === 'SESSION_NOT_RUNNING'
                  ? t('composer.context.unavailable')
                  : tError(breakdown.error)}
              </span>
            ) : null}
            {breakdown.state === 'idle' && !online ? (
              <span className="text-muted-foreground">{t('composer.context.unavailable')}</span>
            ) : null}
            {breakdown.state === 'ready' ? (
              <>
                <ul
                  data-slot="context-categories"
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2 gap-y-1"
                >
                  {breakdown.data.categories.map((category) => (
                    <li
                      key={categoryKey(category)}
                      data-category={categoryKey(category)}
                      className="col-span-3 grid grid-cols-subgrid gap-y-0.5"
                    >
                      <span className="col-span-3 grid grid-cols-subgrid items-center">
                        <span className="truncate" title={categoryLabel(category)}>
                          {categoryLabel(category)}
                        </span>
                        <span className="text-muted-foreground text-right tabular-nums">
                          {format.compact(category.tokens)}
                        </span>
                        <span className="text-muted-foreground text-right text-2xs whitespace-nowrap">
                          {t(`composer.context.kinds.${category.kind}`)}
                        </span>
                      </span>
                      <span
                        aria-hidden
                        className="bg-muted col-span-3 block h-1 overflow-hidden rounded-full"
                      >
                        <span
                          className={cn(
                            'block h-full rounded-full',
                            category.kind === 'free' ? 'bg-muted-foreground/30' : 'bg-foreground/45',
                          )}
                          style={{
                            width: `${String(total > 0 ? Math.min(100, (category.tokens / total) * 100) : 0)}%`,
                          }}
                        />
                      </span>
                    </li>
                  ))}
                </ul>
                {/* WP22-14: same total as /context, but the SDK splits the categories differently. */}
                <span data-slot="context-source" className="text-muted-foreground text-2xs">
                  {t('composer.context.categoriesSource')}
                </span>
                <span className="text-muted-foreground">
                  {breakdown.data.isAutoCompactEnabled === false
                    ? t('composer.context.autoCompactOff')
                    : breakdown.data.autoCompactThreshold === null
                      ? null
                      : t('composer.context.autoCompact', {
                          tokens: format.number(breakdown.data.autoCompactThreshold),
                        })}
                </span>
              </>
            ) : null}
          </div>
          {canCompact ? (
            <div className="grid grid-cols-1 gap-1 border-t pt-2">
              <Button
                variant="outline"
                size="sm"
                data-action="compact"
                disabled={!online || compactDisabled}
                className="justify-self-start"
                onClick={() => {
                  compactRef.current = true;
                  setOpen(false);
                }}
              >
                <MinimizeIcon aria-hidden />
                {t('composer.context.compact')}
              </Button>
              <span className="text-muted-foreground text-2xs">{t('composer.context.compactHint')}</span>
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
});
