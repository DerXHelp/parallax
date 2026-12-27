import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS, type ConversationId } from '@shared/common';
import {
  SESSION_FILES_SCHEMA_VERSION,
  sessionFilesFileSchema,
  type ToolCallItem,
  type TranscriptItem,
} from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS, windowsPathKey } from '@shared/paths';
import type { SessionOp } from '@shared/protocol';
import {
  SAMPLE_IDS,
  sampleId,
  sampleItems,
  sampleSessionFile,
  sampleSystemItems,
  sampleTime,
} from '@shared/samples';
import { makeTempHome } from '../http/testServer';
import { entryDir } from '../store/decisions';
import type { TranscriptStore } from '../sync/ports';
import {
  SESSION_FILES_FILE,
  createSessionIndex as createHostSessionIndex,
  isTaskOutputFile as isTaskOutputFileWith,
  recordsOfItem as recordsOfItemWith,
  type SessionIndexDeps,
} from './sessionIndex';
import { entryLookup, fakeTranscripts } from './testing';

// The Windows samples below are checked with the Windows rules on every host (WP-103).
const recordsOfItem = (item: TranscriptItem) => recordsOfItemWith(item, WIN32_PATHS);
const isTaskOutputFile = (file: string, taskId: string) => isTaskOutputFileWith(file, taskId, WIN32_PATHS);
const createSessionIndex = (deps: SessionIndexDeps) =>
  createHostSessionIndex({ rules: WIN32_PATHS, ...deps });

const ENTRY = SAMPLE_IDS.entry;
const CONV = SAMPLE_IDS.conversation;
const CONV2: ConversationId = sampleId('cv', 2);

let toolSeq = 0;
function tool(toolName: string, input: ToolCallItem['input'], p: Partial<ToolCallItem> = {}): ToolCallItem {
  toolSeq += 1;
  const id = `toolu_${String(toolSeq).padStart(6, '0')}`;
  return sampleItems.toolCall({ id: `msg:${id}`, toolUseId: id, toolName, input, order: toolSeq, ...p });
}

const upsert = (item: TranscriptItem): SessionOp => ({ op: 'item.upsert', item });

type TranscriptPage = Awaited<ReturnType<TranscriptStore['readTail']>>;

async function setup(
  transcripts: Record<string, TranscriptItem[]> = {},
  conversationIds: ConversationId[] = [CONV],
) {
  const home = await makeTempHome('files-index-');
  const store = fakeTranscripts(transcripts);
  const entries = entryLookup({
    [ENTRY]: { cwd: 'D:\\work\\sample', additionalDirectories: [], conversationIds },
  });
  const index = createSessionIndex({ home, entries, transcripts: store, debounceMs: 60_000 });
  return { home, store, entries, index };
}

