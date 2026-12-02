import { LoaderCircleIcon, RefreshCwIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useState } from 'react';
import { LIMITS } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { RemoteAccessState, RemoteEvent } from '@shared/model';
import { useI18n } from '@web/i18n';
import { errorPayloadOf } from '@web/state/connection';
import { Alert } from '@web/ui/alert';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { Label } from '@web/ui/label';
import { RadioGroup, RadioGroupItem } from '@web/ui/radio-group';
import {
  LOG_FILTERS,
  eventDetail,
  formatEndpoint,
  isUnverifiedName,
  type LogFilter,
} from '../../lib/multi-host';
import { useMultiHostCommands } from './commands';
import { Part } from './Part';

interface LoadResult {
  key: string;
  events: RemoteEvent[] | null;
  error: ErrorPayload | null;
}

function EventRow({ event }: { event: RemoteEvent }) {
  const { t, format } = useI18n();
  const unverified = isUnverifiedName(event);
  const known = eventDetail(event);
  const detail =
    known !== null
      ? t(`preferences.multiHost.share.log.details.${known}`)
      : event.kind === 'address_changed' && event.detail !== null
        ? t('preferences.multiHost.share.log.details.addressBefore', { address: event.detail })
        : null;
  return (
    <tr
      data-event={event.kind}
      data-rejected={event.rejected ? 'true' : undefined}
      className="border-t align-top"
    >
      <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">
        <time dateTime={event.at}>{format.dateTime(event.at)}</time>
      </td>
      <td className="py-1.5 pr-3 font-mono whitespace-nowrap">{formatEndpoint(event.address, event.port)}</td>
      <td className="py-1.5 pr-3">
        <span className="flex flex-wrap items-center gap-1.5">
          {t(`preferences.multiHost.share.log.kinds.${event.kind}`)}
          {event.rejected ? (
            <Badge variant="destructive">{t('preferences.multiHost.share.log.rejected')}</Badge>
          ) : null}
        </span>
        {detail === null ? null : (
          <span data-slot="event-detail" className="text-muted-foreground block">
            {detail}
          </span>
        )}
      </td>
      <td className="py-1.5 pr-3 text-right tabular-nums">
        {t('preferences.multiHost.share.log.count', { count: format.number(event.count) })}
      </td>
      <td className="py-1.5">
        {event.claimedName === null ? (
          <span className="text-muted-foreground">{t('preferences.multiHost.share.log.noName')}</span>
        ) : (
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="break-all">{event.claimedName}</span>
            {unverified ? (
              <Badge
                variant="warning"
                data-slot="unverified-name"
                title={t('preferences.multiHost.share.log.unverifiedHint')}
              >
                {t('preferences.multiHost.share.log.unverified')}
                <span className="sr-only">{t('preferences.multiHost.share.log.unverifiedHint')}</span>
              </Badge>
            ) : null}
          </span>
        )}
      </td>
    </tr>
  );
}

/**
 * Connection log of this computer (`remoteAccess.events`, newest first) with a filter: everything,
 * rejected attempts, security events (WP-124; these are kept longer and apart, WP-76 §B.15.7). It loads
 * when shown, on the filter, on new rejected attempts and notices, on connect/disconnect and on
 * "Refresh"; showing it marks rejected attempts as seen (`remoteAccess.eventsSeen`).
 */
