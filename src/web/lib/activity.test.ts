import { describe, expect, it } from 'vitest';
import { sampleStatusFacts, sampleSummary, SAMPLE_TIME } from '@shared/samples';
import { activityVerb, parseMcpName, sessionLine } from './activity';

describe('parseMcpName', () => {
  it.each<[string, { server: string; tool: string } | null]>([
    ['mcp__github__search_issues', { server: 'github', tool: 'search_issues' }],
    ['mcp__a__b__c', { server: 'a', tool: 'b__c' }],
    ['mcp____x', null],
    ['mcp__github__', null],
    ['Bash', null],
  ])('%s', (name, expected) => {
    expect(parseMcpName(name)).toEqual(expected);
  });
});

describe('activityVerb', () => {
  it.each([
    ['Bash', 'run'],
    ['PowerShell', 'run'],
    ['Write', 'write'],
    ['MultiEdit', 'edit'],
    ['NotebookEdit', 'edit'],
    ['Read', 'read'],
    ['Glob', 'search'],
    ['WebSearch', 'search'],
    ['WebFetch', 'fetch'],
    ['Agent', 'agent'],
    ['Task', 'agent'],
    ['TodoWrite', 'tool'],
    ['mcp__github__search', 'tool'],
  ])('%s → %s', (tool, verb) => {
    expect(activityVerb(tool)).toBe(verb);
  });
});

describe('sessionLine (WP-65 §1.1)', () => {
  const turnSummary = {
    source: 'claude' as const,
    text: 'Fixed the login.',
    category: 'completed',
    needsAction: false,
    at: SAMPLE_TIME,
  };

  it('while working: the CLI sentence, else the running tool, else thinking', () => {
    expect(
      sessionLine(sampleSummary({ activity: { kind: 'claude', text: 'Writing tests' } }), 'working'),
    ).toEqual({
      kind: 'claude',
      text: 'Writing tests',
      attention: false,
    });
    expect(
      sessionLine(
        sampleSummary({
          activity: { kind: 'tool', tool: 'Write', target: 'handy.txt', awaiting: false },
          turnSummary,
        }),
        'working',
      ),
    ).toEqual({ kind: 'tool', verb: 'write', tool: 'Write', target: 'handy.txt', attention: false });
    expect(sessionLine(sampleSummary({ activity: { kind: 'thinking' } }), 'working')).toEqual({
      kind: 'thinking',
      attention: false,
    });
  });

  it('afterwards the turn summary; "needs you" for open decisions, errors and needs_action', () => {
    expect(sessionLine(sampleSummary({ turnSummary }), 'done')).toEqual({
      kind: 'summary',
      text: 'Fixed the login.',
      attention: false,
    });
    expect(
      sessionLine(sampleSummary({ turnSummary: { ...turnSummary, needsAction: true } }), 'done')?.attention,
    ).toBe(true);
    expect(sessionLine(sampleSummary({ turnSummary }), 'error')?.attention).toBe(true);
    expect(
      sessionLine(
        sampleSummary({ activity: { kind: 'tool', tool: 'Bash', target: 'rm x', awaiting: false } }),
        'needs-permission',
      )?.attention,
    ).toBe(true);
  });

  it('WP-151: a tool that waits for a decision reads "awaiting" – its target, else the tool', () => {
    const awaiting = (tool: string, target: string | null) =>
      sessionLine(
        sampleSummary({ activity: { kind: 'tool', tool, target, awaiting: true } }),
        'needs-permission',
      );
    expect(awaiting('Bash', 'rm x')).toEqual({
      kind: 'tool',
      verb: 'awaiting',
      tool: 'Bash',
      target: 'rm x',
      attention: true,
    });
    expect(awaiting('WebSearch', null)).toMatchObject({ verb: 'awaiting', target: 'WebSearch' });
    expect(awaiting('mcp__github__search', null)).toMatchObject({ verb: 'awaiting', target: 'search' });
  });

  it('WP-159: "questions in text" replace the turn summary – count and first question, own kind', () => {
    const summary = sampleSummary({
      turnSummary,
      textQuestionPreview: '  Should unread sessions be included? ',
      status: sampleStatusFacts({ openTextQuestions: 3 }),
    });
    expect(sessionLine(summary, 'needs-text-reply')).toEqual({
      kind: 'text-questions',
      count: 3,
      preview: 'Should unread sessions be included?',
      attention: true,
    });
    expect(sessionLine({ ...summary, textQuestionPreview: null }, 'needs-text-reply')).toMatchObject({
      kind: 'text-questions',
      preview: null,
    });
    // Another status (a decision goes first, working shows the live line): not this line.
    expect(sessionLine(summary, 'needs-permission')).toMatchObject({ kind: 'decision', attention: true });
    expect(sessionLine({ ...summary, archived: true }, 'needs-text-reply')).toBeNull();
  });

  it('WP-167: a question, a plan and input for an MCP server say so – never "approval", never an old summary', () => {
    const waiting = (tool: string, target: string | null, status: Parameters<typeof sessionLine>[1]) =>
      sessionLine(
        sampleSummary({ turnSummary, activity: { kind: 'tool', tool, target, awaiting: true } }),
        status,
      );
    expect(waiting('AskUserQuestion', 'Which color?', 'needs-answer')).toEqual({
      kind: 'decision',
      what: 'question',
      target: 'Which color?',
      attention: true,
    });
    expect(waiting('ExitPlanMode', 'Login page', 'needs-review')).toMatchObject({
      what: 'plan',
      target: 'Login page',
    });
    const facts = sampleStatusFacts();
    const elicitation = sampleSummary({
      activity: { kind: 'tool', tool: 'mcp__tickets__create', target: null, awaiting: false },
      status: { ...facts, decisions: { ...facts.decisions, elicitation: 1, oldestKind: 'elicitation' } },
    });
    expect(sessionLine(elicitation, 'needs-answer')).toMatchObject({ what: 'input', target: 'tickets' });
    // The CLI's sentence does not hide it.
    expect(
      sessionLine(sampleSummary({ activity: { kind: 'claude', text: 'Writing tests' } }), 'needs-answer'),
    ).toMatchObject({ kind: 'decision', what: 'question', target: null });
  });

  it('WP-167: a failed session gives the reason instead of the older summary', () => {
    const status = sampleStatusFacts({ runState: 'error', errorCode: 'CLAUDE_BILLING' });
    expect(sessionLine(sampleSummary({ turnSummary, status }), 'error')).toMatchObject({
      kind: 'error',
      error: { code: 'CLAUDE_BILLING' },
      attention: true,
    });
    const lastError = { code: 'CLAUDE_BILLING' as const, params: { reason: 'x' }, at: SAMPLE_TIME };
    expect(sessionLine(sampleSummary({ turnSummary, status, lastError }), 'error')).toMatchObject({
      error: { params: { reason: 'x' } },
    });
  });

  it('nothing without activity and summary, for archived and external sessions', () => {
    expect(sessionLine(sampleSummary(), 'idle')).toBeNull();
    expect(sessionLine(sampleSummary({ turnSummary, archived: true }), 'done')).toBeNull();
    expect(sessionLine(sampleSummary({ turnSummary }), 'external')).toBeNull();
  });
});
