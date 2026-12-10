import type { MultiHostConfig, RemoteAccessState } from '@shared/model';
import { useT } from '@web/i18n';
import { useHostState } from '@web/state/hooks';
import { AccessStatus } from './AccessStatus';
import { ConnectionLog } from './ConnectionLog';
import { ListenerSettings } from './ListenerSettings';
import { PairingPanel } from './PairingPanel';
import { PeerPanel, type PeerConfirm } from './PeerPanel';
import { ShareNotices } from './ShareNotices';
import type { ConfigureState } from './use-configure';

/**
 * Part "Share" of the section "Several computers" (WP-78b): security notices (WP-124), listener state and checks, the paired
 * computer, pairing, port and address, connection log. `state` is null while the server sets the
 * role up (the host state follows the ack). WP-160 (§4.11): with plans, below the paired computer, that
 * a plan created by a managing computer keeps running after unpairing and the emergency stop pauses it.
 */
export function SharePart({
  state,
  config,
  configure,
  peerConfirm,
  onPeerConfirmChange,
}: {
  state: RemoteAccessState | null;
  config: MultiHostConfig;
  configure: ConfigureState;
  peerConfirm: PeerConfirm;
  onPeerConfirmChange: (confirm: PeerConfirm) => void;
}) {
  const t = useT();
  // The part is shown for this computer only (the settings of another one have no "Several computers").
  const schedules = useHostState()?.features.schedules === true;
  if (state === null) {
    return (
      <p data-slot="multi-host-share-starting" className="text-muted-foreground text-xs">
        {t('preferences.multiHost.share.starting')}
      </p>
    );
  }
  return (
    <div data-slot="multi-host-share" className="grid gap-5">
      <ShareNotices notices={state.notices} />
      <AccessStatus state={state} config={config} />
      <PeerPanel state={state} confirm={peerConfirm} onConfirmChange={onPeerConfirmChange} />
      {schedules ? (
        <p data-slot="share-schedules" className="text-muted-foreground text-xs leading-relaxed">
          {t('preferences.multiHost.schedulesAfterUnpair', {
            stopWork: t('preferences.multiHost.share.peer.stopWork'),
          })}
        </p>
      ) : null}
      <PairingPanel state={state} />
      <ListenerSettings state={state} configure={configure} />
      <ConnectionLog state={state} />
    </div>
  );
}
