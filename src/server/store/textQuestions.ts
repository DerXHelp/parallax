import path from 'node:path';
import type { EntryId } from '@shared/common';
import {
  TEXT_QUESTIONS_SCHEMA_VERSION,
  textQuestionsFileSchema,
  type TextQuestionsFile,
} from '@shared/text-questions';
import { entryDir } from './decisions';
import { ENTRY_FILE_DEBOUNCE_MS, createEntryFileStore, type EntryFileOptions } from './entryFile';

/**
 * WP-159 (ADR-311): the "questions in text" of an entry's current window,
 * `entries/<entryId>/text-questions.json` (`textQuestionsFileSchema`, `schemaVersion` 1); `save(id, null)`
 * deletes the file. Writing, quarantine, newer versions and unreadable files: entryFile.ts. Whether the
 * list still belongs to the entry's conversation decides the tracker
 * (`sessions/textQuestions/tracker.ts`: another `conversationId` → empty).
 *
 * Composition (WP-159i): `createTextQuestionStore({home, warnings})`, opened with the other stores,
 * passed to the engine as `stores.textQuestions`; `close()` (flush, then ignore saves) with the store
 * shutdown.
 */
export const TEXT_QUESTIONS_FILE = 'text-questions.json';
/** Max delay between `save()` and the write. */
export const TEXT_QUESTIONS_DEBOUNCE_MS = ENTRY_FILE_DEBOUNCE_MS;

/** `PARALLAX_HOME/entries/<entryId>/text-questions.json` (the id is validated by `entryDir`). */
export function textQuestionsPath(home: string, entryId: EntryId): string {
  return path.join(entryDir(home, entryId), TEXT_QUESTIONS_FILE);
}

/** What the engine needs of the store (`EngineStores.textQuestions`). */
export interface TextQuestionStore {
  /** null = no list (also for a missing, quarantined or newer file). */
  load(entryId: EntryId): Promise<TextQuestionsFile | null>;
  /** Debounced atomic write; null deletes the file. Throws on an invalid value (zod). */
  save(entryId: EntryId, file: TextQuestionsFile | null): void;
  /** Entry removed: delete the file now. */
  remove(entryId: EntryId): Promise<void>;
  flush(): Promise<void>;
}

export type TextQuestionStoreOptions = EntryFileOptions;

export interface FileTextQuestionStore extends TextQuestionStore {
  /** Writes pending lists, then ignores further saves. */
  close(): Promise<void>;
}

export function createTextQuestionStore(options: TextQuestionStoreOptions): FileTextQuestionStore {
  const store = createEntryFileStore<TextQuestionsFile, TextQuestionsFile | null>(
    {
      file: TEXT_QUESTIONS_FILE,
      path: textQuestionsPath,
      module: 'text-questions',
      label: 'text questions',
      schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
      schema: textQuestionsFileSchema,
      empty: null,
      fromFile: (file) => file,
      toFile: (file) => file,
    },
    options,
  );
  return {
    ...store,
    save(entryId, file) {
      store.save(entryId, () =>
        file === null ? null : textQuestionsFileSchema.parse(structuredClone(file)),
      );
    },
  };
}
