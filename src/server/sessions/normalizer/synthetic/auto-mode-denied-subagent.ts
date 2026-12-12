/**
 * Synthetic stream (fix/ablehnung-im-agenten): a background Agent keeps working after the turn's `result`;
 * auto mode denies one of its Bash calls. The `system/permission_denied` frame carries `agent_id` (no
 * `parent_tool_use_id`) – the denial item must still land inside the Agent card, next to the denied call,
 * not at top level below the turn footer.
 */
import type { FixtureEvent } from '../../../backend/fixture';
import {
  assistant,
  init,
  input,
  lifecycle,
  result,
  sequence,
  state,
  system,
  toolResult,
  uuid,
} from './build';

const PROMPT = uuid(500);
const AGENT = 'toolu_syn_bg_agent_1';
const BASH = 'toolu_syn_bg_denied_1';
const IN_AGENT = { parent_tool_use_id: AGENT };

export const events: FixtureEvent[] = sequence([
  input(PROMPT, 'Collect the material in the background'),
  state(1, 'running'),
  lifecycle(2, PROMPT, 'started'),
  init(3, { permissionMode: 'auto' }),
  assistant(4, 'msg_syn_bg_1', {
    type: 'tool_use',
    id: AGENT,
    name: 'Agent',
    input: {
      subagent_type: 'general-purpose',
      description: 'Collect material',
      prompt: 'Download the product pages',
      run_in_background: true,
    },
  }),
  system(5, 'task_started', {
    task_id: 'task-bg',
    tool_use_id: AGENT,
    description: 'Collect material',
    subagent_type: 'general-purpose',
    is_backgrounded: true,
    task_type: 'local_agent',
  }),
  toolResult(6, AGENT, [{ type: 'text', text: 'Async agent launched successfully.' }], {
    tool_use_result: { isAsync: true, status: 'async_launched', agentId: 'task-bg' },
  }),
  assistant(7, 'msg_syn_bg_2', { type: 'text', text: 'The agent is working in the background.' }),
  result(8),
  lifecycle(9, PROMPT, 'completed'),
  state(10, 'idle'),
  // After the turn: the background agent's call and its denial.
  assistant(
    11,
    'msg_syn_bg_3',
    {
      type: 'tool_use',
      id: BASH,
      name: 'Bash',
      input: { command: 'curl -A "Mozilla/5.0" https://shop.example/', description: 'Fetch the shop page' },
    },
    IN_AGENT,
  ),
  system(12, 'permission_denied', {
    tool_name: 'Bash',
    tool_use_id: BASH,
    agent_id: 'task-bg',
    decision_reason_type: 'classifier',
    decision_reason: 'Unauthorized Access',
    message: 'Permission for this action was denied by the Claude Code auto mode classifier.',
  }),
  toolResult(
    13,
    BASH,
    'Permission for this action was denied by the Claude Code auto mode classifier.',
    IN_AGENT,
    true,
  ),
]);
