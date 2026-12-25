/**
 * The journal of a data restore (WP-167): a version switch "with the backup of that version"
 * (applyUpdate.ts, restore mode) and its way back write many store files one after the other. A
 * power loss in between would leave a mix of two versions that the next start takes for real data.
 *
 * `<home>\restore-journal.json` is written – flushed – BEFORE the first store file changes and removed
 * when the switch is through (or taken back). `resolveRestoreJournal` runs in the launcher before
 * every server start (backupStep.ts):
 * - `restoring`: the data may be a mix. The version that starts decides: the target of the switch gets
 *   its restore completed, any other version (usually the one from before – current.json is switched
 *   after the restore) gets the data from before back.
 * - `restored`: the data is complete in the state of the target. When current.json was not written
 *   since (`currentMtimeMs`), the switch never happened: taken back as well. Else the target took over
 *   (an older version does not know the journal and leaves it): it is only removed.
 *
 * Transcripts are append-only and a backup only holds their length, so cutting them is final. Before
 * the restore `saveTranscriptTails` therefore copies what it is going to cut to `<undo backup>\tails\`;
 * `restoreData` puts such tails back.
 *
 * The backup folders are stored as names below `<home>\backups` – never as paths.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { isoDateTimeSchema } from '@shared/common';
import { CURRENT_FILE } from '../install/layout';
import { toError } from '../lib/async';
import { withFsRetry, writeFileAtomic } from '../lib/fs';
import { fsErrorCode } from '../lib/paths';
import {
  BACKUPS_DIR,
  BackupError,
  readBackupManifest,
  restoreBackup,
  writeLastBuildId,
  type RestoreResult,
} from '../store/backup';

export const RESTORE_JOURNAL_FILE = 'restore-journal.json';
/** A journal that cannot be read goes here (never deleted unseen). */
const UNUSABLE_SUFFIX = '.unusable';
/** Below a backup: the ends of transcripts a restore of an older backup cut. */
export const TAILS_DIR = 'tails';

/** A folder name directly below `backups\`: no separator, no drive or stream, no `.`/`..`. */
const backupNameSchema = z
  .string()
  .max(255)
  .regex(/^[^.\\/:\0][^\\/:\0]*$/u);

const versionSchema = z.object({
  version: z.string().min(1).max(64),
  buildId: z.string().min(1).max(200),
});

export const restoreJournalSchema = z.object({
  schemaVersion: z.literal(1),
  at: isoDateTimeSchema,
  stage: z.enum(['restoring', 'restored']),
  /** The version whose data `undo` holds. */
  from: versionSchema,
  /** The version the switch goes to. */
  to: versionSchema,
  /** Backup of the data from before the switch. */
  undo: backupNameSchema,
  /** Backup being restored for `to`; null = the way back is under way (only `undo` counts). */
  restore: backupNameSchema.nullable(),
  installRoot: z.string().min(1),
  /** Modification time of current.json when the journal was started; null = there was none. */
  currentMtimeMs: z.number().nullable(),
});
export type RestoreJournal = z.infer<typeof restoreJournalSchema>;

function journalPath(home: string): string {
  return path.join(home, RESTORE_JOURNAL_FILE);
}

