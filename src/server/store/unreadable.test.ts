/**
 * WP-167: a read error is not an empty file. The four stores with one file per session (drafts, review
 * comments, messages scheduled for later, questions in text) reject `load()` while the file cannot be
 * read, keep a saved value until it could be read and never write over an unread file.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LATER_PROMPTS_SCHEMA_VERSION, type LaterPromptsFile } from '@shared/model';
import {
  SAMPLE_IDS,
  sampleDraft,
  sampleId,
  sampleReviewComment,
  sampleTextQuestion,
  sampleTime,
} from '@shared/samples';
import { TEXT_QUESTIONS_SCHEMA_VERSION, type TextQuestionsFile } from '@shared/text-questions';
import { makeTempHome } from '../http/testServer';
import { nodeFsOps, type FsOps } from '../lib/fs';
import { createDraftStore, draftPath } from './drafts';
import { createStoreWarnings, type StoreWarningSink } from './jsonStore';
import { createLaterPromptStore, laterPromptsPath } from './laterPrompts';
import { createReviewStore, reviewPath } from './review';
import { createTextQuestionStore, textQuestionsPath } from './textQuestions';

const ENTRY = SAMPLE_IDS.entry;

interface CaseOptions {
  home: string;
  fs?: FsOps;
  warnings?: StoreWarningSink;
  debounceMs?: number;
  readRetryMs?: number;
  retryDelaysMs?: readonly number[];
}

interface CaseStore {
  load(): Promise<unknown>;
  save(n: number): void;
  remove(): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

interface Case {
  name: string;
  file(home: string): string;
  open(options: CaseOptions): CaseStore;
}

const later = (n: number): LaterPromptsFile => ({
  schemaVersion: LATER_PROMPTS_SCHEMA_VERSION,
  prompts: [
    {
      id: sampleId('lp', n),
      text: `value ${String(n)}`,
      attachments: [],
      pastes: [],
      sendAt: sampleTime(3600),
      afterReset: false,
      createdAt: sampleTime(),
      held: null,
      error: null,
    },
  ],
});
const questions = (n: number): TextQuestionsFile => ({
  schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
  conversationId: SAMPLE_IDS.conversation,
  afterOrder: n,
  nextNumber: 2,
  questions: [sampleTextQuestion({ text: `value ${String(n)}` })],
});

function bind<V>(
  store: {
    load(id: typeof ENTRY): Promise<unknown>;
    save(id: typeof ENTRY, value: V): void;
    remove(id: typeof ENTRY): Promise<void>;
    flush(): Promise<void>;
    close(): Promise<void>;
  },
  value: (n: number) => V,
): CaseStore {
  return {
    load: () => store.load(ENTRY),
    save: (n) => {
      store.save(ENTRY, value(n));
    },
    remove: () => store.remove(ENTRY),
    flush: () => store.flush(),
    close: () => store.close(),
  };
}

const CASES: Case[] = [
  {
    name: 'drafts',
    file: (home) => draftPath(home, ENTRY),
    open: (o) => bind(createDraftStore(o), (n) => sampleDraft({ text: `value ${String(n)}`, rev: n })),
  },
  {
    name: 'review',
    file: (home) => reviewPath(home, ENTRY),
    open: (o) =>
      bind(createReviewStore(o), (n) => [
        sampleReviewComment({ id: sampleId('rc', n), text: `value ${String(n)}` }),
      ]),
  },
  {
    name: 'later prompts',
    file: (home) => laterPromptsPath(home, ENTRY),
    open: (o) => bind(createLaterPromptStore(o), later),
  },
  {
    name: 'text questions',
    file: (home) => textQuestionsPath(home, ENTRY),
    open: (o) => bind(createTextQuestionStore(o), questions),
  },
];

/** `readFile` fails with EACCES while `locked`. */
function lockedFs(): FsOps & { locked: boolean } {
  const fs = {
    ...nodeFsOps,
    locked: true,
    readFile: (file: string): Promise<string> =>
      fs.locked
        ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
        : nodeFsOps.readFile(file),
  };
  return fs;
}

async function seeded(c: Case): Promise<{ home: string; file: string; text: string }> {
  const home = await makeTempHome('unreadable-');
  const store = c.open({ home });
  store.save(1);
  await store.close();
  const file = c.file(home);
  return { home, file, text: await readFile(file, 'utf8') };
}

describe.each(CASES)('unreadable file: $name (WP-167)', (c) => {
  it('load rejects (not "empty") and reads again once the file is readable', async () => {
    const { home } = await seeded(c);
    const fs = lockedFs();
    const store = c.open({ home, fs, retryDelaysMs: [1] });
    await expect(store.load()).rejects.toMatchObject({ code: 'EACCES' });
    fs.locked = false;
    expect(JSON.stringify(await store.load())).toContain('value 1');
    await store.close();
  });

  it('a value waits: nothing is written over the unread file; one warning; written once it was read', async () => {
    const { home, file, text } = await seeded(c);
    const fs = lockedFs();
    const warnings = createStoreWarnings();
    const store = c.open({ home, fs, warnings, retryDelaysMs: [1], debounceMs: 1, readRetryMs: 5 });
    store.save(2);
    await store.flush();
    await store.flush();
    expect(await readFile(file, 'utf8')).toBe(text);
    expect(warnings.list().map((w) => w.error.code)).toEqual(['STORE_WRITE_FAILED']);
    fs.locked = false;
    // Without another save: the store tries again by itself.
    await vi.waitFor(
      async () => {
        expect(await readFile(file, 'utf8')).toContain('value 2');
      },
      { timeout: 5_000 },
    );
    await store.close();
  });

  it('a file of a newer version that was unreadable at first stays untouched', async () => {
    const home = await makeTempHome('unreadable-');
    const file = c.file(home);
    await mkdir(path.dirname(file), { recursive: true });
    const text = JSON.stringify({ schemaVersion: 99 });
    await writeFile(file, text, 'utf8');
    const fs = lockedFs();
    const store = c.open({ home, fs, retryDelaysMs: [1], debounceMs: 60_000 });
    await expect(store.load()).rejects.toThrow('EACCES');
    store.save(2);
    fs.locked = false;
    await store.close();
    expect(await readFile(file, 'utf8')).toBe(text);
  });

  it('removing the session deletes the file, also an unreadable one', async () => {
    const { home, file } = await seeded(c);
    const store = c.open({ home, fs: lockedFs(), retryDelaysMs: [1] });
    await store.remove();
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await store.close();
  });
});
