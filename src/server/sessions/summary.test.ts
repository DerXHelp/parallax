import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import { sessionSummarySchema, type Conversation, type TitleSource } from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import {
  SAMPLE_IDS,
  SAMPLE_TIME,
  sampleConversation,
  sampleEntry,
  sampleExternalHandoff,
  sampleId,
  sampleStatusFacts,
} from '@shared/samples';
import type { BackendSessionInfo } from '../backend/types';
import {
  FRESH_CONTEXT_PROMPT_HEADER,
  aiTitleFrom,
  carriedTitles,
  cwdLabel,
  endReasonFor,
  freshContextPrompt,
  implementPlanPrompt,
  isPromptFallback,
  neutralizeAtMentions,
  newConversation,
  parseRenameCommand,
  summaryOf,
  titleChangeDecision,
  titleFromPrompt,
  withCurrentConversation,
  withoutFolderPrefix,
} from './summary';

/** A session folder that reads the same under the rules of both hosts (Windows also splits at `/`). */
const CWD = '/work/permissions';

describe('summaryOf', () => {
  it('is schema-true (every field explicit, survives parse unchanged)', () => {
    const summary = summaryOf(sampleEntry({ gitBranch: 'main' }), sampleStatusFacts());
    expect(sessionSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({ gitBranch: 'main', sessionId: '9b779de6-0000-4000-8000-000000000001' });
    const plain = summaryOf(
      sampleEntry({ context: null, lastModel: null, gitBranch: null }),
      sampleStatusFacts(),
    );
    expect(sessionSummarySchema.parse(plain)).toEqual(plain);
    expect(plain.gitBranch).toBeNull();
  });

  it('ADR-104 (WP-34): external {since, pid, running} from the handoff; running false while returning', () => {
    const external = sampleExternalHandoff();
    const entry = sampleEntry({ external, lastRunState: 'external' });
    const facts = sampleStatusFacts({ runState: 'external' });
    const running = summaryOf(entry, facts);
    expect(running.external).toEqual({
      since: external.since,
      pid: external.pid,
      running: true,
      terminalId: null,
    });
    expect(sessionSummarySchema.parse(running)).toEqual(running);
    expect(summaryOf(entry, facts, { externalRunning: false }).external?.running).toBe(false);
    expect(summaryOf(sampleEntry(), sampleStatusFacts(), { externalRunning: false }).external).toBeNull();
  });

  it('WP-64: remoteControl = live state + wish; a wanted dormant entry shows its stored link', () => {
    const url = 'https://claude.ai/code/session_fakeabc';
    const conv = sampleConversation({ bridgeSessionId: 'cse_fakeabc', sessionUrl: url });
    expect(summaryOf(sampleEntry({ conversations: [conv] }), sampleStatusFacts()).remoteControl).toEqual({
      state: 'off',
      sessionUrl: null,
      error: null,
      wanted: false,
    });
    const wanted = sampleEntry({ conversations: [conv], remoteControlWanted: true });
    expect(summaryOf(wanted, sampleStatusFacts()).remoteControl).toEqual({
      state: 'off',
      sessionUrl: url,
      error: null,
      wanted: true,
    });
    const live = summaryOf(wanted, sampleStatusFacts(), {
      remote: { state: 'connected', sessionUrl: url, error: null },
    });
    expect(live.remoteControl).toMatchObject({ state: 'connected', sessionUrl: url, wanted: true });
    expect(sessionSummarySchema.parse(live)).toEqual(live);
  });

  it('WP-160: scheduledRun = plan and due time of a run (counters stay on the server); null otherwise', () => {
    const scheduledRun = {
      scheduleId: SAMPLE_IDS.schedule,
      runId: SAMPLE_IDS.scheduleRun,
      dueAt: SAMPLE_TIME,
      autoContinues: 2,
      autoContinueEnded: true,
      attended: false,
      workStartedAt: null,
      deadlineAt: null,
      stopped: null,
    };
    const run = summaryOf(sampleEntry({ scheduledRun }), sampleStatusFacts());
    expect(run.scheduledRun).toEqual({ scheduleId: SAMPLE_IDS.schedule, dueAt: SAMPLE_TIME, stopped: null });
    expect(sessionSummarySchema.parse(run)).toEqual(run);
    expect(summaryOf(sampleEntry(), sampleStatusFacts()).scheduledRun).toBeNull();
  });
});

describe('titleFromPrompt (§3.5.8)', () => {
  it.each<[string, string | null]>([
    ['Fix the bug', 'Fix the bug'],
    ['  \n\n  first   line \n second', 'first line'],
    ['/rename X', null],
    ['   /compact', null],
    ['   ', null],
    [
      'This is a rather long prompt that keeps going and going well beyond the eighty character limit of titles',
      'This is a rather long prompt that keeps going and going well beyond the eighty…',
    ],
    ['x'.repeat(100), `${'x'.repeat(80)}…`],
    // R5W-03: the composer's guard in front of a pasted `/…` text is not part of the title.
    ['\u200b/usr/lib/x is missing\nwhy?', '/usr/lib/x is missing'],
    ['\u200b\u200b/clear   now', '/clear now'],
  ])('%j → %j', (text, title) => {
    expect(titleFromPrompt(text)).toBe(title);
  });
});

describe('parseRenameCommand', () => {
  it.each<[string, string | null]>([
    ['/rename Parallax Spike Title', 'Parallax Spike Title'],
    ['  /rename   spaced   out  ', 'spaced out'],
    ['/rename', null],
    ['/renamex foo', null],
    ['rename foo', null],
    [`/rename ${'y'.repeat(300)}`, 'y'.repeat(LIMITS.titleChars)],
  ])('%j → %j', (text, title) => {
    expect(parseRenameCommand(text)).toBe(title);
  });
});

describe('withoutFolderPrefix (CLI 2.1.333)', () => {
  it.each<[string, string, string, string]>([
    ['the folder in front goes', 'C:\\dev\\parallax', 'parallax: Tests reparieren', 'Tests reparieren'],
    ['Windows compares names case-insensitively', 'C:\\dev\\Parallax', 'parallax: Tests', 'Tests'],
    ['a trailing separator does not count', 'C:\\dev\\parallax\\', 'parallax: Tests', 'Tests'],
    [
      'characters a pattern would read are just characters',
      'C:\\dev\\app (2).v1',
      'app (2).v1: Tests',
      'Tests',
    ],
    ['another folder stays', 'C:\\dev\\parallax', 'other: Tests', 'other: Tests'],
    ['only with colon and space', 'C:\\dev\\parallax', 'parallax:Tests', 'parallax:Tests'],
    ['only at the start', 'C:\\dev\\parallax', 'Fix parallax: Tests', 'Fix parallax: Tests'],
    ['nothing left → the title stays', 'C:\\dev\\parallax', 'parallax:  ', 'parallax:  '],
    ['a drive root has no folder name', 'C:\\', 'C:: Tests', 'C:: Tests'],
  ])('Windows: %s', (_name, cwd, title, expected) => {
    expect(withoutFolderPrefix(title, cwd, WIN32_PATHS)).toBe(expected);
  });

  it.each<[string, string, string, string]>([
    ['the folder in front goes', '/home/dev/parallax', 'parallax: Tests reparieren', 'Tests reparieren'],
    ['Linux compares names exactly', '/home/dev/Parallax', 'parallax: Tests', 'parallax: Tests'],
    ['a folder name with a colon', '/home/dev/a: b', 'a: b: Tests', 'Tests'],
    ['the root has no folder name', '/', ': Tests', ': Tests'],
  ])('Linux: %s', (_name, cwd, title, expected) => {
    expect(withoutFolderPrefix(title, cwd, POSIX_PATHS)).toBe(expected);
  });
});

describe('titleChangeDecision (R0-05e, architecture §5.2)', () => {
  const ctx = (titleSource: TitleSource, pendingRename: string | null = null, resetInTurn = false) => ({
    titleSource,
    pendingRename,
    resetInTurn,
    cwd: CWD,
  });
  it.each<[string, ReturnType<typeof ctx>, string, ReturnType<typeof titleChangeDecision>]>([
    [
      'echo of the own /rename',
      ctx('custom', 'Mine'),
      'Mine',
      { kind: 'set', title: 'Mine', titleSource: 'custom', echo: true },
    ],
    [
      'echo also in the reset turn',
      ctx('none', 'Mine', true),
      'Mine',
      { kind: 'set', title: 'Mine', titleSource: 'custom', echo: true },
    ],
    ['custom is never overwritten', ctx('custom'), 'Other', { kind: 'ignore', reason: 'custom' }],
    ['custom + other pending', ctx('custom', 'Mine'), 'Other', { kind: 'ignore', reason: 'custom' }],
    ['reset turn ignores the old title', ctx('none', null, true), 'Old', { kind: 'ignore', reason: 'reset' }],
    [
      'otherwise → ai',
      ctx('prompt'),
      'AI title',
      { kind: 'set', title: 'AI title', titleSource: 'ai', echo: false },
    ],
    ['ai → ai', ctx('ai'), 'Newer', { kind: 'set', title: 'Newer', titleSource: 'ai', echo: false }],
    ['empty title', ctx('none'), '   ', { kind: 'ignore', reason: 'empty' }],
    [
      'CLI 2.1.333: the folder in front of the AI title goes',
      ctx('ai'),
      'permissions: Datei notes.txt und spike-dir anlegen',
      { kind: 'set', title: 'Datei notes.txt und spike-dir anlegen', titleSource: 'ai', echo: false },
    ],
    [
      'the echo of the own /rename stays exactly as sent',
      ctx('custom', 'permissions: Mine'),
      'permissions: Mine',
      { kind: 'set', title: 'permissions: Mine', titleSource: 'custom', echo: true },
    ],
  ])('%s', (_name, c, title, expected) => {
    expect(titleChangeDecision(c, title)).toEqual(expected);
  });
});

describe('carried titles after /clear (WP-143, F.7)', () => {
  const ended = (endReason: Conversation['endReason'], title: string | null) =>
    sampleConversation({ endReason, title, endedAt: SAMPLE_TIME });
  const current = sampleConversation();

  it('collects the titles along resets inside the CLI process, newest first, until another end', () => {
    const conversations = [
      ended('switched', 'Before the switch'),
      ended('clear', 'First task'),
      ended('clear', null),
      ended('plan_mode_exit', 'Second task'),
      current,
    ];
    expect([...carriedTitles(conversations)]).toEqual(['second task', 'first task']);
    expect(carriedTitles([current]).size).toBe(0);
    // A fresh session (new CLI session) or a switch ends the chain.
    expect(carriedTitles([ended('clear', 'Old'), ended('fresh_session', 'Plan'), current]).size).toBe(0);
    expect(carriedTitles([ended('switched', 'Other'), current]).size).toBe(0);
  });

  it('title_changed and the session info never bring a carried title back (case and spaces aside)', () => {
    const carried = carriedTitles([ended('clear', 'First   task'), current]);
    const ctx = {
      titleSource: 'prompt' as const,
      pendingRename: null,
      resetInTurn: false,
      cwd: CWD,
      carried,
    };
    expect(titleChangeDecision(ctx, 'first task')).toEqual({ kind: 'ignore', reason: 'carried' });
    expect(titleChangeDecision(ctx, 'Second task')).toMatchObject({ kind: 'set', title: 'Second task' });
    // The echo of an own /rename wins (the user may pick the old title again).
    expect(titleChangeDecision({ ...ctx, pendingRename: 'First task' }, 'First task')).toMatchObject({
      kind: 'set',
      echo: true,
    });
    const info: BackendSessionInfo = {
      sessionId: 's',
      summary: 'x',
      customTitle: 'First task',
      firstPrompt: 'second prompt',
      lastModified: 0,
    };
    const state = { title: 'Second prompt', titleSource: 'prompt' as const, promptTitle: null, cwd: CWD };
    expect(aiTitleFrom(info, { ...state, carried })).toBeNull();
    expect(aiTitleFrom(info, state)).toBe('First task');
  });
});

describe('AI title (C.6, F.8)', () => {
  const info = (p: Partial<BackendSessionInfo>): BackendSessionInfo => ({
    sessionId: 's',
    summary: 'Button color question',
    customTitle: null,
    firstPrompt: 'Use the AskUserQuestion tool exactly once',
    lastModified: 0,
    ...p,
  });
  const current = (
    titleSource: TitleSource,
    title = 'Use the AskUserQuestion tool exactly once',
    promptTitle: string | null = title,
  ) => ({
    title,
    titleSource,
    promptTitle,
    cwd: CWD,
  });

  it.each<[string, BackendSessionInfo | null, ReturnType<typeof current>, string | null]>([
    ['AI title taken over', info({}), current('prompt'), 'Button color question'],
    ['no info', null, current('prompt'), null],
    // WP22-02: the SDK reports the AI title as customTitle too – only titleSource 'custom' protects.
    [
      'customTitle of the SDK (custom ‖ sidecar ‖ aiTitle)',
      info({ customTitle: 'X' }),
      current('prompt'),
      'X',
    ],
    ['own custom title', info({}), current('custom'), null],
    [
      'own custom title, also when the SDK reports one',
      info({ customTitle: 'Y' }),
      current('custom', 'Z'),
      null,
    ],
    [
      'summary = first prompt (fallback)',
      info({ summary: 'Use the AskUserQuestion tool exactly once' }),
      current('none', ''),
      null,
    ],
    ['summary = cut first prompt', info({ summary: 'Use the AskUserQuestion…' }), current('none', ''), null],
    ['same as the current title', info({ summary: 'Same' }), current('ai', 'Same'), null],
    ['empty summary', info({ summary: '  ' }), current('prompt'), null],
    [
      'heuristic without firstPrompt',
      info({ firstPrompt: null, summary: 'Fix the parser bug please' }),
      current('prompt', 'Fix the parser…'),
      null,
    ],
    [
      'CLI 2.1.333: the folder in front of customTitle goes',
      info({ customTitle: 'permissions: Notizdatei löschen' }),
      current('prompt'),
      'Notizdatei löschen',
    ],
    [
      'CLI 2.1.333: the title without its folder is already shown',
      info({ customTitle: 'permissions: Notizdatei löschen' }),
      current('ai', 'Notizdatei löschen'),
      null,
    ],
    [
      'heuristic: a real AI title',
      info({ firstPrompt: null, summary: 'Parser fix' }),
      current('prompt', 'Fix the parser…'),
      'Parser fix',
    ],
  ])('%s', (_name, i, c, expected) => {
    expect(aiTitleFrom(i, c)).toBe(expected);
  });

  // WP22-02: getSessionInfo() answers of the live acceptance (SDK 0.3.296, CLI 2.1.300) – sessions
  // never renamed, the transcript holds only `ai-title` entries.
  it.each<[string, BackendSessionInfo, string]>([
    [
      'second session of the main run',
      {
        sessionId: '415e6ece-41d4-4a99-b48e-e27176001340',
        summary: 'PowerShell Set-Content b.txt',
        customTitle: 'PowerShell Set-Content b.txt',
        firstPrompt:
          'Fuehre mit dem PowerShell-Tool genau diesen Befehl aus: Set-Content -Path b.txt -Value b',
        lastModified: 1792098863134,
      },
      'PowerShell Set-Content b.txt',
    ],
    [
      'live smoke run 3',
      {
        sessionId: 'ffc6667b-77e7-4eb0-ac5d-613b0295649b',
        summary: 'Datei test.txt mit Inhalt hallo',
        customTitle: 'Datei test.txt mit Inhalt hallo',
        firstPrompt: 'lege test.txt mit dem Inhalt hallo an',
        lastModified: 1792100750988,
      },
      'Datei test.txt mit Inhalt hallo',
    ],
  ])('real answer (%s): the AI title replaces the prompt title', (_name, i, expected) => {
    const promptTitle = i.firstPrompt ?? '';
    expect(aiTitleFrom(i, { title: promptTitle, titleSource: 'prompt', promptTitle, cwd: CWD })).toBe(
      expected,
    );
    // … but never a title the user gave (/rename, session.rename).
    expect(
      aiTitleFrom(i, { title: 'WP22 Live-Abnahme', titleSource: 'custom', promptTitle, cwd: CWD }),
    ).toBeNull();
  });

  it('isPromptFallback without anything to compare is false', () => {
    expect(isPromptFallback('Anything', null, null)).toBe(false);
  });
});

describe('conversations', () => {
  it('endReasonFor maps clear / plan_mode_exit / fresh_session, everything else → unknown', () => {
    expect(endReasonFor('clear')).toBe('clear');
    expect(endReasonFor('plan_mode_exit')).toBe('plan_mode_exit');
    expect(endReasonFor('fresh_session')).toBe('fresh_session');
    expect(endReasonFor('compact')).toBe('unknown');
    expect(endReasonFor(null)).toBe('unknown');
  });

  it('newConversation has every default explicit; withCurrentConversation replaces only the last', () => {
    const conv = newConversation(sampleId('cv', 2), SAMPLE_TIME, 'corr');
    expect(conv).toEqual({
      id: sampleId('cv', 2),
      sessionId: null,
      startedAt: SAMPLE_TIME,
      endedAt: null,
      endReason: null,
      title: null,
      resetCorrelationId: 'corr',
      costUsd: null,
      lastOrder: 0,
      bridgeSessionId: null,
      sessionUrl: null,
    });
    // WP-64: a conversation that continues the remote session keeps its bridge.
    const bridge = { bridgeSessionId: 'cse_x', sessionUrl: 'https://claude.ai/code/session_x' };
    expect(newConversation(sampleId('cv', 3), SAMPLE_TIME, null, bridge)).toMatchObject(bridge);
    const entry = sampleEntry();
    const next = withCurrentConversation(
      { ...entry, conversations: [...entry.conversations, conv] },
      (c) => ({
        ...c,
        lastOrder: 9,
      }),
    );
    expect(next.conversations.map((c) => c.lastOrder)).toEqual([5, 9]);
  });

  it('cwdLabel and the plan prompt', () => {
    expect(cwdLabel('D:\\work\\repo\\')).toBe('repo');
    expect(cwdLabel('D:\\')).toBe('D:\\');
    expect(implementPlanPrompt('C:\\plans\\a.md', '# Plan')).toBe('Implement the plan in C:\\plans\\a.md');
    expect(implementPlanPrompt(null, '# Plan')).toBe('Implement this plan:\n\n# Plan');
  });

  it('freshContextPrompt (ADR-147): header, plan file when known, empty line, plan', () => {
    expect(freshContextPrompt('C:\\plans\\a.md', '# Plan\n\n1. Do it')).toBe(
      'Implement the following approved plan.\nPlan file: C:\\plans\\a.md\n\n# Plan\n\n1. Do it',
    );
    expect(freshContextPrompt(null, '# Plan')).toBe('Implement the following approved plan.\n\n# Plan');
    expect(freshContextPrompt(null, '# Plan').startsWith(FRESH_CONTEXT_PROMPT_HEADER)).toBe(true);
  });
});

/**
 * The `@` rule of CLI 2.1.322 (read from its bundled code, WP61-01): a whitespace-separated token
 * that starts with `@` – or has `@` right after 。、？！ – is a file mention, and so is `@"…"` after
 * whitespace or 。、？！. U+200B is no whitespace for JS `\s`.
 */
const CLI_MENTION_DELIMITERS = '\u3002\u3001\uFF1F\uFF01';

function cliMentions(text: string): string[] {
  const found: string[] = [];
  const quoted = new RegExp(String.raw`(^|[\s${CLI_MENTION_DELIMITERS}])@"([^"]+)"`, 'gu');
  for (const match of text.matchAll(quoted)) if (match[2] !== undefined) found.push(match[2]);
  for (const [token] of text.matchAll(/[^\s]+/gu)) {
    let at = token.indexOf('@');
    while (at > 0 && !CLI_MENTION_DELIMITERS.includes(token[at - 1] ?? '')) at = token.indexOf('@', at + 1);
    if (at !== -1 && token.length >= at + 2 && !token.startsWith('"', at + 1))
      found.push(token.slice(at + 1));
  }
  return found;
}

describe('WP61-01: `@` in a plan text sent to the CLI', () => {
  const PLAN = [
    '@README.md first',
    'See @docs/plan.md and @"docs/my plan.md".',
    '- update @src/a.ts\u3001@src/b.ts',
    '```ts',
    '  @Component()',
    "import x from '@shared/samples';",
    '```',
    'Mail dev@example.com about @@twice',
  ].join('\n');

  it('control: the CLI rule finds the mentions of the raw plan', () => {
    expect(cliMentions(PLAN)).toEqual(
      expect.arrayContaining(['README.md', 'docs/plan.md', 'docs/my plan.md', 'Component()']),
    );
  });

  it('freshContextPrompt: nothing left for the CLI to expand, the visible text unchanged', () => {
    const prompt = freshContextPrompt('C:\\plans\\a.md', PLAN);
    expect(cliMentions(prompt)).toEqual([]);
    expect(prompt.replaceAll('\u200b', '')).toBe(
      `${FRESH_CONTEXT_PROMPT_HEADER}\nPlan file: C:\\plans\\a.md\n\n${PLAN}`,
    );
    expect(prompt).toContain('\n\u200b@README.md first');
    expect(prompt).toContain('\u3001\u200b@src/b.ts');
    // Only where the CLI expands: an import and a mail address stay byte for byte.
    expect(prompt).toContain("import x from '@shared/samples';");
    expect(prompt).toContain('Mail dev@example.com');
  });

  it('implementPlanPrompt (A.10) with the plan inline as well; the file form has no plan text', () => {
    expect(cliMentions(implementPlanPrompt(null, PLAN))).toEqual([]);
    expect(implementPlanPrompt(null, PLAN).replaceAll('\u200b', '')).toBe(`Implement this plan:\n\n${PLAN}`);
    expect(implementPlanPrompt('C:\\plans\\a.md', PLAN)).toBe('Implement the plan in C:\\plans\\a.md');
  });

  it('neutralizeAtMentions: idempotent, only the `@` the CLI would expand', () => {
    const once = neutralizeAtMentions(PLAN);
    expect(neutralizeAtMentions(once)).toBe(once);
    expect(neutralizeAtMentions('a@b.c x@y (@z)')).toBe('a@b.c x@y (@z)');
    expect(neutralizeAtMentions('@a\t@b\r\n@c\u3002@d')).toBe('\u200b@a\t\u200b@b\r\n\u200b@c\u3002\u200b@d');
    expect(neutralizeAtMentions('')).toBe('');
  });
});
