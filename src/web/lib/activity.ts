import { makeError, type ErrorPayload } from '@shared/errors';
import type { SessionSummary } from '@shared/model';
import type { DisplayStatusKind } from '@shared/status';

/**
 * WP-65 §1.1: the quiet second line of a session (sidebar row, session header) – pure part. While a
 * turn runs: the live sentence (the CLI's `task_summary` with Remote Control, else the running tool
 * call or "thinking"); afterwards the turn summary (the CLI's `post_turn_summary` or Parallax's
 * fallback). The words come from the caller's dictionary (`verb` + `target`); CLI texts stay as sent.
 * Also home of the MCP tool name parser (from the transcript's renderers – the row needs it too).
 */

const MCP_PREFIX = 'mcp__';

/** `mcp__<server>__<tool>` → `{ server, tool }`; null for built-in tools. */
export function parseMcpName(toolName: string): { server: string; tool: string } | null {
  if (!toolName.startsWith(MCP_PREFIX)) return null;
  const rest = toolName.slice(MCP_PREFIX.length);
  const split = rest.indexOf('__');
  if (split <= 0 || split + 2 >= rest.length) return null;
  return { server: rest.slice(0, split), tool: rest.slice(split + 2) };
}

/**
 * How a running tool reads in the line ("Running: …", "Writing …"); `tool` = "{tool}: {target}". WP-151:
 * `awaiting` = the tool waits for a decision ("Waiting for approval: …", `SessionActivity.awaiting`).
 */
export type ActivityVerb =
  'run' | 'write' | 'edit' | 'read' | 'search' | 'fetch' | 'agent' | 'tool' | 'awaiting';

const VERBS: Readonly<Record<string, ActivityVerb>> = {
  Bash: 'run',
  PowerShell: 'run',
  Write: 'write',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Read: 'read',
  Grep: 'search',
  Glob: 'search',
  WebSearch: 'search',
  WebFetch: 'fetch',
  Agent: 'agent',
  Task: 'agent',
};

export function activityVerb(toolName: string): ActivityVerb {
  return VERBS[toolName] ?? 'tool';
}

export type DecisionWhat = 'approval' | 'question' | 'plan' | 'input';

export type SessionLine =
  | { kind: 'claude'; text: string; attention: boolean }
  | { kind: 'tool'; verb: ActivityVerb; tool: string; target: string | null; attention: boolean }
  /**
   * WP-167: what the user has to do for an open decision – a question of Claude, a plan to review, input for
   * an MCP server, an approval whose tool is not known (a subagent's). `target`: the question, the plan's
   * title, the server; null = unknown.
   */
  | { kind: 'decision'; what: DecisionWhat; target: string | null; attention: true }
  /** WP-167: why the session failed – never the summary of an older turn. */
  | { kind: 'error'; error: ErrorPayload; attention: true }
  | { kind: 'thinking'; attention: boolean }
  | { kind: 'summary'; text: string; attention: boolean }
  /**
   * WP-159 (ADR-312): "3 questions in text: <first question>" – questions Parallax found in Claude's
   * answer (`status.openTextQuestions`, `textQuestionPreview`; null = no preview). Needs the user, but
   * in the calm tone of "questions in text", never the warning tone of Claude's own questions.
   */
  | { kind: 'text-questions'; count: number; preview: string | null; attention: true };

/** Kinds that mean "the user has to act" (open decision, waiting resume) or "something failed". */
const ATTENTION: ReadonlySet<DisplayStatusKind> = new Set<DisplayStatusKind>([
  'needs-permission',
  'needs-answer',
  'needs-review',
  'needs-resume',
  'error',
]);

type LineSummary = Pick<
  SessionSummary,
  'activity' | 'turnSummary' | 'archived' | 'textQuestionPreview' | 'lastError'
> & {
  status: Pick<SessionSummary['status'], 'openTextQuestions' | 'decisions' | 'errorCode'>;
};

