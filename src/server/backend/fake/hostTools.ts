/**
 * WP-165: `fake:start-session <folder> [| <first message>]` – Claude calls `start_session` of the MCP
 * server `parallax` (create_folder on): the approval every call needs, then the engine's real
 * `HostTools`; the tool result and the answer carry the text the SdkBackend would return. Without the
 * tools (Remote Control off at the start and since) the answer says so.
 */
import { PARALLAX_MCP_SERVER, START_SESSION_TOOL, startResultText } from '../parallaxTools';
import {
  events,
  streamedText,
  toolResultMessage,
  toolUseBlock,
  turnClose,
  turnOpen,
  type DslContext,
} from './dsl';
import { CANCEL_DENY, abortedByDecision, answerTurn, ask, type Turn } from './turn';
import type { FakeScriptContext } from './types';

export const FAKE_START_SESSION_KEYWORD = 'fake:start-session';
export const FAKE_NO_HOST_TOOLS_TEXT = 'I have no tool to start a Parallax session (fake).';

export async function startSession(
  ctx: FakeScriptContext,
  c: DslContext,
  turn: Turn,
  text: string,
): Promise<void> {
  const tools = ctx.hostTools;
  if (tools === null) return answerTurn(ctx, c, turn, FAKE_NO_HOST_TOOLS_TEXT);
  const [folder = '', prompt = ''] = text
    .slice(FAKE_START_SESSION_KEYWORD.length)
    .split('|')
    .map((part) => part.trim());
  const toolName = `mcp__${PARALLAX_MCP_SERVER}__${START_SESSION_TOOL}`;
  const input = { folder, create_folder: true, ...(prompt === '' ? {} : { prompt }) };
  const toolUseId = ctx.ids.toolUseId();
  await ctx.play(events(turnOpen(c, turn.prompt), toolUseBlock(c, toolName, input, { toolUseId })));
  const answer = await ask(ctx, c, turn, toolName, input, toolUseId, {});
  if (CANCEL_DENY(answer)) return abortedByDecision(ctx, c, turn);
  const result =
    answer.behavior === 'deny'
      ? { text: answer.message, isError: true }
      : startResultText(
          await tools.startSession({ folder, createFolder: true, title: null, prompt: prompt || null }),
        );
  turn.toolUseId = null;
  await ctx.play(
    events(
      toolResultMessage(c, toolUseId, result.text, { isError: result.isError }),
      streamedText(c, result.text),
      turnClose(c, turn.prompt, { result: { result: result.text } }),
    ),
  );
}