describe('recordsOfItem (ADR-145)', () => {
  it.each([
    ['Read', { file_path: 'D:\\work\\a.ts' }, 'read'],
    ['Write', { file_path: 'D:\\work\\a.ts', content: 'x' }, 'written'],
    ['Edit', { file_path: 'D:\\work\\a.ts', old_string: 'a', new_string: 'b' }, 'edited'],
    ['MultiEdit', { file_path: 'D:\\work\\a.ts', edits: [] }, 'edited'],
    ['NotebookEdit', { notebook_path: 'D:\\work\\a.ipynb', new_source: '' }, 'edited'],
    ['ExitPlanMode', { plan: '# Plan', planFilePath: 'C:\\Users\\u\\.claude\\plans\\p.md' }, 'plan'],
  ])('%s → %s', (toolName, input, op) => {
    const records = recordsOfItem(tool(toolName, input));
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ op });
  });

  it.each([
    ['a running call', tool('Read', { file_path: 'D:\\work\\a.ts' }, { status: 'running' })],
    ['a relative path', tool('Read', { file_path: 'src\\a.ts' })],
    ['a UNC path', tool('Read', { file_path: '\\\\host\\share\\a.ts' })],
    ['a device path', tool('Write', { file_path: '\\\\?\\C:\\a.ts' })],
    ['an over-long path', tool('Read', { file_path: `C:\\${'a'.repeat(LIMITS.pathChars)}` })],
    ['a wrong input type', tool('Read', { file_path: 42 })],
    ['Grep (on purpose not)', tool('Grep', { pattern: 'x', path: 'D:\\work' })],
    ['Bash', tool('Bash', { command: 'type D:\\work\\a.ts' })],
  ])('nothing for %s', (_name, item) => {
    expect(recordsOfItem(item)).toEqual([]);
  });

  it('task.outputFile → output (any status), also from task_notification; subagent items count', () => {
    const task = sampleSystemItems.task_notification().task;
    const running = tool('Task', { prompt: 'x' }, { status: 'running', task });
    expect(recordsOfItem(running)).toEqual([
      expect.objectContaining({ op: 'output', path: task.outputFile, toolUseId: running.toolUseId }),
    ]);
    expect(recordsOfItem(sampleSystemItems.task_notification())).toEqual([
      expect.objectContaining({ op: 'output', path: task.outputFile, toolUseId: null }),
    ]);
    const sub = tool('Read', { file_path: 'D:\\work\\b.ts' }, { parentToolUseId: 'toolu_parent' });
    expect(recordsOfItem(sub)).toEqual([expect.objectContaining({ op: 'read' })]);
  });

  // ADR-152 / R5 probe P1: `output` only in the shape of CLI task data (`…\tasks\<taskId>.output`).
  it.each([
    [
      'a file outside any tasks folder (R5 probe P1)',
      'C:\\Users\\user\\AppData\\Local\\Temp\\r5-p1\\outside\\secret.txt',
    ],
    ['another task id', 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_02.output'],
    ['another extension', 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_01.txt'],
    ['not directly in tasks', 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\x\\task_01.output'],
    ['a project file named like it', 'D:\\work\\sample\\task_01.output'],
  ])('no output entry for %s', (_name, outputFile) => {
    const base = sampleSystemItems.task_notification();
    const task = { ...base.task, outputFile };
    expect(recordsOfItem({ ...base, task })).toEqual([]);
    expect(recordsOfItem(tool('Agent', { prompt: 'x' }, { status: 'running', task }))).toEqual([]);
  });

  it('isTaskOutputFile: the real CLI and fake shapes, case-insensitive; a task id never spans folders', () => {
    const cli =
      'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\01b562800deacd10\\f406f5df-fee1-4f18-8d56-528330faa035\\tasks\\a09720160328a4872.output';
    expect(isTaskOutputFile(cli, 'a09720160328a4872')).toBe(true);
    expect(isTaskOutputFile('D:\\home\\fake-files\\s1\\tasks\\task_fake_7.output', 'task_fake_7')).toBe(true);
    expect(
      isTaskOutputFile('c:/users/user/appdata/local/temp/claude/TASKS/B575Z58QD.OUTPUT', 'b575z58qd'),
    ).toBe(true);
    expect(isTaskOutputFile('C:\\x\\tasks\\..\\secret.output', '..\\secret')).toBe(false);
    expect(isTaskOutputFile('C:\\x\\secret.output', 'x\\secret')).toBe(false);
  });

  it('POSIX (WP-103): the same shapes with /, case-sensitive; only absolute safe paths count', () => {
    const cli =
      '/tmp/claude-1000/-home-u-work/f406f5df-fee1-4f18-8d56-528330faa035/tasks/a09720160328a4872.output';
    expect(isTaskOutputFileWith(cli, 'a09720160328a4872', POSIX_PATHS)).toBe(true);
    expect(isTaskOutputFileWith('/tmp/x/TASKS/b575.output', 'b575', POSIX_PATHS)).toBe(false);
    expect(isTaskOutputFileWith('/tmp/x/tasks/B575.output', 'b575', POSIX_PATHS)).toBe(false);
    expect(isTaskOutputFileWith('/tmp/x/secret.output', 'x/secret', POSIX_PATHS)).toBe(false);
    expect(recordsOfItemWith(tool('Read', { file_path: '/home/u/work/a.ts' }), POSIX_PATHS)).toEqual([
      expect.objectContaining({ op: 'read', path: '/home/u/work/a.ts' }),
    ]);
    for (const file of ['src/a.ts', 'D:\\work\\a.ts', '/proc/self/environ', '/home/u/../etc/passwd']) {
      expect(recordsOfItemWith(tool('Read', { file_path: file }), POSIX_PATHS), file).toEqual([]);
    }
  });
});

describe('recordsOfItem: what Claude hands to the user (WP-129, ADR-272)', () => {
  const resultOf = (text: string): ToolCallItem['result'] => ({
    isError: false,
    content: [{ type: 'text', text: { text, truncated: null } }],
    structured: null,
    structuredTruncated: null,
    at: sampleTime(5),
  });

  it('SendUserFile: absolute inputs and the paths of the result → sent, once per file', () => {
    const item = tool(
      'SendUserFile',
      { files: ['D:\\work\\report.html', 'shots/a.png', 7], caption: 'Report', status: 'normal' },
      {
        result: resultOf(
          [
            '2 files delivered to user.',
            '  D:\\work\\report.html → file_uuid: 39a21b8f-35ce-4e10-b6c7-b32b925903d8',
            '  C:\\Users\\u\\AppData\\Local\\Temp\\shots\\a.png → file_uuid: a957e612-c9f1-46ea-a99d-386bb0ee28c9',
          ].join('\n'),
        ),
      },
    );
    expect(recordsOfItem(item)).toEqual([
      expect.objectContaining({ op: 'sent', path: 'D:\\work\\report.html', toolUseId: item.toolUseId }),
      expect.objectContaining({ op: 'sent', path: 'C:\\Users\\u\\AppData\\Local\\Temp\\shots\\a.png' }),
    ]);
    const keys = recordsOfItem(item).map((record) => record.dedupeKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('SendUserFile: a relative input without a listed result path, a failed or running call → nothing', () => {
    expect(recordsOfItem(tool('SendUserFile', { files: ['report.md'], status: 'normal' }))).toEqual([]);
    expect(
      recordsOfItem(
        tool(
          'SendUserFile',
          { files: ['D:\\work\\a.md'], status: 'normal' },
          { status: 'running', result: null },
        ),
      ),
    ).toEqual([]);
    expect(
      recordsOfItem(
        tool('SendUserFile', { files: ['D:\\work\\a.md'], status: 'normal' }, { status: 'error' }),
      ),
    ).toEqual([]);
  });

  it('Artifact: only a publish (the default action) hands its file to the user', () => {
    expect(recordsOfItem(tool('Artifact', { file_path: 'D:\\work\\page.html', icon: 'chart' }))).toEqual([
      expect.objectContaining({ op: 'sent', path: 'D:\\work\\page.html' }),
    ]);
    expect(
      recordsOfItem(tool('Artifact', { action: 'publish', file_path: 'D:\\work\\p.html' })),
    ).toHaveLength(1);
    expect(recordsOfItem(tool('Artifact', { action: 'upload_asset', file_path: 'D:\\work\\a.png' }))).toEqual(
      [],
    );
    expect(recordsOfItem(tool('Artifact', { action: 'list' }))).toEqual([]);
  });

  it('publish_files of the claude-artifacts server: every local file, broken entries skipped', () => {
    const files = [
      { as: 'index.html', path: 'D:\\work\\index.html' },
      { as: 'x', path: '' },
      { as: 'a.css', path: 'D:\\work\\a.css' },
    ];
    expect(recordsOfItem(tool('mcp__claude-artifacts__publish_files', { files }))).toEqual([
      expect.objectContaining({ op: 'sent', path: 'D:\\work\\index.html' }),
      expect.objectContaining({ op: 'sent', path: 'D:\\work\\a.css' }),
    ]);
    expect(recordsOfItem(tool('mcp__claude-artifacts__read_file', { path: 'D:\\work\\a.css' }))).toEqual([]);
  });

  it('a tool name from the prototype is no rule', () => {
    expect(recordsOfItem(tool('constructor', { file_path: 'D:\\work\\a.ts' }))).toEqual([]);
  });
});

describe('createSessionIndex: no access from free text (ADR-152)', () => {
  it('a transcript written before ADR-152 (forged output file) adds nothing; the CLI shape does', async () => {
    const base = sampleSystemItems.task_notification();
    const forged = {
      ...base,
      id: 'forged',
      task: { ...base.task, taskId: 'task_p1', outputFile: 'D:\\outside\\secret.txt' },
    };
    const real = { ...base, id: 'real', at: sampleTime(40) };
    const { index } = await setup({ [CONV]: [forged, real] });
    expect((await index.list(ENTRY)).map((file) => [file.path, file.ops])).toEqual([
      [base.task.outputFile, ['output']],
    ]);
    expect((await index.keys(ENTRY)).has(windowsPathKey('D:\\outside\\secret.txt'))).toBe(false);
  });
});

describe('createSessionIndex', () => {
  it('observe: one row per file, ops distinct in first-seen order, newest lastAt first; wroteFiles for writes', async () => {
    const { index } = await setup();
    const read = tool('Read', { file_path: 'D:\\work\\a.ts' }, { at: sampleTime(10) });
    expect(index.observe(ENTRY, [upsert(read)])).toEqual({ wroteFiles: false });
    const edit = tool('Edit', { file_path: 'd:/WORK/a.ts' }, { at: sampleTime(20) });
    expect(index.observe(ENTRY, [upsert(edit)])).toEqual({ wroteFiles: true });
    const other = tool('Write', { file_path: 'D:\\work\\b.ts' }, { at: sampleTime(15) });
    index.observe(ENTRY, [upsert(other)]);
    const files = await index.list(ENTRY);
    expect(files.map((file) => file.path)).toEqual(['D:\\work\\a.ts', 'D:\\work\\b.ts']);
    expect(files[0]).toEqual({
      path: 'D:\\work\\a.ts',
      ops: ['read', 'edited'],
      count: 2,
      firstAt: sampleTime(10),
      lastAt: sampleTime(20),
      lastToolUseId: edit.toolUseId,
      conversationId: CONV,
    });
    expect((await index.keys(ENTRY)).has(windowsPathKey('D:\\WORK\\A.TS'))).toBe(true);
    expect((await index.keys(ENTRY)).has(windowsPathKey('D:\\work\\c.ts'))).toBe(false);
  });

  it('the same tool call counts once (re-upserts, restarts); a conversation.reset switches the conversation', async () => {
    const { index } = await setup();
    const read = tool('Read', { file_path: 'D:\\work\\a.ts' }, { at: sampleTime(10) });
    index.observe(ENTRY, [upsert(read), upsert(read)]);
    index.observe(ENTRY, [upsert(read)]);
    index.observe(ENTRY, [
      {
        op: 'conversation.reset',
        conversationId: CONV2,
        previousConversationId: CONV,
        trigger: 'clear',
        hasEarlier: false,
      },
      upsert(tool('Read', { file_path: 'D:\\work\\a.ts' }, { at: sampleTime(30) })),
    ]);
    const [file] = await index.list(ENTRY);
    expect(file).toMatchObject({ count: 2, lastAt: sampleTime(30), conversationId: CONV2 });
  });

  it(`keeps at most ${String(LIMITS.sessionFilesMax)} files (oldest lastAt dropped)`, async () => {
    const { index } = await setup();
    const ops = Array.from({ length: LIMITS.sessionFilesMax + 5 }, (_, i) =>
      upsert(tool('Read', { file_path: `D:\\work\\f${String(i)}.ts` }, { at: sampleTime(i) })),
    );
    index.observe(ENTRY, ops);
    const files = await index.list(ENTRY);
    expect(files).toHaveLength(LIMITS.sessionFilesMax);
    expect(files.some((file) => file.path === 'D:\\work\\f0.ts')).toBe(false);
    expect(files[0]?.path).toBe(`D:\\work\\f${String(LIMITS.sessionFilesMax + 4)}.ts`);
  });

  it('files.json is written debounced; flush writes it now (valid schema)', async () => {
    const { home, index } = await setup();
    const file = path.join(entryDir(home, ENTRY), SESSION_FILES_FILE);
    await index.list(ENTRY); // load + backfill (empty) – the backfill marks the file as done
    await index.flush();
    index.observe(ENTRY, [upsert(tool('Write', { file_path: 'D:\\work\\new.ts' }))]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = sessionFilesFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    expect(before.files).toEqual([]);
    await index.flush();
    const after = sessionFilesFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    expect(after).toMatchObject({ schemaVersion: SESSION_FILES_SCHEMA_VERSION, backfilled: true });
    expect(after.files.map((entry) => entry.path)).toEqual(['D:\\work\\new.ts']);
  });

  it('backfill: once from the transcripts of all conversations, then backfilled: true', async () => {
    const old = tool('Read', { file_path: 'D:\\work\\old.ts' }, { at: sampleTime(1) });
    const plan = tool(
      'ExitPlanMode',
      { planFilePath: 'C:\\Users\\u\\.claude\\plans\\p.md' },
      { at: sampleTime(2) },
    );
    const newer = tool('Edit', { file_path: 'D:\\work\\old.ts' }, { at: sampleTime(3) });
    const { home, store, entries, index } = await setup({ [CONV]: [old, plan], [CONV2]: [newer] }, [
      CONV,
      CONV2,
    ]);
    const files = await index.list(ENTRY);
    expect(files.map((file) => [file.path, file.ops, file.conversationId])).toEqual([
      ['D:\\work\\old.ts', ['read', 'edited'], CONV2],
      ['C:\\Users\\u\\.claude\\plans\\p.md', ['plan'], CONV],
    ]);
    // Newest conversation first (CR3-10: the backfill runs back in time).
    expect(store.reads).toEqual([`tail:${CONV2}`, `tail:${CONV}`]);
    // Live upserts of items the backfill already saw do not count twice.
    index.observe(ENTRY, [upsert(newer)]);
    expect((await index.list(ENTRY))[0]?.count).toBe(2);
    await index.flush();

    // A new process: files.json says backfilled – the transcripts are not read again.
    const again = fakeTranscripts({ [CONV]: [old, plan], [CONV2]: [newer] });
    const second = createSessionIndex({ home, entries, transcripts: again, debounceMs: 60_000 });
    expect((await second.list(ENTRY)).map((file) => file.path)).toEqual([
      'D:\\work\\old.ts',
      'C:\\Users\\u\\.claude\\plans\\p.md',
    ]);
    expect(again.reads).toEqual([]);
    // The tail re-published after the restart does not count again (only a newer `at` moves it).
    second.observe(ENTRY, [upsert(newer)]);
    expect((await second.list(ENTRY))[0]?.count).toBe(2);
  });

  it('WP-129: a files.json of version 1 is backfilled once more – sent files join, known ones keep their count', async () => {
    const read = tool('Read', { file_path: 'D:\\work\\old.ts' }, { at: sampleTime(1) });
    const sent = tool(
      'SendUserFile',
      { files: ['C:\\Users\\u\\AppData\\Local\\Temp\\report.html'], status: 'normal' },
      { at: sampleTime(2) },
    );
    const { home, store, index } = await setup({ [CONV]: [read, sent] });
    const file = path.join(entryDir(home, ENTRY), SESSION_FILES_FILE);
    await mkdir(path.dirname(file), { recursive: true });
    // Written by a version without `sent`: the read file is known, the backfill is done.
    const known = sampleSessionFile({
      path: 'D:\\work\\old.ts',
      ops: ['read'],
      count: 1,
      firstAt: sampleTime(1),
      lastAt: sampleTime(1),
      lastToolUseId: read.toolUseId,
      conversationId: CONV,
    });
    await writeFile(file, JSON.stringify({ schemaVersion: 1, backfilled: true, files: [known] }), 'utf8');

    const files = await index.list(ENTRY);
    expect(files.map((entry) => [entry.path, entry.ops, entry.count])).toEqual([
      ['C:\\Users\\u\\AppData\\Local\\Temp\\report.html', ['sent'], 1],
      ['D:\\work\\old.ts', ['read'], 1],
    ]);
    expect(store.reads).toEqual([`tail:${CONV}`]);
    const keys = await index.keys(ENTRY);
    expect(keys.has(WIN32_PATHS.key('C:\\Users\\u\\AppData\\Local\\Temp\\report.html'))).toBe(true);
    await index.flush();
    expect(sessionFilesFileSchema.parse(JSON.parse(await readFile(file, 'utf8')))).toMatchObject({
      schemaVersion: SESSION_FILES_SCHEMA_VERSION,
      backfilled: true,
    });
  });

  it('CR3-10: the backfill handles each page before it reads the next one (never all pages at once)', async () => {
    const items = Array.from({ length: 4500 }, (_, i) =>
      tool('Read', { file_path: `D:\\work\\q${String(i % 5)}.ts` }, { at: sampleTime(i), order: i + 1 }),
    );
    const base = fakeTranscripts({ [CONV]: items });
    // Counts items handed out but not looked at yet: `kind` is the first thing the index reads.
    const looked = new Set<string>();
    let handedOut = 0;
    const pendingAtRead: number[] = [];
    const watched = (page: TranscriptPage): TranscriptPage => {
      handedOut += page.items.length;
      return {
        ...page,
        items: page.items.map(
          (item) =>
            new Proxy(item, {
              get(target, property, receiver) {
                if (property === 'kind') looked.add(target.id);
                return Reflect.get(target, property, receiver) as unknown;
              },
            }),
        ),
      };
    };
    const transcripts: TranscriptStore = {
      ...base,
      readTail: async (entryId, conversationId, limit) => {
        pendingAtRead.push(handedOut - looked.size);
        return watched(await base.readTail(entryId, conversationId, limit));
      },
      readBefore: async (entryId, conversationId, beforeOrder, limit) => {
        pendingAtRead.push(handedOut - looked.size);
        return watched(await base.readBefore(entryId, conversationId, beforeOrder, limit));
      },
    };
    const home = await makeTempHome('files-index-');
    const entries = entryLookup({
      [ENTRY]: { cwd: 'D:\\work\\sample', additionalDirectories: [], conversationIds: [CONV] },
    });
    const index = createSessionIndex({ home, entries, transcripts, debounceMs: 60_000 });
    const files = await index.list(ENTRY);
    expect(files.reduce((sum, file) => sum + file.count, 0)).toBe(4500);
    expect(pendingAtRead).toEqual([0, 0, 0]);
  });

  it('CR3-10: page by page back in time – ops in first-seen order, count, first/last and the newest conversation', async () => {
    const at = (i: number) => sampleTime(i);
    const read = tool('Read', { file_path: 'D:\\work\\a.ts' }, { at: at(1), order: 1 });
    const edit = tool('Edit', { file_path: 'D:\\work\\a.ts' }, { at: at(2), order: 2 });
    // 2 100 other items: `read` and `edit` land on an earlier page than `write`.
    const filler = Array.from({ length: 2100 }, (_, i) =>
      tool('Read', { file_path: `D:\\work\\f${String(i % 3)}.ts` }, { at: at(10 + i), order: 10 + i }),
    );
    const write = tool('Write', { file_path: 'D:\\work\\a.ts' }, { at: at(5000), order: 5000 });
    const later = tool('Read', { file_path: 'D:\\work\\a.ts' }, { at: at(6000), order: 1 });
    const { store, index } = await setup({ [CONV]: [read, edit, ...filler, write], [CONV2]: [later] }, [
      CONV,
      CONV2,
    ]);
    const files = await index.list(ENTRY);
    expect(files.find((file) => file.path === 'D:\\work\\a.ts')).toEqual({
      path: 'D:\\work\\a.ts',
      ops: ['read', 'edited', 'written'],
      count: 4,
      firstAt: at(1),
      lastAt: at(6000),
      lastToolUseId: later.toolUseId,
      conversationId: CONV2,
    });
    expect(files.reduce((sum, file) => sum + file.count, 0)).toBe(2104);
    expect(store.reads).toEqual([`tail:${CONV2}`, `tail:${CONV}`, `before:${CONV}`]);
  });

  it('a long transcript is read page by page', async () => {
    const items = Array.from({ length: 4500 }, (_, i) =>
      tool('Read', { file_path: `D:\\work\\p${String(i % 7)}.ts` }, { at: sampleTime(i), order: i + 1 }),
    );
    const { store, index } = await setup({ [CONV]: items });
    const files = await index.list(ENTRY);
    expect(files).toHaveLength(7);
    expect(files.reduce((sum, file) => sum + file.count, 0)).toBe(4500);
    expect(store.reads.filter((read) => read.startsWith('before:'))).toHaveLength(2);
  });
});
