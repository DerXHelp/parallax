import path from 'node:path';
import type { EntryId } from '@shared/common';
import { LATER_PROMPTS_SCHEMA_VERSION, laterPromptsFileSchema, type LaterPromptsFile } from '@shared/model';
import { entryDir } from './decisions';
import { ENTRY_FILE_DEBOUNCE_MS, createEntryFileStore, type EntryFileOptions } from './entryFile';

/**
 * WP-161 (§3.2): the messages of an entry scheduled for later ("Send later"),
 * `entries/<entryId>/later-prompts.json` (`laterPromptsFileSchema`, `schemaVersion` 1); `save(id, null)`
 * deletes the file. Writing, quarantine, newer versions and unreadable files: entryFile.ts.
 *
 * Before a message is handed to the CLI the engine removes it and waits for `flush()` (never sent twice,
 * `sessions/laterPrompts.ts`). The cache `Entry.laterPromptAt`/`laterPromptsHeld` decides whether the file
 * is read at start.
 *
 * Composition (WP-161i): `createLaterPromptStore({home, warnings})`, opened with the other stores, passed to
 * the engine as `stores.laterPrompts`; `close()` (flush, then ignore saves) with the store shutdown.
 */
export const LATER_PROMPTS_FILE = 'later-prompts.json';
/** Max delay between `save()` and the write. */
export const LATER_PROMPTS_DEBOUNCE_MS = ENTRY_FILE_DEBOUNCE_MS;

/** `PARALLAX_HOME/entries/<entryId>/later-prompts.json` (the id is validated by `entryDir`). */
export function laterPromptsPath(home: string, entryId: EntryId): string {
  return path.join(entryDir(home, entryId), LATER_PROMPTS_FILE);
}

/** What the engine needs of the store (`EngineStores.laterPrompts`). */
export interface LaterPromptStore {
  /** null = no list (also for a missing, quarantined or newer file). */
  load(entryId: EntryId): Promise<LaterPromptsFile | null>;
  /** Debounced atomic write; null deletes the file. Throws on an invalid value (zod). */
  save(entryId: EntryId, file: LaterPromptsFile | null): void;
  /** Entry removed: delete the file now. */
  remove(entryId: EntryId): Promise<void>;
  flush(): Promise<void>;
}

export type LaterPromptStoreOptions = EntryFileOptions;

export interface FileLaterPromptStore extends LaterPromptStore {
  /** Writes pending lists, then ignores further saves. */
  close(): Promise<void>;
}

export function createLaterPromptStore(options: LaterPromptStoreOptions): FileLaterPromptStore {
  const store = createEntryFileStore<LaterPromptsFile, LaterPromptsFile | null>(
    {
      file: LATER_PROMPTS_FILE,
      path: laterPromptsPath,
      module: 'later-prompts',
      label: 'later prompts',
      schemaVersion: LATER_PROMPTS_SCHEMA_VERSION,
      schema: laterPromptsFileSchema,
      empty: null,
      fromFile: (file) => file,
      toFile: (file) => file,
    },
    options,
  );
  return {
    ...store,
    save(entryId, file) {
      store.save(entryId, () => (file === null ? null : laterPromptsFileSchema.parse(structuredClone(file))));
    },
  };
}
