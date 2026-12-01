import { KeyRoundIcon, LoaderCircleIcon, ShieldIcon, UnlinkIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { LIMITS } from '@shared/common';
import { couplingDaysLeft, couplingEndsSoon } from '@shared/coupling';
import type { ErrorPayload } from '@shared/errors';
import type { RemoteAccessState, RemotePeer } from '@shared/model';
import { useI18n } from '@web/i18n';
import { useNow } from '@web/state/clock';
import { errorPayloadOf } from '@web/state/connection';
import { Alert } from '@web/ui/alert';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { Checkbox } from '@web/ui/checkbox';
import { Label } from '@web/ui/label';
import { useMultiHostCommands } from './commands';
import { Part } from './Part';

/** The question that is open below the paired computer (lifted: the role conflict can open it). */
export type PeerConfirm = 'unpair' | 'renew' | 'level' | null;

type PeerAction = Exclude<PeerConfirm, null>;
type Done = 'unpaired' | 'unpairedStopped' | 'renewed' | 'renewedStopped' | 'levelChanged';

function doneOf(action: PeerAction, stopWork: boolean): Done {
  if (action === 'level') return 'levelChanged';
  if (action === 'unpair') return stopWork ? 'unpairedStopped' : 'unpaired';
  return stopWork ? 'renewedStopped' : 'renewed';
}

const HOUR_MS = 60 * 60 * 1000;

/** WP-124 (§B.15.1): until when the pairing lasts, and why it is refused right now. */
function PeerLifetime({ peer, expiresAt }: { peer: RemotePeer; expiresAt: string }) {
  const { t, format } = useI18n();
  const now = new Date(useNow(HOUR_MS));
  const soon = peer.validity === 'valid' && couplingEndsSoon(expiresAt, now);
  return (
    <>
      <dt className="text-muted-foreground">{t('preferences.multiHost.share.peer.expiresAt')}</dt>
      <dd
        data-slot="peer-expires"
        data-validity={peer.validity}
        className="flex flex-wrap items-center gap-1.5"
      >
        <time dateTime={expiresAt}>{format.dateTime(expiresAt)}</time>
        {peer.validity !== 'valid' ? (
          <Badge variant="destructive">{t(`preferences.multiHost.share.peer.${peer.validity}`)}</Badge>
        ) : soon ? (
          <Badge variant="warning">{t('preferences.multiHost.share.peer.expiresSoon')}</Badge>
        ) : null}
      </dd>
      {peer.validity === 'valid' && !soon ? null : (
        <dd data-slot="peer-expires-hint" className="text-warning col-span-2 text-2xs leading-relaxed">
          {peer.validity === 'expired'
            ? t('preferences.multiHost.share.peer.expiredHint', { name: peer.name })
            : peer.validity === 'clock'
              ? t('preferences.multiHost.share.peer.clockHint', { name: peer.name })
              : t('preferences.multiHost.share.peer.expiresIn', {
                  count: couplingDaysLeft(expiresAt, now),
                  maxDays: LIMITS.couplingMaxDays,
                  idleDays: LIMITS.couplingIdleDays,
                })}
        </dd>
      )}
    </>
  );
}

/**
 * The paired computer (name, since, last contact, connected yes/no, version) with "Remove pairing"
 * (`remoteAccess.unpair`) and "Renew key" (`remoteAccess.renewKey`), each after an inline question.
 * Both close the other computer's connections at once (WP-76 §B.8). WP-107 (§B.13): shows the
 * access of the pairing and changes it after a question (`remoteAccess.setPeerLevel`, locally
 * either way; the other computer's connections close once and come back with the new access). WP-124
 * (§B.15.1, §B.15.3): until when the pairing lasts; both questions offer to end the running Claude work
 * of this computer, too (off by default).
 */
export function PeerPanel({
  state,
  confirm,
  onConfirmChange,
}: {
  state: RemoteAccessState;
  confirm: PeerConfirm;
  onConfirmChange: (confirm: PeerConfirm) => void;
}) {
  const { t, tError, format } = useI18n();
  const commands = useMultiHostCommands();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [stopWork, setStopWork] = useState(false);
  const stopId = useId();
  const unpairRef = useRef<HTMLButtonElement>(null);
  const renewRef = useRef<HTMLButtonElement>(null);
  const levelRef = useRef<HTMLButtonElement>(null);
  const peer = state.peer;
  // A pairing removed elsewhere leaves nothing to ask about.
  const asking: PeerConfirm = (confirm === 'unpair' || confirm === 'level') && peer === null ? null : confirm;
  /** The access a change would set: the other one. */
  const nextLevel = peer?.level === 'manage' ? 'control' : 'manage';

  // Every question starts with the harmless choice.
  const [asked, setAsked] = useState(asking);
  if (asked !== asking) {
    setAsked(asking);
    setStopWork(false);
  }

  const start = (action: PeerAction, stop: boolean): Promise<void> => {
    if (action === 'unpair') return commands.unpair(stop);
    if (action === 'renew') return commands.renewKey(stop);
    return commands.setPeerLevel(nextLevel);
  };

  const run = (action: PeerAction) => {
    setBusy(true);
    setError(null);
    setDone(null);
    const stop = stopWork && action !== 'level';
    start(action, stop)
      .then(
        () => {
          onConfirmChange(null);
          setDone(doneOf(action, stop));
        },
        (caught: unknown) => {
          setError(errorPayloadOf(caught));
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };

  const keep = () => {
    const trigger =
      asking === 'unpair' ? unpairRef.current : asking === 'level' ? levelRef.current : renewRef.current;
    onConfirmChange(null);
    trigger?.focus();
  };

  let question: { title: string; body: string; confirm: string; safe?: boolean } | null = null;
  if (asking === 'unpair' && peer !== null) {
    question = {
      title: t('preferences.multiHost.share.peer.unpairTitle', { name: peer.name }),
      body: t('preferences.multiHost.share.peer.unpairBody'),
      confirm: t('preferences.multiHost.share.peer.unpairConfirm'),
    };
  } else if (asking === 'level' && peer !== null) {
    const direction = nextLevel === 'manage' ? 'raise' : 'lower';
    question = {
      title: t(`preferences.multiHost.share.peer.${direction}Title`, { name: peer.name }),
      body: t(`preferences.multiHost.share.peer.${direction}Body`, { name: peer.name }),
      confirm: t(`preferences.multiHost.share.peer.${direction}Confirm`),
      // Lowering the access is the safe direction.
      safe: direction === 'lower',
    };
  } else if (asking === 'renew') {
    question = {
      title: t('preferences.multiHost.share.peer.renewTitle'),
      body:
        peer === null
          ? t('preferences.multiHost.share.peer.renewBody')
          : t('preferences.multiHost.share.peer.renewBodyPaired', { name: peer.name }),
      confirm: t('preferences.multiHost.share.peer.renewConfirm'),
    };
  }

  return (
    <Part name="peer" heading={t('preferences.multiHost.share.peer.heading')}>
      {done === null ? null : (
        <Alert tone="success" data-slot="peer-done">
          {t(`preferences.multiHost.share.peer.${done}`)}
        </Alert>
      )}
      {peer === null ? (
        <p data-slot="peer-none" className="text-muted-foreground text-xs">
          {t('preferences.multiHost.share.peer.none')}
        </p>
      ) : (
        <div data-slot="peer" className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span data-slot="peer-name" className="text-sm font-medium">
              {peer.name}
            </span>
            {peer.connected ? (
              <Badge variant="success" data-slot="peer-connected">
                {t('preferences.multiHost.share.peer.connected', { count: peer.connections })}
              </Badge>
            ) : (
              <Badge variant="outline" data-slot="peer-disconnected">
                {t('preferences.multiHost.share.peer.disconnected')}
              </Badge>
            )}
            {peer.compatible ? null : (
              <Badge variant="warning" data-slot="peer-incompatible">
                {t('preferences.multiHost.share.peer.incompatible')}
              </Badge>
            )}
          </div>
          {peer.compatible ? null : (
            <p className="text-muted-foreground text-2xs leading-relaxed">
              {t('preferences.multiHost.share.peer.incompatibleHint', {
                version: peer.appVersion ?? t('preferences.multiHost.share.peer.unknownVersion'),
              })}
            </p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">{t('preferences.multiHost.share.peer.level')}</dt>
            <dd data-slot="peer-level" data-level={peer.level}>
              {t(`preferences.multiHost.levels.${peer.level}`)}
            </dd>
            <dt className="text-muted-foreground">{t('preferences.multiHost.share.peer.pairedAt')}</dt>
            <dd>
              <time dateTime={peer.pairedAt}>{format.dateTime(peer.pairedAt)}</time>
            </dd>
            <dt className="text-muted-foreground">{t('preferences.multiHost.share.peer.lastSeen')}</dt>
            <dd data-slot="peer-last-seen">
              {peer.lastSeenAt === null ? (
                t('preferences.multiHost.share.peer.never')
              ) : (
                <time dateTime={peer.lastSeenAt}>{format.dateTime(peer.lastSeenAt)}</time>
              )}
            </dd>
            <dt className="text-muted-foreground">{t('preferences.multiHost.share.peer.lastAddress')}</dt>
            <dd className="font-mono">
              {peer.lastAddress ?? t('preferences.multiHost.share.peer.noAddress')}
            </dd>
            {peer.expiresAt === null ? null : <PeerLifetime peer={peer} expiresAt={peer.expiresAt} />}
          </dl>
        </div>
      )}
      {question === null ? null : (
        <Alert
          tone="warning"
          data-slot="peer-confirm"
          data-confirm={asking ?? undefined}
          title={question.title}
          actions={
            <>
              <Button
                size="sm"
                variant="outline"
                data-action="peer-keep"
                autoFocus
                disabled={busy}
                onClick={keep}
              >
                {t('preferences.multiHost.share.peer.cancel')}
              </Button>
              <Button
                size="sm"
                variant={question.safe === true ? 'default' : 'destructive'}
                data-action="peer-confirm"
                disabled={busy}
                onClick={() => {
                  if (asking !== null) run(asking);
                }}
              >
                {busy ? <LoaderCircleIcon aria-hidden className="motion-safe:animate-spin" /> : null}
                {question.confirm}
              </Button>
            </>
          }
        >
          <span className="grid gap-2">
            <span>{question.body}</span>
            {asking === 'level' ? null : (
              <span className="flex items-start gap-2">
                <Checkbox
                  id={stopId}
                  data-slot="peer-stop-work"
                  checked={stopWork}
                  disabled={busy}
                  aria-describedby={`${stopId}-hint`}
                  className="mt-0.5"
                  onCheckedChange={(checked) => {
                    setStopWork(checked === true);
                  }}
                />
                <span className="grid gap-0.5">
                  <Label htmlFor={stopId} className="text-foreground font-normal">
                    {t('preferences.multiHost.share.peer.stopWork')}
                  </Label>
                  <span id={`${stopId}-hint`} className="text-2xs leading-relaxed">
                    {t('preferences.multiHost.share.peer.stopWorkHint')}
                  </span>
                </span>
              </span>
            )}
          </span>
        </Alert>
      )}
      {error === null ? null : (
        <Alert tone="error" title={t('preferences.multiHost.share.peer.failed')}>
          {tError(error)}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {peer === null ? null : (
          <Button
            ref={unpairRef}
            variant="outline"
            size="sm"
            data-action="peer-unpair"
            disabled={busy}
            onClick={() => {
              setDone(null);
              onConfirmChange('unpair');
            }}
          >
            <UnlinkIcon aria-hidden />
            {t('preferences.multiHost.share.peer.unpair')}
          </Button>
        )}
        {peer === null ? null : (
          <Button
            ref={levelRef}
            variant="outline"
            size="sm"
            data-action="peer-level"
            disabled={busy}
            onClick={() => {
              setDone(null);
              onConfirmChange('level');
            }}
          >
            <ShieldIcon aria-hidden />
            {nextLevel === 'manage'
              ? t('preferences.multiHost.share.peer.raise')
              : t('preferences.multiHost.share.peer.lower')}
          </Button>
        )}
        <Button
          ref={renewRef}
          variant="ghost"
          size="sm"
          data-action="peer-renew"
          disabled={busy}
          onClick={() => {
            setDone(null);
            onConfirmChange('renew');
          }}
        >
          <KeyRoundIcon aria-hidden />
          {t('preferences.multiHost.share.peer.renew')}
        </Button>
      </div>
    </Part>
  );
}
