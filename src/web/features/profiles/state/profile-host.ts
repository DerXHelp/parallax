import { createContext, use } from 'react';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import type { PathRules } from '@shared/paths';
import { useHostPaths } from '@web/state/host-platform';
import { useRemoteHost } from '@web/state/hosts';

/**
 * WP-149: the computer whose profiles the section shows – this one, or a coupled computer at the
 * level `manage` (WP-76 §B.13). `ProfilesSettings` provides it; the editor and its building blocks
 * read it here instead of taking it through every prop: `profile.*` and the folder browser go to
 * that computer, its path rules decide examples, comparisons and the details of findings (WP-104).
 * Without a provider (tests of single building blocks): this computer.
 */
export const ProfileHostContext = createContext<HostId>(LOCAL_HOST_ID);

export function useProfileHostId(): HostId {
  return use(ProfileHostContext);
}

/** Path rules of the profiles' computer. */
export function useProfileHostPaths(): PathRules {
  return useHostPaths(useProfileHostId());
}

/** Name of the profiles' computer for texts ("installed on <name>"); null = this computer. */
export function useProfileHostName(): string | null {
  const hostId = useProfileHostId();
  const remote = useRemoteHost(hostId);
  // An unknown other computer is named by its id – never "this computer".
  return hostId === LOCAL_HOST_ID ? null : (remote?.name ?? hostId);
}
