import path from 'node:path';
import type { EntryId } from '@shared/common';
import {
  REVIEW_SCHEMA_VERSION,
  reviewCommentsSchema,
  reviewFileSchema,
  type ReviewComment,
  type ReviewFile,
} from '@shared/model';
import type { ReviewStore } from '../sync/ports';
import { entryDir } from './decisions';
import { ENTRY_FILE_DEBOUNCE_MS, createEntryFileStore, type EntryFileOptions } from './entryFile';

/**
 * WP-111 (ADR-254): the review comments of an entry, `entries/<entryId>/review.json`
 * (`reviewFileSchema`, `schemaVersion` 1); `save(id, [])` deletes the file. Writing, quarantine, newer
 * versions and unreadable files: entryFile.ts. Lists are copies (the caller never shares an array with
 * the store).
 *
 * Composition (WP-117): `createReviewStore({home, warnings})`, opened with the other stores, passed
 * to the engine as `stores.review`; `close()` (flush, then ignore saves) with the store shutdown.
 */
export const REVIEW_FILE = 'review.json';
/** Max delay between `save()` and the write. */
export const REVIEW_DEBOUNCE_MS = ENTRY_FILE_DEBOUNCE_MS;

/** `PARALLAX_HOME/entries/<entryId>/review.json` (the id is validated by `entryDir`). */
export function reviewPath(home: string, entryId: EntryId): string {
  return path.join(entryDir(home, entryId), REVIEW_FILE);
}

export type ReviewStoreOptions = EntryFileOptions;

export interface FileReviewStore extends ReviewStore {
  /** Writes pending lists, then ignores further saves. */
  close(): Promise<void>;
}

export function createReviewStore(options: ReviewStoreOptions): FileReviewStore {
  const store = createEntryFileStore<ReviewFile, ReviewComment[]>(
    {
      file: REVIEW_FILE,
      path: reviewPath,
      module: 'review',
      label: 'review',
      schemaVersion: REVIEW_SCHEMA_VERSION,
      schema: reviewFileSchema,
      empty: [],
      fromFile: (file) => file.comments,
      toFile: (comments) =>
        comments.length === 0 ? null : { schemaVersion: REVIEW_SCHEMA_VERSION, comments },
    },
    options,
  );
  return {
    ...store,
    save(entryId, comments) {
      store.save(entryId, () => reviewCommentsSchema.parse(structuredClone([...comments])));
    },
  };
}