/** The tools whose waiting call IS the question or the plan (their target names it). */
const QUESTION_TOOL = 'AskUserQuestion';
const PLAN_TOOL = 'ExitPlanMode';

/** The line of the open decision that waits for the user; null = none by this status. */
function decisionLine({ activity, status }: LineSummary, kind: DisplayStatusKind): SessionLine | null {
  const tool = activity?.kind === 'tool' ? activity : null;
  const targetOf = (name: string) => (tool?.awaiting === true && tool.tool === name ? tool.target : null);
  const line = (what: DecisionWhat, target: string | null): SessionLine => ({
    kind: 'decision',
    what,
    target,
    attention: true,
  });
  switch (kind) {
    case 'needs-answer':
      if (status.decisions.oldestKind === 'elicitation')
        return line('input', tool === null ? null : (parseMcpName(tool.tool)?.server ?? null));
      return line('question', targetOf(QUESTION_TOOL));
    case 'needs-review':
      return line('plan', targetOf(PLAN_TOOL));
    case 'needs-permission':
      return tool?.awaiting === true && tool.tool !== QUESTION_TOOL && tool.tool !== PLAN_TOOL
        ? approvalLine(tool)
        : line('approval', null);
    default:
      // The waiting call is known a moment before the status.
      if (tool?.awaiting !== true) return null;
      if (tool.tool === QUESTION_TOOL) return line('question', tool.target);
      if (tool.tool === PLAN_TOOL) return line('plan', tool.target);
      return approvalLine(tool);
  }
}

/** WP-151: "Waiting for approval: <target>" – without a target the tool names itself (MCP: its tool part). */
function approvalLine({ tool, target }: { tool: string; target: string | null }): SessionLine {
  return {
    kind: 'tool',
    verb: 'awaiting',
    tool,
    target: target ?? parseMcpName(tool)?.tool ?? tool,
    attention: true,
  };
}

/** The reason of a failed session; null when the server sent none. */
function errorOf({ lastError, status }: LineSummary): ErrorPayload | null {
  if (status.errorCode === null || lastError?.code === status.errorCode) return lastError;
  return makeError(status.errorCode);
}

/**
 * The line for a summary and its display status, or null (nothing to say: never ran, archived,
 * external). The live line only while the turn runs; the summary stays until the next turn. WP-159:
 * `needs-text-reply` shows "questions in text" instead of the summary. WP-167: an open decision says what the
 * user has to do (answer, review the plan, approve), an error its reason.
 */
export function sessionLine(summary: LineSummary, status: DisplayStatusKind): SessionLine | null {
  if (summary.archived || status === 'external') return null;
  // WP-159: the turn ended with questions in text – they replace the turn summary until answered.
  if (status === 'needs-text-reply' && summary.status.openTextQuestions > 0) {
    const count = summary.status.openTextQuestions;
    const preview = summary.textQuestionPreview?.trim() ?? '';
    return { kind: 'text-questions', count, preview: preview === '' ? null : preview, attention: true };
  }
  // WP-167: an open decision and a failure go before the live sentence and the last turn's summary.
  if (status === 'error') {
    const error = errorOf(summary);
    if (error !== null) return { kind: 'error', error, attention: true };
  }
  const decision = decisionLine(summary, status);
  if (decision !== null) return decision;
  const attention = ATTENTION.has(status);
  const activity = summary.activity;
  if (activity !== null) {
    if (activity.kind === 'claude') return { kind: 'claude', text: activity.text, attention };
    if (activity.kind === 'thinking') return { kind: 'thinking', attention };
    return {
      kind: 'tool',
      verb: activityVerb(activity.tool),
      tool: activity.tool,
      target: activity.target,
      attention,
    };
  }
  const turn = summary.turnSummary;
  if (turn === null) return null;
  return { kind: 'summary', text: turn.text, attention: attention || turn.needsAction };
}
