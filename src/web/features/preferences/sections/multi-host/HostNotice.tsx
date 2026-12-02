import type { RemoteHost, RemoteHostNotice } from '@shared/model';
import { useI18n } from '@web/i18n';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';

const TONE: Readonly<Record<RemoteHostNotice['kind'], 'error' | 'warning' | 'info'>> = {
  misuse: 'error',
  foreign_instance: 'error',
  expired: 'warning',
  address_changed: 'info',
};

/**
 * Why the pairing with a computer ended, or that it sees this computer at a new address (WP-124,
 * WP-76 §B.15.7) – until it is confirmed (`hosts.dismissNotice`).
 */
export function HostNotice({
  host,
  notice,
  busy,
  onDismiss,
}: {
  host: RemoteHost;
  notice: RemoteHostNotice;
  busy: boolean;
  onDismiss: () => void;
}) {
  const { t, format } = useI18n();
  return (
    <Alert
      tone={TONE[notice.kind]}
      data-slot="host-notice"
      data-notice={notice.kind}
      title={t(`preferences.multiHost.control.notice.${notice.kind}.title`)}
      actions={
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          data-action="host-notice-dismiss"
          onClick={onDismiss}
        >
          {t('preferences.multiHost.control.notice.dismiss')}
        </Button>
      }
    >
      {t(`preferences.multiHost.control.notice.${notice.kind}.body`, {
        name: host.name,
        time: format.dateTime(notice.at),
        address: notice.address ?? t('preferences.multiHost.control.notice.unknownAddress'),
      })}
    </Alert>
  );
}
