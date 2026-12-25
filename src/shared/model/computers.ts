/** Several computers: coupling, controlled and sharing hosts (part of `@shared/model`; import from there). */
import { z } from 'zod';
import { LIMITS, LOCAL_HOST_ID, hostIdSchema, isoDateTimeSchema, paramsSchema } from '../common';
import { COUPLING_VALIDITIES } from '../coupling';
import { errorPayloadSchema } from '../errors';

// =====================================================================================
// 5.8b Several computers (WP-75/76, docs/wp/WP-76.md §C; ADR-205 … 211, 224 … 226)
// =====================================================================================

/**
 * `off` (default) – `share`: this computer can be controlled by exactly one other computer –
 * `control`: this computer controls others. Exclusive (ADR-224): the server refuses a switch between
 * `share` and `control` while the old role still has a coupling (REMOTE_ROLE_CONFLICT).
 */
export const MULTI_HOST_ROLES = ['off', 'share', 'control'] as const;
export const multiHostRoleSchema = z.enum(MULTI_HOST_ROLES);
export type MultiHostRole = z.infer<typeof multiHostRoleSchema>;

/** Default TCP port of the remote-access listener of a sharing computer. */
export const REMOTE_ACCESS_DEFAULT_PORT = 4713;

/**
 * `PARALLAX_HOME/multi-host.json` (not part of settings.json: only `multiHost.configure` changes it,
 * never `settings.update`). `port`/`bindAddress` only matter for `share`; `0.0.0.0` = every IPv4
 * address of this computer.
 */
export const multiHostConfigSchema = z.object({
  role: multiHostRoleSchema.default('off'),
  port: z.number().int().min(1024).max(65535).default(REMOTE_ACCESS_DEFAULT_PORT),
  bindAddress: z.ipv4().default('0.0.0.0'),
});
export type MultiHostConfig = z.infer<typeof multiHostConfigSchema>;
export const DEFAULT_MULTI_HOST_CONFIG: MultiHostConfig = multiHostConfigSchema.parse({});

export const MULTI_HOST_SCHEMA_VERSION = 1;
export const multiHostFileSchema = z.object({
  schemaVersion: z.literal(MULTI_HOST_SCHEMA_VERSION),
  config: multiHostConfigSchema,
});
export type MultiHostFile = z.infer<typeof multiHostFileSchema>;

/** Colors of computers (badge, group header); the web maps them to design tokens. */
export const HOST_COLORS = ['blue', 'green', 'amber', 'violet', 'rose', 'teal', 'orange', 'slate'] as const;
export const hostColorSchema = z.enum(HOST_COLORS);
export type HostColor = z.infer<typeof hostColorSchema>;

/** Host id of another computer (the client-side `hostId` of its sessions); never `local`. */
export const remoteHostIdSchema = hostIdSchema.refine((id) => id !== LOCAL_HOST_ID, { error: 'reserved' });

/** Display name of a computer (user input; also the unverified name in a pairing request). */
export const hostNameSchema = z.string().trim().min(1).max(LIMITS.hostNameChars);
/** Computer name, IPv4 or IPv6 as typed – no scheme, no port, no path, no whitespace. */
export const hostAddressSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.hostAddressChars)
  .regex(/^[A-Za-z0-9.:%[\]-]+$/u);
export const remotePortSchema = z.number().int().min(1).max(65535);

/** SHA-384 over the SPKI DER of a public key (WP-76 §B.4), lower-case hex. */
export const keyPinSchema = z.string().regex(/^[0-9a-f]{96}$/u);
/** A DER certificate, base64 (ML-DSA-87 certificates are ~7.4 KB). */
export const certificateDerSchema = z
  .string()
  .max(20_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/u);
/** A DPAPI ciphertext (WP-76 §B.5), base64 – never the plaintext. */
export const protectedSecretSchema = z
  .string()
  .max(100_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/u);

// ---- controlling computer ----

export const REMOTE_HOST_STATUSES = [
  'connecting',
  'connected',
  'unreachable',
  'incompatible',
  'revoked',
] as const;
export const remoteHostStatusSchema = z.enum(REMOTE_HOST_STATUSES);
export type RemoteHostStatus = z.infer<typeof remoteHostStatusSchema>;

