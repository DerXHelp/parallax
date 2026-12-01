import { useState } from 'react';
import type { ErrorPayload } from '@shared/errors';
import { REMOTE_MISUSE_REASONS, type RemoteAccessState, type RemoteNotice } from '@shared/model';
import { useI18n } from '@web/i18n';
import { errorPayloadOf } from '@web/state/connection';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { useMultiHostCommands } from './commands';

/** Title and text of a notice (an unknown detail of `misuse` reads like a reported one). */
function useNoticeText(): (notice: RemoteNotice) => { title: string; body: string } {
  const { t, format } = useI18n();
  return (notice) => {
    const params = {
      name: notice.name ?? t('preferences.multiHost.share.notices.unknownName'),
      time: format.dateTime(notice.at),
      address: notice.address ?? t('preferences.multiHost.share.notices.unknownAddress'),
      before: notice.detail ?? t('preferences.multiHost.share.notices.unknownAddress'),
    };
    const body =
      notice.kind === 'misuse'
        ? t(
            `preferences.multiHost.share.notices.misuse.${
              REMOTE_MISUSE_REASONS.find((reason) => reason === notice.detail) ?? 'reported'
            }`,
            params,
          )
        : t(`preferences.multiHost.share.notices.${notice.kind}.body`, params);
    return { title: t(`preferences.multiHost.share.notices.${notice.kind}.title`), body };
  };
}

const TONE: Readonly<Record<RemoteNotice['kind'], 'error' | 'warning' | 'info'>> = {
  misuse: 'error',
  expired: 'warning',
  removed_remotely: 'warning',
  address_changed: 'info',
};

/**
 * Security notices of a sharing computer (WP-124, WP-76 §B.15.7), newest first: misuse, an expired
 * pairing, one the other computer removed itself, a new address. Each stays until somebody at this
 * computer confirms it (`remoteAccess.dismissNotice` – never over remote access).
 */
export function ShareNotices({ notices }: { notices: RemoteAccessState['notices'] }) {
  const { t, tError } = useI18n();
  const commands = useMultiHostCommands();
  const text = useNoticeText();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  if (notices.length === 0) return null;

  const dismiss = (notice: RemoteNotice) => {
    setBusy(notice.id);
    setError(null);
    commands
      .dismissNotice(notice.id)
      .catch((caught: unknown) => {
        setError(errorPayloadOf(caught));
      })
      .finally(() => {
        setBusy(null);
      });
  };

  return (
    <section
      data-slot="share-notices"
      aria-label={t('preferences.multiHost.share.notices.label')}
      className="grid gap-2"
    >
      {notices.map((notice) => {
        const { title, body } = text(notice);
        return (
          <Alert
            key={notice.id}
            tone={TONE[notice.kind]}
            data-notice={notice.kind}
            title={title}
            actions={
              <Button
                size="sm"
                variant="outline"
                data-action="notice-dismiss"
                disabled={busy !== null}
                onClick={() => {
                  dismiss(notice);
                }}
              >
                {t('preferences.multiHost.share.notices.dismiss')}
              </Button>
            }
          >
            {body}
          </Alert>
        );
      })}
      {error === null ? null : (
        <Alert tone="error" title={t('preferences.multiHost.share.notices.failed')}>
          {tError(error)}
        </Alert>
      )}
    </section>
  );
}
