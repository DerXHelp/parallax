import { Undo2Icon } from 'lucide-react';
import { useState } from 'react';
import type { PendingRemoval } from '@shared/model';
import { useI18n } from '@web/i18n';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Part } from './Part';

/**
 * Computers that were removed here but have not confirmed it yet (WP-124, WP-76 §B.15.4): this server
 * keeps asking them until they drop the pairing. "Give up" deletes the key here and asks no more
 * (`hosts.dropPending`, after a question). Nothing while there are none.
 */
export function PendingRemovals({
  pending,
  busy,
  onDrop,
}: {
  pending: readonly PendingRemoval[];
  busy: boolean;
  /** `done` runs after it worked (the question closes). */
  onDrop: (removal: PendingRemoval, done: () => void) => void;
}) {
  const { t, tError, format } = useI18n();
  const [asking, setAsking] = useState<string | null>(null);
  if (pending.length === 0) return null;
  const asked = pending.find((removal) => removal.hostId === asking) ?? null;
  return (
    <Part
      name="pendingRemovals"
      heading={t('preferences.multiHost.control.pending.heading')}
      hint={t('preferences.multiHost.control.pending.hint')}
    >
      <ul aria-label={t('preferences.multiHost.control.pending.list')} className="grid gap-3">
        {pending.map((removal) => (
          <li
            key={removal.hostId}
            data-pending-removal={removal.hostId}
            className="flex flex-wrap items-start justify-between gap-2"
          >
            <div className="grid min-w-0 gap-0.5">
              <span className="truncate text-xs font-medium">{removal.name}</span>
              <span className="text-muted-foreground font-mono text-2xs">
                {t('preferences.multiHost.control.address', {
                  address: removal.address,
                  port: String(removal.port),
                })}
              </span>
              <span className="text-muted-foreground text-2xs">
                {t('preferences.multiHost.control.pending.since', {
                  time: format.dateTime(removal.removedAt),
                  until: format.date(removal.until),
                })}
              </span>
              {removal.lastError === null ? null : (
                <span data-slot="pending-error" className="text-muted-foreground text-2xs">
                  {t('preferences.multiHost.control.pending.lastError', { error: tError(removal.lastError) })}
                </span>
              )}
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              data-action="pending-drop"
              onClick={() => {
                setAsking(removal.hostId);
              }}
            >
              <Undo2Icon aria-hidden />
              {t('preferences.multiHost.control.pending.drop')}
            </Button>
          </li>
        ))}
      </ul>
      {asked === null ? null : (
        <Alert
          tone="warning"
          data-slot="pending-drop-confirm"
          title={t('preferences.multiHost.control.pending.dropTitle', { name: asked.name })}
          actions={
            <>
              <Button
                size="sm"
                variant="outline"
                autoFocus
                disabled={busy}
                data-action="pending-drop-cancel"
                onClick={() => {
                  setAsking(null);
                }}
              >
                {t('preferences.multiHost.control.pending.dropCancel')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                data-action="pending-drop-confirm"
                onClick={() => {
                  onDrop(asked, () => {
                    setAsking(null);
                  });
                }}
              >
                {t('preferences.multiHost.control.pending.dropConfirm')}
              </Button>
            </>
          }
        >
          {t('preferences.multiHost.control.pending.dropBody', { name: asked.name })}
        </Alert>
      )}
    </Part>
  );
}