/**
 * WP-120 (WP-76 §B.15.5): a process of the controlling computer, `id` = base64url(SHA-384(s)) of its
 * random secret `s` (which never leaves its memory except in the requests themselves).
 */
export const remoteInstanceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{64}$/u);
export type RemoteInstanceId = z.infer<typeof remoteInstanceIdSchema>;
export const remoteInstanceSchema = z.object({
  id: remoteInstanceIdSchema,
  firstAt: isoDateTimeSchema,
  lastAt: isoDateTimeSchema,
  /** Address of its last contact. */
  address: z.string().max(64),
});
export type RemoteInstance = z.infer<typeof remoteInstanceSchema>;

/** WP-120: the controlling computer was seen from another address (nothing is blocked). */
export const remoteAddressChangeSchema = z.object({
  at: isoDateTimeSchema,
  from: z.string().max(64),
  to: z.string().max(64),
});
export type RemoteAddressChange = z.infer<typeof remoteAddressChangeSchema>;

/**
 * WP-120 (WP-76 §B.15.7): what the controlling computer shows until it is confirmed
 * (`hosts.dismissNotice`). `misuse` = the other computer ended the coupling because of misuse;
 * `foreign_instance` = this computer found a process there that was not its own; `expired` = lifetime
 * over; `address_changed` = the other computer sees this one from a new address.
 */
export const REMOTE_HOST_NOTICE_KINDS = ['misuse', 'foreign_instance', 'expired', 'address_changed'] as const;
export const remoteHostNoticeSchema = z.object({
  kind: z.enum(REMOTE_HOST_NOTICE_KINDS),
  at: isoDateTimeSchema,
  /** Address of the foreign process resp. the new address of this computer; null = unknown. */
  address: z.string().max(64).nullable(),
});
export type RemoteHostNotice = z.infer<typeof remoteHostNoticeSchema>;

/** `HostState.remoteHosts[]` of a controlling computer (never keys, pins or certificates). */
export const remoteHostSchema = z.object({
  /** Client-side host id of its sessions (`hostId:entryId`); never `local`. */
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  color: hostColorSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  status: remoteHostStatusSchema,
  /** Parallax version of the other computer (last health answer); null = not known yet. */
  appVersion: z.string().max(64).nullable(),
  protocolVersion: z.number().int().positive().nullable(),
  lastError: errorPayloadSchema.nullable(),
  lastConnectedAt: isoDateTimeSchema.nullable(),
  addedAt: isoDateTimeSchema,
  /** WP-120: end of the coupling as the other computer reported it; null = not known yet. */
  couplingExpiresAt: isoDateTimeSchema.nullable().default(null),
  notice: remoteHostNoticeSchema.nullable().default(null),
});
export type RemoteHost = z.infer<typeof remoteHostSchema>;

/**
 * WP-120 (WP-76 §B.15.4): a removed computer that could not be told yet (`HostState.pendingRemovals`).
 * Only `DELETE peer/self` is sent to it; at `until` the keys go here too.
 */
export const pendingRemovalSchema = z.object({
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  removedAt: isoDateTimeSchema,
  until: isoDateTimeSchema,
  lastError: errorPayloadSchema.nullable(),
});
export type PendingRemoval = z.infer<typeof pendingRemovalSchema>;

/** One computer of `PARALLAX_HOME/hosts.json`; its coupling key is a key file (`keyFileSchema`). */
export const hostRecordSchema = z.object({
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  color: hostColorSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  peerPin: keyPinSchema,
  peerCertificate: certificateDerSchema,
  /** DPAPI(kAuth) – the coupling secret of the connection proof (WP-76 §B.9), purpose `auth:<hostId>`. */
  authKey: protectedSecretSchema,
  addedAt: isoDateTimeSchema,
  lastConnectedAt: isoDateTimeSchema.nullable().default(null),
});
export type HostRecord = z.infer<typeof hostRecordSchema>;

