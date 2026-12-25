import type * as FsPromises from 'node:fs/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { makeTempHome } from '../http/testServer';
import { BackupError, createBackup, restoreBackup } from './backup';

const locked = vi.hoisted(() => ({ path: '' }));

/** `lstat` of one path fails like a file another program (virus scanner …) holds. */
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>();
  const lstat = (file: string) =>
    file === locked.path
      ? Promise.reject(Object.assign(new Error('EBUSY: locked'), { code: 'EBUSY' }))
      : real.lstat(file);
  return { ...real, lstat };
});

it('WP-167: a saved file that is locked right now is not "missing" – EBUSY goes through', async () => {
  const home = path.join(await makeTempHome('backup-'), 'home');
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, 'settings.json'), 'old');
  const { dir } = await createBackup(home, { from: null, to: '1.0.0' });
  await writeFile(path.join(home, 'settings.json'), 'new');
  locked.path = path.join(dir, 'settings.json');
  const error = await restoreBackup(home, dir).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: 'EBUSY' });
  expect(error).not.toBeInstanceOf(BackupError);
  expect(await readFile(path.join(home, 'settings.json'), 'utf8')).toBe('new');
});
