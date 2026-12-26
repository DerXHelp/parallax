/**
 * What the engine remembers per profile (split from manager.ts in WP-167): model catalog, subscription
 * limits, Claude's Remote Control default – and when a changed profile (ADR-102) drops them.
 */
import { createHash } from 'node:crypto';
import type { ProfileId } from '@shared/common';
import type { Entry, Profile, RateLimitInfo } from '@shared/model';
import type { ProfileLimitFacts } from '../lib/limits';
import { catalogOrFallback, type ModelCatalog } from '../models';
import type { EngineContext } from './context';

/**
 * Everything a profile's model catalog depends on (ADR-102), hashed (the env holds secrets); null =
 * the profile does not exist.
 */
export function profileCacheKey(profile: Profile | undefined): string | null {
  if (profile === undefined) return null;
  const parts = [profile.executable, profile.env, profile.configDir, profile.args, profile.passRawArgs];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export interface ProfileCaches {
  readonly limits: () => ReadonlyMap<ProfileId, RateLimitInfo>;
  readonly setLimit: (profileId: ProfileId, info: RateLimitInfo) => void;
  /** Limits and sign-in of a profile for the planner (WP-160). */
  readonly limitFacts: (profileId: ProfileId) => ProfileLimitFacts;
  readonly models: (profileId: ProfileId) => ModelCatalog | null;
  readonly setModels: (profileId: ProfileId, catalog: ModelCatalog) => void;
  readonly remoteDefault: (profileId: ProfileId) => boolean | null;
  /** False = unchanged. */
  readonly setRemoteDefault: (profileId: ProfileId, value: boolean) => boolean;
  /** Drops the caches of `profileId` (null/undefined: of every known profile) if the profile changed. */
  readonly profileChanged: (profileId: ProfileId | null | undefined) => void;
}

export function createProfileCaches(ctx: EngineContext): ProfileCaches {
  const { deps, log, now, reportError, states, stores } = ctx;
  // ADR-114: the last catalogs and subscription limits of the previous run are known at once.
  const accountLimits = new Map<ProfileId, RateLimitInfo>(Object.entries(stores.catalogs.limits()));
  /**
   * ADR-102: `profileCacheKey` of every profile as last seen – onProfileChanged compares against
   * these keys; the model cache always belongs to them.
   */
  const profileKeys = new Map<ProfileId, string>();
  for (const profile of deps.claude.profiles.list()) {
    const key = profileCacheKey(profile);
    if (key !== null) profileKeys.set(profile.id, key);
  }
  // CR2-05: only a persisted catalog of the profile as it is now – profiles.json may have changed
  // while the server was down (another executable or config dir = another account); the others
  // (also those of an older file without a key) are dropped and fetched again by the next start.
  const modelCache = new Map<ProfileId, ModelCatalog>();
  /** WP-64: Claude's `remoteControlAtStartup` per profile, as the last ready process read it. */
  const remoteDefaults = new Map<ProfileId, boolean>();
  for (const [profileId, stored] of Object.entries(stores.catalogs.models())) {
    if (stored.profileKey !== null && stored.profileKey === profileKeys.get(profileId)) {
      modelCache.set(profileId, { options: stored.options, resolved: stored.resolved, skipped: 0 });
      continue;
    }
    log.info({ profileId }, 'persisted model catalog dropped – its profile changed meanwhile');
    try {
      stores.catalogs.removeModels(profileId);
    } catch (error) {
      log.warn({ err: error, profileId }, 'catalogs.removeModels failed');
    }
  }

  /**
   * ADR-102: the caches of a changed (or deleted) profile – model catalog incl. alias resolution in
   * memory and on disk, the launch env of its dormant entries; a deleted profile also loses its
   * account limits. Open views of dormant entries fall back to the aliases.
   */
  const dropProfileCaches = (profileId: ProfileId, deleted: boolean): void => {
    const hadCatalog = modelCache.delete(profileId);
    try {
      stores.catalogs.removeModels(profileId);
      if (deleted && accountLimits.delete(profileId)) stores.catalogs.removeLimit(profileId);
    } catch (error) {
      reportError(error, 'catalogs.remove');
    }
    for (const s of states.values()) {
      if (s.entry.profileId !== profileId || s.runtime !== null) continue;
      s.lastEnv = null;
      if (hadCatalog && (s.mirror !== null || s.loading !== null)) {
        s.emit([{ op: 'detail.patch', patch: { models: catalogOrFallback(null).options } }]);
      }
    }
    log.info({ profileId, deleted }, 'profile caches dropped');
  };

  return {
    limits: () => accountLimits,
    setLimit(profileId, info) {
      accountLimits.set(profileId, info);
      try {
        stores.catalogs.setLimit(profileId, info);
      } catch (error) {
        reportError(error, 'catalogs.setLimit');
      }
    },
    limitFacts(profileId) {
      let newest: Entry | null = null;
      for (const s of states.values()) {
        if (s.entry.profileId !== profileId || s.entry.apiKeySource === null) continue;
        if (newest === null || Date.parse(s.entry.lastActivityAt) > Date.parse(newest.lastActivityAt)) {
          newest = s.entry;
        }
      }
      return {
        limit: accountLimits.get(profileId) ?? null,
        apiKeySource: newest?.apiKeySource ?? null,
        env: deps.claude.profiles.get(profileId)?.env ?? null,
      };
    },
    models: (profileId) => modelCache.get(profileId) ?? null,
    setModels(profileId, catalog) {
      modelCache.set(profileId, catalog);
      const key = profileCacheKey(deps.claude.profiles.get(profileId));
      if (key !== null && !profileKeys.has(profileId)) profileKeys.set(profileId, key);
      try {
        stores.catalogs.setModels(profileId, {
          options: catalog.options,
          resolved: catalog.resolved,
          at: now().toISOString(),
          // CR2-05: the key the cache belongs to (checked again at the next start).
          profileKey: profileKeys.get(profileId) ?? null,
        });
      } catch (error) {
        reportError(error, 'catalogs.setModels');
      }
    },
    remoteDefault: (profileId) => remoteDefaults.get(profileId) ?? null,
    setRemoteDefault(profileId, value) {
      if (remoteDefaults.get(profileId) === value) return false;
      remoteDefaults.set(profileId, value);
      return true;
    },
    profileChanged(profileId) {
      const known = deps.claude.profiles.list().map((p) => p.id);
      const ids =
        profileId === undefined || profileId === null
          ? new Set<ProfileId>([
              ...profileKeys.keys(),
              ...known,
              ...modelCache.keys(),
              ...accountLimits.keys(),
            ])
          : new Set<ProfileId>([profileId]);
      for (const id of ids) {
        const key = profileCacheKey(deps.claude.profiles.get(id));
        const before = profileKeys.get(id) ?? null;
        if (key !== null && key === before) continue;
        if (key === null) {
          profileKeys.delete(id);
        } else {
          profileKeys.set(id, key);
        }
        // A profile seen for the first time has no caches of an older version.
        if (before === null && key !== null && !modelCache.has(id)) continue;
        if (key === null && !modelCache.has(id) && !accountLimits.has(id)) continue;
        dropProfileCaches(id, key === null);
      }
    },
  };
}
