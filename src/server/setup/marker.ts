/**
 * WP-146 (ADR-299): `PARALLAX_HOME/setup.json` – the data folder was set up by `parallax setup`. Only a
 * run that finished writes it; without `--force` a later run changes nothing. A damaged marker counts as
 * missing (logged): the next run applies the file again, which only joins the same entries once more.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from 'pino';
import { setupMarkerFileSchema, type SetupMarkerFile } from '@shared/setup';
import { writeFileAtomic } from '../lib/fs';
import { logger as rootLogger } from '../lib/logger';
import { fsErrorCode } from '../lib/paths';

export const SETUP_MARKER_FILE = 'setup.json';

export function setupMarkerPath(home: string): string {
  return path.join(home, SETUP_MARKER_FILE);
}

/** The marker, or null when this data folder was not set up (or the marker is damaged). */
export async function readSetupMarker(
  home: string,
  log: Logger = rootLogger,
): Promise<SetupMarkerFile | null> {
  const file = setupMarkerPath(home);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (fsErrorCode(error) === 'ENOENT') return null;
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const parsed = setupMarkerFileSchema.safeParse(raw);
  if (!parsed.success) {
    log.warn({ file }, 'setup marker damaged - treated as not set up');
    return null;
  }
  return parsed.data;
}

export async function writeSetupMarker(home: string, marker: SetupMarkerFile): Promise<void> {
  const text = `${JSON.stringify(setupMarkerFileSchema.parse(marker), null, 2)}\n`;
  await writeFileAtomic(setupMarkerPath(home), text);
}