export const HOSTS_SCHEMA_VERSION = 1;
export const hostsFileSchema = z.object({
  schemaVersion: z.literal(HOSTS_SCHEMA_VERSION),
  /** In display order (sidebar groups after this computer). */
  hosts: z.array(hostRecordSchema).max(LIMITS.hostsMax),
});
export type HostsFile = z.infer<typeof hostsFileSchema>;

/**
 * WP-120: `PARALLAX_HOME/hosts-security.json` of a controlling computer (strict, never in a backup).
 * Apart from `hosts.json`, because an older version drops unknown fields when it saves.
 */
export const HOSTS_SECURITY_SCHEMA_VERSION = 1;
export const hostSecurityRecordSchema = z.object({
  /** Pin of the own key of this coupling. */
  ownPin: keyPinSchema,
  /** False = the list of the other computer is adopted once (file lost, coupling from before WP-120). */
  baseline: z.boolean(),
  /** Own processes, oldest first; written before the first connection of that process. */
  known: z
    .array(z.object({ id: remoteInstanceIdSchema, at: isoDateTimeSchema }))
    .max(LIMITS.knownInstancesMax),
  expiresAt: isoDateTimeSchema.nullable().default(null),
  notice: remoteHostNoticeSchema.nullable().default(null),
  /** `at` of the last address change already shown. */
  addressChangeAt: isoDateTimeSchema.nullable().default(null),
});
export type HostSecurityRecord = z.infer<typeof hostSecurityRecordSchema>;

/** A pending removal with what is needed to ask for it (key file `coupling:<hostId>` stays until then). */
export const pendingRemovalRecordSchema = z.object({
  hostId: remoteHostIdSchema,
  name: hostNameSchema,
  address: hostAddressSchema,
  port: remotePortSchema,
  ownPin: keyPinSchema,
  peerPin: keyPinSchema,
  peerCertificate: certificateDerSchema,
  /** Sealed kAuth, purpose `auth:<hostId>`. */
  authKey: protectedSecretSchema,
  /** `misuse` = report a copy (§B.15.5); the computer itself stays in the list as `revoked`. */
  reason: z.enum(['removed', 'misuse']).default('removed'),
  removedAt: isoDateTimeSchema,
  /** `removedAt` + LIMITS.couplingMaxDays – not the reported end, which a copy could extend. */
  until: isoDateTimeSchema,
});
export type PendingRemovalRecord = z.infer<typeof pendingRemovalRecordSchema>;

export const hostsSecurityFileSchema = z.object({
  schemaVersion: z.literal(HOSTS_SECURITY_SCHEMA_VERSION),
  /** Computers, pending removals and – for the moment – the old coupling of one that is paired again. */
  couplings: z.array(hostSecurityRecordSchema).max(LIMITS.hostsMax * 2 + 1),
  pendingRemovals: z.array(pendingRemovalRecordSchema).max(LIMITS.hostsMax),
});
export type HostsSecurityFile = z.infer<typeof hostsSecurityFileSchema>;

// ---- sharing computer ----

/**
 * Checks shown when "Share" is switched on (WP-75 §4.2); the UI translates `id` + `status`. No
 * firewall check (ADR-228): the Windows Firewall is the user's to set up, the UI only hints at it.
 */
export const REMOTE_ACCESS_CHECK_IDS = ['port', 'keys', 'keystore', 'tls', 'addresses'] as const;
export const remoteAccessCheckSchema = z.object({
  id: z.enum(REMOTE_ACCESS_CHECK_IDS),
  status: z.enum(['ok', 'warning', 'error']),
  params: paramsSchema.default({}),
});
export type RemoteAccessCheck = z.infer<typeof remoteAccessCheckSchema>;

/**
 * Level of the one coupling (WP-102, WP-76 §B.13): `control` = sessions, files, terminal (as before);
 * `manage` = also settings, profiles, updates, server, role and the coupling itself
 * (`REMOTE_MANAGE_COMMANDS`). Chosen on site when the pairing window opens; never raised remotely.
 */
