import { mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempHome } from '../http/testServer';
import { writeCurrent } from '../install/layout';
import { BACKUP_MANIFEST, createBackup, readLastBuildId, writeLastBuildId } from '../store/backup';
import { backupBeforeStart } from './backupStep';
import {
  RESTORE_JOURNAL_FILE,
  currentFileStamp,
  resolveRestoreJournal,
  restoreData,
  restoreJournalSchema,
  saveTranscriptTails,
  writeRestoreJournal,
  type RestoreJournal,
} from './restoreJournal';

const NEW = { version: '1.1.0', buildId: '1.1.0+new' };
const OLD = { version: '1.0.0', buildId: '1.0.0+old' };
const ENTRY = 'entries/en_one';
const OLD_LINE = '{"old":1}\n';
const NEW_LINE = '{"new":1}\n';

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

interface World {
  home: string;
  root: string;
  undoDir: string;
  restoreDir: string;
  journal: RestoreJournal;
  read(rel: string): Promise<string | null>;
}

/** Data of 1.0.0, its backup, then what 1.1.0 wrote since; 1.1.0 is current and wants to go back. */
async function world(): Promise<World> {
  const base = await makeTempHome('wp167-journal-');
  temps.push(base);
  const home = path.join(base, 'home');
  const root = path.join(base, 'root');
  const put = async (rel: string, text: string): Promise<void> => {
    const file = path.join(home, ...rel.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  await put('settings.json', 'old settings');
  await put(`${ENTRY}/decisions.json`, 'old decisions');
  await put(`${ENTRY}/cv_one.transcript.jsonl`, OLD_LINE);
  const older = await createBackup(home, { from: OLD.buildId, to: NEW.buildId, now: new Date(0) });
  await put('settings.json', 'new settings');
  await put(`${ENTRY}/decisions.json`, 'new decisions');
  await put(`${ENTRY}/cv_one.transcript.jsonl`, OLD_LINE + NEW_LINE);
  await put('entries/en_two/cv_two.transcript.jsonl', NEW_LINE);
  await writeCurrent(root, { schemaVersion: 1, version: NEW.version, previous: OLD.version });
  await writeLastBuildId(home, NEW.buildId);
  const undo = await createBackup(home, { from: NEW.buildId, to: OLD.buildId });
  return {
    home,
    root,
    undoDir: undo.dir,
    restoreDir: older.dir,
    journal: {
      schemaVersion: 1,
      at: '2026-12-25T10:00:00.000Z',
      stage: 'restoring',
      from: NEW,
      to: OLD,
      undo: path.basename(undo.dir),
      restore: path.basename(older.dir),
      installRoot: root,
      currentMtimeMs: await currentFileStamp(root),
    },
    read: (rel) => readFile(path.join(home, ...rel.split('/')), 'utf8').catch(() => null),
  };
}

const state = async (w: World) => ({
  settings: await w.read('settings.json'),
  decisions: await w.read(`${ENTRY}/decisions.json`),
  one: await w.read(`${ENTRY}/cv_one.transcript.jsonl`),
  two: await w.read('entries/en_two/cv_two.transcript.jsonl'),
  last: await readLastBuildId(w.home),
  journal: (await w.read(RESTORE_JOURNAL_FILE)) !== null,
});
const BEFORE = {
  settings: 'new settings',
  decisions: 'new decisions',
  one: OLD_LINE + NEW_LINE,
  two: NEW_LINE,
  last: NEW.buildId,
  journal: false,
};
const AFTER = {
  settings: 'old settings',
  decisions: 'old decisions',
  one: OLD_LINE,
  two: null,
  last: OLD.buildId,
  journal: false,
};

/** Steps of the orchestrator up to a crash in the middle of the restore. */
async function crashWhileRestoring(w: World): Promise<void> {
  await saveTranscriptTails(w.home, w.undoDir, w.restoreDir);
  await writeRestoreJournal(w.home, w.journal);
  await writeFile(path.join(w.home, 'settings.json'), 'old settings');
  await writeFile(path.join(w.home, ENTRY, 'cv_one.transcript.jsonl'), OLD_LINE);
}

describe('restore journal (WP-167)', () => {
  it('a crash in the middle: the version from before gets all of its data back, transcripts too', async () => {
    const w = await world();
    await crashWhileRestoring(w);
    const step = await backupBeforeStart(w.home, NEW.buildId);
    expect(step).toMatchObject({ kind: 'unchanged', note: expect.stringMatching(/taken back/) as string });
    expect(await state(w)).toEqual(BEFORE);
  });

  it('the same crash, but the target starts: its restore is completed', async () => {
    const w = await world();
    await crashWhileRestoring(w);
    expect((await resolveRestoreJournal(w.home, OLD.buildId)).kind).toBe('completed');
    expect(await state(w)).toEqual(AFTER);
  });

  it('a backup that cannot be read right now blocks the start and keeps the journal', async () => {
    const w = await world();
    await crashWhileRestoring(w);
    const manifest = path.join(w.undoDir, BACKUP_MANIFEST);
    const text = await readFile(manifest, 'utf8');
    // A folder in its place: a read error that is not "missing".
    await rm(manifest);
    await mkdir(manifest);
    expect((await resolveRestoreJournal(w.home, NEW.buildId)).kind).toBe('blocked');
    expect((await state(w)).journal).toBe(true);
    // Readable again: the next start ends the restore.
    await rm(manifest, { recursive: true });
    await writeFile(manifest, text);
    expect((await resolveRestoreJournal(w.home, NEW.buildId)).kind).toBe('undone');
    expect(await state(w)).toEqual(BEFORE);
  });

  it('restored, but current.json was never switched: taken back', async () => {
    const w = await world();
    await saveTranscriptTails(w.home, w.undoDir, w.restoreDir);
    await restoreData(w.home, w.restoreDir);
    await writeLastBuildId(w.home, OLD.buildId);
    await writeRestoreJournal(w.home, { ...w.journal, stage: 'restored' });
    expect(await state(w)).toEqual({ ...AFTER, journal: true });
    expect((await resolveRestoreJournal(w.home, NEW.buildId)).kind).toBe('undone');
    expect(await state(w)).toEqual(BEFORE);
  });

  it('a journal left behind by an older version after the switch never touches the data', async () => {
    const w = await world();
    await writeRestoreJournal(w.home, { ...w.journal, stage: 'restored' });
    await writeCurrent(w.root, { schemaVersion: 1, version: OLD.version, previous: NEW.version });
    // Back on the newer version much later: current.json names it again, but it was written since.
    await writeCurrent(w.root, { schemaVersion: 1, version: NEW.version, previous: OLD.version });
    await utimes(path.join(w.root, 'current.json'), new Date(), new Date(Date.now() + 5_000));
    await writeFile(path.join(w.home, 'settings.json'), 'latest settings');
    expect((await resolveRestoreJournal(w.home, NEW.buildId)).kind).toBe('finished');
    expect(await state(w)).toEqual({ ...BEFORE, settings: 'latest settings' });
  });

  it('a data folder that cannot be repaired blocks the start; an unreadable journal does not', async () => {
    const w = await world();
    await crashWhileRestoring(w);
    // A folder in the place of a store file: neither replaced nor silently skipped.
    await rm(path.join(w.home, 'settings.json'));
    await mkdir(path.join(w.home, 'settings.json', 'x'), { recursive: true });
    expect((await backupBeforeStart(w.home, NEW.buildId)).kind).toBe('blocked');
    expect((await state(w)).journal).toBe(true);
    await rm(path.join(w.home, 'settings.json'), { recursive: true });
    expect((await resolveRestoreJournal(w.home, NEW.buildId)).kind).toBe('undone');
    expect(await state(w)).toEqual(BEFORE);

    await writeFile(path.join(w.home, RESTORE_JOURNAL_FILE), '{"schemaVersion":');
    expect((await resolveRestoreJournal(w.home, NEW.buildId)).kind).toBe('discarded');
    expect(await readdir(w.home)).toContain(`${RESTORE_JOURNAL_FILE}.unusable`);
    expect(await state(w)).toEqual(BEFORE);
  });

  it('names backups only by a folder name below backups', async () => {
    const { journal } = await world();
    for (const undo of ['..', '.', '', '../x', 'a\\b', 'C:x', '.partial-x']) {
      expect(restoreJournalSchema.safeParse({ ...journal, undo }).success).toBe(false);
    }
    expect(restoreJournalSchema.safeParse(journal).success).toBe(true);
  });
});