/** Modification time of `<installRoot>\current.json`; null when it is missing. */
export async function currentFileStamp(installRoot: string): Promise<number | null> {
  try {
    return (await withFsRetry(() => stat(path.join(installRoot, CURRENT_FILE)))).mtimeMs;
  } catch (error) {
    if (fsErrorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

/** Writes the journal so that it survives a power loss right after. */
export async function writeRestoreJournal(home: string, journal: RestoreJournal): Promise<void> {
  const checked = restoreJournalSchema.parse(journal);
  await writeFileAtomic(journalPath(home), `${JSON.stringify(checked, null, 2)}\n`, { durable: true });
}

export async function clearRestoreJournal(home: string): Promise<void> {
  await withFsRetry(() => rm(journalPath(home), { force: true }));
}

type ReadResult = { kind: 'none' } | { kind: 'ok'; journal: RestoreJournal } | { kind: 'unusable' };

async function readRestoreJournal(home: string): Promise<ReadResult> {
  let text: string;
  try {
    text = await withFsRetry(() => readFile(journalPath(home), 'utf8'));
  } catch (error) {
    if (fsErrorCode(error) === 'ENOENT') return { kind: 'none' };
    throw error;
  }
  try {
    return { kind: 'ok', journal: restoreJournalSchema.parse(JSON.parse(text)) };
  } catch {
    return { kind: 'unusable' };
  }
}

// ---- transcripts ----

function below(dir: string, rel: string): string {
  return path.join(dir, ...rel.split('/'));
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    return (await withFsRetry(() => stat(file))).size;
  } catch (error) {
    if (fsErrorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

/** Length up to which restoring `dir` keeps transcript `rel` as it is (0 = not in that backup). */
async function keptLength(dir: string, transcripts: Record<string, number>, rel: string): Promise<number> {
  const saved = transcripts[rel];
  if (saved === undefined) return 0;
  return Math.max(0, saved - ((await sizeOf(below(path.join(dir, TAILS_DIR), rel))) ?? 0));
}

/**
 * Copies the end of every transcript that restoring `restoreDir` cuts or moves away into
 * `<undoDir>\tails\` (complete or not there at all). `undoDir` was made just now: its lengths are the
 * current ones.
 */
export async function saveTranscriptTails(home: string, undoDir: string, restoreDir: string): Promise<void> {
  const undo = await readBackupManifest(undoDir);
  const target = await readBackupManifest(restoreDir);
  const partial = path.join(undoDir, `.partial-${TAILS_DIR}`);
  try {
    await rm(partial, { recursive: true, force: true });
    await mkdir(partial, { recursive: true });
    for (const [rel, bytes] of Object.entries(undo.transcripts)) {
      const start = await keptLength(restoreDir, target.transcripts, rel);
      if (start >= bytes) continue;
      const file = below(partial, rel);
      await mkdir(path.dirname(file), { recursive: true });
      await pipeline(
        createReadStream(below(home, rel), { start, end: bytes - 1 }),
        createWriteStream(file, { flush: true }),
      );
      if ((await sizeOf(file)) !== bytes - start) throw new Error(`${rel} changed while it was saved`);
    }
    await withFsRetry(() => rename(partial, path.join(undoDir, TAILS_DIR)));
  } catch (error) {
    await rm(partial, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
}

/** Puts the saved ends back behind the unchanged beginnings (repeatable). */
async function restoreTails(home: string, dir: string): Promise<Set<string>> {
  const done = new Set<string>();
  const { transcripts } = await readBackupManifest(dir);
  for (const [rel, bytes] of Object.entries(transcripts)) {
    const tail = below(path.join(dir, TAILS_DIR), rel);
    const tailBytes = await sizeOf(tail);
    if (tailBytes === null || tailBytes > bytes) continue;
    const start = bytes - tailBytes;
    const file = below(home, rel);
    // The beginning is gone: a gap must not be filled with zeros.
    if (((await sizeOf(file)) ?? 0) < start) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await (await open(file, 'a')).close();
    await pipeline(createReadStream(tail), createWriteStream(file, { flags: 'r+', start, flush: true }));
    done.add(rel);
  }
  return done;
}

/** `restoreBackup` plus the saved ends of the transcripts; warnings only for what stays incomplete. */
export async function restoreData(home: string, dir: string): Promise<RestoreResult> {
  const result = await restoreBackup(home, dir);
  const complete = await restoreTails(home, dir);
  return { ...result, warnings: result.warnings.filter((warning) => !complete.has(warning.file)) };
}

// ---- the next start ----

export type RestoreResolution =
  | { kind: 'none' }
  /** The data is that of `version` again resp. now; `note` for the user. */
  | { kind: 'undone' | 'completed' | 'discarded'; note: string }
  /** The switch was through; nothing to do. */
  | { kind: 'finished' }
  /** The data may be a mix and could not be repaired now: do not start a server on it. */
  | { kind: 'blocked'; reason: string };

/**
 * Ends an interrupted restore before the version with `buildId` starts on `home` (see the file
 * comment). The caller holds the launch lock and no server runs. Never throws.
 */
export async function resolveRestoreJournal(home: string, buildId: string): Promise<RestoreResolution> {
  try {
    const read = await readRestoreJournal(home);
    if (read.kind === 'none') return { kind: 'none' };
    if (read.kind === 'unusable') {
      const aside = `${journalPath(home)}${UNUSABLE_SUFFIX}`;
      await withFsRetry(() => rename(journalPath(home), aside));
      return { kind: 'discarded', note: `The journal of an interrupted restore is unreadable (${aside}).` };
    }
    const { journal } = read;
    if (
      journal.stage === 'restored' &&
      (await currentFileStamp(journal.installRoot)) !== journal.currentMtimeMs
    ) {
      await clearRestoreJournal(home);
      return { kind: 'finished' };
    }
    const complete = journal.restore !== null && buildId === journal.to.buildId;
    const name = complete && journal.restore !== null ? journal.restore : journal.undo;
    const version = complete ? journal.to : journal.from;
    const dir = path.join(home, BACKUPS_DIR, name);
    try {
      await restoreData(home, dir);
    } catch (error) {
      if (!(error instanceof BackupError)) throw error;
      // The backup itself is gone or broken: waiting would never help.
      await clearRestoreJournal(home);
      return {
        kind: 'discarded',
        note: `An interrupted restore could not be ended, its backup is unusable (${error.message}).`,
      };
    }
    await writeLastBuildId(home, version.buildId);
    await clearRestoreJournal(home);
    return {
      kind: complete ? 'completed' : 'undone',
      note: complete
        ? `An interrupted switch to Parallax ${version.version} was completed: its data is restored.`
        : `An interrupted switch to Parallax ${journal.to.version} was taken back: the data of Parallax ` +
          `${version.version} is restored.`,
    };
  } catch (error) {
    return { kind: 'blocked', reason: toError(error).message };
  }
}