export const REMOTE_PEER_LEVELS = ['control', 'manage'] as const;
export const remotePeerLevelSchema = z.enum(REMOTE_PEER_LEVELS);
export type RemotePeerLevel = z.infer<typeof remotePeerLevelSchema>;

/** The coupled controlling computer as the sharing computer shows it. */
export const remotePeerSchema = z.object({
  name: hostNameSchema,
  /** WP-102: what it may do here (default for older servers: `control`). */
  level: remotePeerLevelSchema.default('control'),
  pairedAt: isoDateTimeSchema,
  /** At least one connection of it is open. */
  connected: z.boolean(),
  connections: z.number().int().nonnegative(),
  lastSeenAt: isoDateTimeSchema.nullable(),
  lastAddress: z.string().max(64).nullable(),
  /** Parallax version it sent with its last request; null = not seen yet. */
  appVersion: z.string().max(64).nullable(),
  /** False when its version or protocol differs (it is refused until both match). */
  compatible: z.boolean(),
  /** WP-120: end of the coupling (`couplingExpiresAt`); null = an older server. */
  expiresAt: isoDateTimeSchema.nullable().default(null),
  /** WP-120: `expired` / `clock` = refused right now (§B.15.1). */
  validity: z.enum(COUPLING_VALIDITIES).default('valid'),
});
export type RemotePeer = z.infer<typeof remotePeerSchema>;

/**
 * WP-120 (WP-76 §B.15.7): shown until somebody at this computer confirms it
 * (`remoteAccess.dismissNotice`, never over remote access). `removed_remotely` = the controlling
 * computer dropped the coupling itself; a copy of it could do that, too.
 */
export const REMOTE_NOTICE_KINDS = ['misuse', 'expired', 'removed_remotely', 'address_changed'] as const;
export const REMOTE_MISUSE_REASONS = ['wrong_secret', 'two_instances', 'reported'] as const;
export type RemoteMisuseReason = (typeof REMOTE_MISUSE_REASONS)[number];
export const remoteNoticeSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(REMOTE_NOTICE_KINDS),
  at: isoDateTimeSchema,
  /** Where it came from (`address_changed`: the new address); null = unknown. */
  address: z.string().max(64).nullable(),
  /** Name of the coupled computer. */
  name: hostNameSchema.nullable(),
  /** `misuse`: REMOTE_MISUSE_REASONS; `address_changed`: the address before; else null. */
  detail: z.string().max(64).nullable(),
});
export type RemoteNotice = z.infer<typeof remoteNoticeSchema>;

/** `HostState.remoteAccess` of a sharing computer (null for the other roles). */
export const remoteAccessStateSchema = z.object({
  listening: z.boolean(),
  port: remotePortSchema.nullable(),
  /** Detected IPv4 addresses of this computer (display for the pairing). */
  addresses: z.array(z.string().max(64)).max(32),
  /** Windows computer name (display for the pairing). */
  hostName: z.string().max(LIMITS.hostAddressChars),
  checks: z.array(remoteAccessCheckSchema),
  peer: remotePeerSchema.nullable(),
  /** End of an open pairing window; the code itself only goes to the asking window (ack). */
  pairingExpiresAt: isoDateTimeSchema.nullable(),
  /** Rejected connection attempts since the log was last marked seen. */
  unseenRejected: z.number().int().nonnegative(),
  /** Why the listener is not running (REMOTE_ACCESS_FAILED, REMOTE_KEYSTORE_UNAVAILABLE …). */
  error: errorPayloadSchema.nullable(),
  /** WP-120: unconfirmed security notices, newest first. */
  notices: z.array(remoteNoticeSchema).max(LIMITS.remoteNoticesMax).default([]),
});
export type RemoteAccessState = z.infer<typeof remoteAccessStateSchema>;