export function ConnectionLog({ state }: { state: RemoteAccessState }) {
  const { t, tError } = useI18n();
  const commands = useMultiHostCommands();
  const filterId = useId();
  const [filter, setFilter] = useState<LogFilter>('all');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  // New rejected attempts load the log again; marking them seen (back to 0) does not.
  const [unseen, setUnseen] = useState(state.unseenRejected);
  const [arrivals, setArrivals] = useState(0);
  if (state.unseenRejected !== unseen) {
    setUnseen(state.unseenRejected);
    if (state.unseenRejected > unseen) setArrivals((value) => value + 1);
  }
  const peer = state.peer;
  const key = [
    filter,
    String(attempt),
    String(arrivals),
    state.notices[0]?.id ?? 'none',
    peer === null ? 'none' : `${peer.pairedAt}|${String(peer.connected)}`,
  ].join('#');

  const load = useEffectEvent((shown: LogFilter) => commands.events(shown));
  const markSeen = useEffectEvent(() => {
    if (state.unseenRejected === 0) return;
    // A failed mark only keeps the header hint; the next view tries again.
    commands.eventsSeen().catch(() => undefined);
  });

  useEffect(() => {
    let alive = true;
    load(filter).then(
      (events) => {
        if (!alive) return;
        setResult({ key, events, error: null });
        markSeen();
      },
      (caught: unknown) => {
        if (alive) setResult({ key, events: null, error: errorPayloadOf(caught) });
      },
    );
    return () => {
      alive = false;
    };
  }, [key, filter]);

  const loading = result?.key !== key;
  // While loading again the previous rows stay (no flicker); the first load shows a line.
  const events = result?.events ?? null;
  const error = result !== null && result.key === key ? result.error : null;
  const refresh = () => {
    setAttempt((value) => value + 1);
  };

  return (
    <Part
      name="log"
      heading={t('preferences.multiHost.share.log.heading')}
      hint={t('preferences.multiHost.share.log.hint', {
        days: LIMITS.remoteEventsDays,
        securityDays: LIMITS.remoteSecurityEventsDays,
      })}
      actions={
        <Button variant="ghost" size="sm" data-action="log-refresh" disabled={loading} onClick={refresh}>
          {loading ? (
            <LoaderCircleIcon aria-hidden className="motion-safe:animate-spin" />
          ) : (
            <RefreshCwIcon aria-hidden />
          )}
          {t('preferences.multiHost.share.log.refresh')}
        </Button>
      }
    >
      <RadioGroup
        data-slot="log-filter"
        aria-label={t('preferences.multiHost.share.log.filter.label')}
        value={filter}
        onValueChange={(value) => {
          const next = LOG_FILTERS.find((candidate) => candidate === value);
          if (next !== undefined) setFilter(next);
        }}
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5"
      >
        {LOG_FILTERS.map((option) => (
          <div key={option} className="flex items-center gap-2">
            <RadioGroupItem id={`${filterId}-${option}`} value={option} />
            <Label htmlFor={`${filterId}-${option}`} className="font-normal">
              {t(`preferences.multiHost.share.log.filter.${option}`)}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {error === null ? null : (
        <Alert
          tone="error"
          title={t('preferences.multiHost.share.log.failed')}
          actions={
            <Button size="sm" variant="outline" data-action="log-retry" onClick={refresh}>
              {t('preferences.multiHost.share.log.retry')}
            </Button>
          }
        >
          {tError(error)}
        </Alert>
      )}
      {events === null ? (
        loading ? (
          <p className="text-muted-foreground text-xs">{t('preferences.multiHost.share.log.loading')}</p>
        ) : null
      ) : events.length === 0 ? (
        <p data-slot="log-empty" className="text-muted-foreground text-xs">
          {filter === 'rejected'
            ? t('preferences.multiHost.share.log.emptyRejected')
            : filter === 'security'
              ? t('preferences.multiHost.share.log.emptySecurity')
              : t('preferences.multiHost.share.log.empty')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table
            data-slot="connection-log"
            aria-busy={loading ? true : undefined}
            className="w-full text-left text-xs"
          >
            <thead className="text-muted-foreground text-2xs">
              <tr>
                <th scope="col" className="pr-3 pb-1 font-medium">
                  {t('preferences.multiHost.share.log.columns.time')}
                </th>
                <th scope="col" className="pr-3 pb-1 font-medium">
                  {t('preferences.multiHost.share.log.columns.address')}
                </th>
                <th scope="col" className="pr-3 pb-1 font-medium">
                  {t('preferences.multiHost.share.log.columns.kind')}
                </th>
                <th scope="col" className="pr-3 pb-1 text-right font-medium">
                  {t('preferences.multiHost.share.log.columns.count')}
                </th>
                <th scope="col" className="pb-1 font-medium">
                  {t('preferences.multiHost.share.log.columns.name')}
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <EventRow key={event.id} event={event} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Part>
  );
}
