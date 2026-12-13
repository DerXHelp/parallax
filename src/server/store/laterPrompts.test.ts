import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LATER_PROMPTS_SCHEMA_VERSION, type LaterPrompt, type LaterPromptsFile } from '@shared/model';
import { SAMPLE_IDS, sampleId, sampleTime } from '@shared/samples';
import { makeTempHome } from '../http/testServer';
import { entryDir } from './decisions';
import { createStoreWarnings } from './jsonStore';
import { LATER_PROMPTS_FILE, createLaterPromptStore, laterPromptsPath } from './laterPrompts';

const ENTRY = SAMPLE_IDS.entry;

function samplePrompt(p: Partial<LaterPrompt> = {}): LaterPrompt {
  return {
    id: sampleId('lp'),
    text: 'Run the tests again',
    attachments: [],
    pastes: [],
    sendAt: sampleTime(3600),
    afterReset: false,
    createdAt: sampleTime(),
    held: null,
    error: null,
    ...p,
  };
}

function sampleFile(p: Partial<LaterPromptsFile> = {}): LaterPromptsFile {
  return { schemaVersion: LATER_PROMPTS_SCHEMA_VERSION, prompts: [samplePrompt()], ...p };
}

async function exists(file: string): Promise<boolean> {
  try {
    await readFile(file, 'utf8');
    return true;
  } catch {
    return false;
  }
}

async function writeRaw(home: string, text: string): Promise<string> {
  const file = laterPromptsPath(home, ENTRY);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
  return file;
}

describe('LaterPromptStore (entries/<id>/later-prompts.json, WP-161)', () => {
  it('round trip: save → close → a new store loads the same list (no .bak)', async () => {
    const home = await makeTempHome('later-prompts-');
    const store = createLaterPromptStore({ home, debounceMs: 5 });
    expect(await store.load(ENTRY)).toBeNull();
    const file = sampleFile();
    store.save(ENTRY, file);
    expect(await store.load(ENTRY)).toEqual(file);
    await store.close();

    expect(JSON.parse(await readFile(laterPromptsPath(home, ENTRY), 'utf8'))).toEqual(file);
    expect(await readdir(entryDir(home, ENTRY))).toEqual([LATER_PROMPTS_FILE]);
    const again = createLaterPromptStore({ home });
    expect(await again.load(ENTRY)).toEqual(file);
    expect(await again.load(sampleId('en', 2))).toBeNull();
    await again.close();
  });

  it('a loaded list is a copy (changing it changes nothing stored)', async () => {
    const home = await makeTempHome('later-prompts-');
    const store = createLaterPromptStore({ home, debounceMs: 60_000 });
    store.save(ENTRY, sampleFile());
    const loaded = await store.load(ENTRY);
    loaded?.prompts.pop();
    expect((await store.load(ENTRY))?.prompts).toHaveLength(1);
    await store.close();
  });

  it('save(null) and remove delete the file', async () => {
    const home = await makeTempHome('later-prompts-');
    const store = createLaterPromptStore({ home, debounceMs: 60_000 });
    store.save(ENTRY, sampleFile());
    await store.flush();
    expect(await exists(laterPromptsPath(home, ENTRY))).toBe(true);
    store.save(ENTRY, null);
    await store.flush();
    expect(await exists(laterPromptsPath(home, ENTRY))).toBe(false);
    store.save(ENTRY, sampleFile());
    await store.flush();
    await store.remove(ENTRY);
    expect(await exists(laterPromptsPath(home, ENTRY))).toBe(false);
    expect(await store.load(ENTRY)).toBeNull();
    await store.close();
  });

  it('writes are debounced: only the last of several saves reaches the file; flush writes at once', async () => {
    const home = await makeTempHome('later-prompts-');
    const store = createLaterPromptStore({ home, debounceMs: 60_000 });
    store.save(ENTRY, sampleFile());
    store.save(ENTRY, sampleFile({ prompts: [samplePrompt({ text: 'second' })] }));
    expect(await exists(laterPromptsPath(home, ENTRY))).toBe(false);
    await store.flush();
    const written = JSON.parse(await readFile(laterPromptsPath(home, ENTRY), 'utf8')) as LaterPromptsFile;
    expect(written.prompts[0]?.text).toBe('second');
    await store.close();
  });

  it('a corrupt file goes to quarantine (warning) and counts as no list', async () => {
    const home = await makeTempHome('later-prompts-');
    await writeRaw(home, '{ not json');
    const warnings = createStoreWarnings();
    const store = createLaterPromptStore({ home, warnings });
    expect(await store.load(ENTRY)).toBeNull();
    expect(warnings.list().map((w) => w.error.code)).toEqual(['STORE_CORRUPT_QUARANTINED']);
    const files = await readdir(entryDir(home, ENTRY));
    expect(files.some((f) => f.startsWith(`${LATER_PROMPTS_FILE}.corrupt-`))).toBe(true);
    await store.close();
  });

  it('a file that breaks the schema goes to quarantine too', async () => {
    const home = await makeTempHome('later-prompts-');
    await writeRaw(home, JSON.stringify({ ...sampleFile(), prompts: [{ ...samplePrompt(), id: 'nope' }] }));
    const warnings = createStoreWarnings();
    const store = createLaterPromptStore({ home, warnings });
    expect(await store.load(ENTRY)).toBeNull();
    expect(warnings.list().map((w) => w.error.code)).toEqual(['STORE_CORRUPT_QUARANTINED']);
    await store.close();
  });

  it('a newer schema version stays untouched (no write, no delete, STORE_VERSION_TOO_NEW)', async () => {
    const home = await makeTempHome('later-prompts-');
    const text = JSON.stringify({ ...sampleFile(), schemaVersion: LATER_PROMPTS_SCHEMA_VERSION + 1 });
    const file = await writeRaw(home, text);
    const warnings = createStoreWarnings();
    const store = createLaterPromptStore({ home, warnings, debounceMs: 1 });
    expect(await store.load(ENTRY)).toBeNull();
    store.save(ENTRY, sampleFile());
    await store.flush();
    await store.remove(ENTRY);
    expect(await readFile(file, 'utf8')).toBe(text);
    expect(warnings.list().map((w) => w.error.code)).toContain('STORE_VERSION_TOO_NEW');
    await store.close();
  });

  it('refuses an invalid list (zod) and ignores saves after close', async () => {
    const home = await makeTempHome('later-prompts-');
    const store = createLaterPromptStore({ home, debounceMs: 1 });
    const six = Array.from({ length: 6 }, (_, i) => samplePrompt({ id: sampleId('lp', i + 1) }));
    expect(() => {
      store.save(ENTRY, sampleFile({ prompts: six }));
    }).toThrow();
    await store.close();
    store.save(ENTRY, sampleFile());
    await store.flush();
    expect(await exists(laterPromptsPath(home, ENTRY))).toBe(false);
  });
});