/** `PARALLAX_HOME/remote/peer.json`: the one coupled computer (WP-76 §B.7 step 7). */
export const REMOTE_PEER_SCHEMA_VERSION = 1;
export const remotePeerRecordSchema = z.object({
  name: hostNameSchema,
  pin: keyPinSchema,
  certificate: certificateDerSchema,
  /** DPAPI(kAuth) – the coupling secret of the connection proof (WP-76 §B.9), purpose `auth:peer`. */
  authKey: protectedSecretSchema,
  /** WP-102: level bound to the pairing window; couplings from before WP-102 are `control`. */
  level: remotePeerLevelSchema.default('control'),
  pairedAt: isoDateTimeSchema,
  lastSeenAt: isoDateTimeSchema.nullable().default(null),
  lastAddress: z.string().max(64).nullable().default(null),
});
export type RemotePeerRecord = z.infer<typeof remotePeerRecordSchema>;
export const remotePeerFileSchema = z.object({
  schemaVersion: z.literal(REMOTE_PEER_SCHEMA_VERSION),
  peer: remotePeerRecordSchema.nullable(),
  /** Pins of the last revoked couplings (connection log `revoked_key` instead of `unknown_key`). */
  revoked: z.array(keyPinSchema).max(8).default([]),
});
export type RemotePeerFile = z.infer<typeof remotePeerFileSchema>;

/** Connection log of a sharing computer (WP-75 §3.7, ADR-225). */
export const REMOTE_EVENT_KINDS = [
  'pair_ok',
  'pair_failed',
  'pair_expired',
  'pair_rate_limited',
  'unknown_key',
  'revoked_key',
  'bad_certificate',
  'proof_failed',
  'tls_failed',
  'rate_limited',
  'browser_rejected',
  'version_mismatch',
  'connected',
  'disconnected',
  'unpaired',
  // WP-102 (WP-76 §B.13): level change, a command of the level `manage`, a terminal started remotely.
  'level_changed',
  'manage_command',
  'terminal_opened',
  // WP-120 (WP-76 §B.15.7): only in remote/security.json, so `events.json` stays readable for 2.1.0.
  'misuse',
  'expired',
  'key_renewed',
  'address_changed',
] as const;
export const remoteEventKindSchema = z.enum(REMOTE_EVENT_KINDS);
export type RemoteEventKind = z.infer<typeof remoteEventKindSchema>;

/** The kinds that count as a rejected attempt ("only rejected", header hint). */
export const REJECTED_REMOTE_EVENT_KINDS = [
  'pair_failed',
  'pair_expired',
  'pair_rate_limited',
  'unknown_key',
  'revoked_key',
  'bad_certificate',
  'proof_failed',
  'tls_failed',
  'rate_limited',
  'browser_rejected',
  'version_mismatch',
  'misuse',
] as const satisfies readonly RemoteEventKind[];

/**
 * WP-120: the kinds kept apart in `remote/security.json` (LIMITS.remoteSecurityEventsDays). None of
 * them can be caused without the key of the coupling or the user, so strangers push nothing out.
 */
export const SECURITY_REMOTE_EVENT_KINDS = [
  'misuse',
  'unpaired',
  'expired',
  'pair_ok',
  'key_renewed',
  'level_changed',
  'address_changed',
] as const satisfies readonly RemoteEventKind[];

export const remoteEventSchema = z.object({
  id: z.string().min(1).max(64),
  kind: remoteEventKindSchema,
  /** First occurrence; equal kinds from one address within a minute raise `count` and `lastAt`. */
  at: isoDateTimeSchema,
  lastAt: isoDateTimeSchema,
  count: z.number().int().positive(),
  /** Remote IP address. */
  address: z.string().max(64),
  port: z.number().int().min(0).max(65535).nullable(),
  /** Name the other side gave (pairing request); unverified unless the kind is `pair_ok`. */
  claimedName: hostNameSchema.nullable(),
  /**
   * WP-102: what happened, without content – `manage_command`: the command name; `level_changed`:
   * `control>manage` / `manage>control`. WP-120: `misuse`: REMOTE_MISUSE_REASONS; `proof_failed`:
   * `mismatch` / `zero_key` / `timeout` / `excess`; `address_changed`: the address before. Rows merge only
   * with an equal detail.
   */
  detail: z.string().max(64).nullable().default(null),
  rejected: z.boolean(),
});
export type RemoteEvent = z.infer<typeof remoteEventSchema>;

