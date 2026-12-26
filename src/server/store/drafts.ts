import path from 'node:path';
import type { EntryId } from '@shared/common';
import {
  DRAFT_SCHEMA_VERSION,
  draftFileSchema,
  draftSchema,
  type Draft,
  type DraftFile,
} from '@shared/model';
import type { DraftStore } from '../sync/ports';
import { entryDir } from './decisions';
import { ENTRY_FILE_DEBOUNCE_MS, createEntryFileStore, type EntryFileOptions } from './entryFile';

/**
 * WP-77 (ADR-210): the synchronized composer draft per entry, `entries/<entryId>/draft.json`
 * (`draftFileSchema`, `schemaVersion` 1); `save(id, null)` deletes the file. Writing, quarantine, newer
 * versions and unreadable files: entryFile.ts.
 */
export const DRAFT_FILE = 'draft.json';
/** Max delay between `save()` and the write. */
export const DRAFT_DEBOUNCE_MS = ENTRY_FILE_DEBOUNCE_MS;

/** `PARALLAX_HOME/entries/<entryId>/draft.json` (the id is validated by `entryDir`). */
export function draftPath(home: string, entryId: EntryId): string {
  return path.join(entryDir(home, entryId), DRAFT_FILE);
}

export type DraftStoreOptions = EntryFileOptions;

export interface FileDraftStore extends DraftStore {
  /** Writes pending drafts, then ignores further saves. */
  close(): Promise<void>;
}

export function createDraftStore(options: DraftStoreOptions): FileDraftStore {
  const store = createEntryFileStore<DraftFile, Draft | null>(
    {
      file: DRAFT_FILE,
      path: draftPath,
      module: 'drafts',
      label: 'draft',
      schemaVersion: DRAFT_SCHEMA_VERSION,
      schema: draftFileSchema,
      empty: null,
      fromFile: (file) => file.draft,
      toFile: (draft) => (draft === null ? null : { schemaVersion: DRAFT_SCHEMA_VERSION, draft }),
    },
    options,
  );
  return {
    ...store,
    save(entryId, draft) {
      store.save(entryId, () => (draft === null ? null : draftSchema.parse(draft)));
    },
  };
}