export const REMOTE_EVENTS_SCHEMA_VERSION = 1;
export const remoteEventsFileSchema = z.object({
  schemaVersion: z.literal(REMOTE_EVENTS_SCHEMA_VERSION),
  /** Newest last; at most LIMITS.remoteEventsMax, none older than LIMITS.remoteEventsDays. */
  events: z.array(remoteEventSchema).max(LIMITS.remoteEventsMax),
  /** `remoteAccess.eventsSeen`: rejected events after this count as unseen. */
  seenAt: isoDateTimeSchema.nullable().default(null),
});
export type RemoteEventsFile = z.infer<typeof remoteEventsFileSchema>;

/** WP-120: `PARALLAX_HOME/remote/security.json` of a sharing computer (strict, never in a backup). */
export const REMOTE_SECURITY_SCHEMA_VERSION = 1;
export const remoteCouplingRecordSchema = z.object({
  /** Pin of the coupled computer (`peer.json`). */
  pin: keyPinSchema,
  /** In order of their first contact; the last one is the current one (§B.15.5). */
  instances: z.array(remoteInstanceSchema).max(LIMITS.remoteInstancesMax),
  /** Addresses with their last contact (`address_changed` at most once per address in 24 h). */
  addresses: z.array(z.object({ address: z.string().max(64), at: isoDateTimeSchema })).max(16),
  addressChange: remoteAddressChangeSchema.nullable(),
});
export type RemoteCouplingRecord = z.infer<typeof remoteCouplingRecordSchema>;
export const remoteSecurityFileSchema = z.object({
  schemaVersion: z.literal(REMOTE_SECURITY_SCHEMA_VERSION),
  /** Newest last. */
  events: z.array(remoteEventSchema).max(LIMITS.remoteSecurityEventsMax),
  notices: z.array(remoteNoticeSchema).max(LIMITS.remoteNoticesMax),
  coupling: remoteCouplingRecordSchema.nullable(),
  /** The processes of ended couplings (a copy cannot make them disappear by dropping the coupling). */
  archived: z.array(z.object({ endedAt: isoDateTimeSchema, coupling: remoteCouplingRecordSchema })).max(4),
});
export type RemoteSecurityFile = z.infer<typeof remoteSecurityFileSchema>;

/**
 * A private key protected by the key store (WP-76 §B.5, DPAPI CurrentUser): `purpose` `identity`
 * (sharing computer) or `coupling:<hostId>` (controlling computer); `protected` = DPAPI ciphertext of
 * the PKCS#8 DER (base64); `certificate` = the own self-signed certificate (public).
 */
export const KEY_FILE_SCHEMA_VERSION = 1;

/**
 * 102e (WP-76 §B.14): how `protected` is protected – DPAPI (Windows), Secret Service (Linux desktop,
 * AES-256-GCM with a keyring key), `systemd-creds --user`, or a 0600 file (Linux without a desktop, only
 * when switched on; `protected` then holds the key itself). A change of the scheme needs a new pairing.
 */
export const KEY_STORE_SCHEMES = ['dpapi', 'secret_service', 'systemd_creds', 'file'] as const;
export const keyStoreSchemeSchema = z.enum(KEY_STORE_SCHEMES);
export type KeyStoreScheme = z.infer<typeof keyStoreSchemeSchema>;

export const keyPurposeSchema = z.string().regex(/^(?:identity|coupling:[a-z0-9][a-z0-9-]{0,31})$/u);
export const keyFileSchema = z.object({
  schemaVersion: z.literal(KEY_FILE_SCHEMA_VERSION),
  purpose: keyPurposeSchema,
  algorithm: z.literal('ml-dsa-87'),
  protected: protectedSecretSchema,
  /** 102e: the key store scheme that wrote `protected`; files from before Linux are DPAPI. */
  scheme: keyStoreSchemeSchema.default('dpapi'),
  certificate: certificateDerSchema,
  createdAt: isoDateTimeSchema,
});
export type KeyFile = z.infer<typeof keyFileSchema>;
