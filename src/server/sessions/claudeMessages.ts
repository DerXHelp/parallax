/**
 * WP-130 (ADR-274): what Claude addresses to the user directly – a `PushNotification` (its text) and
 * a file it sends unasked (`SendUserFile` with `status: 'proactive'`: the first line of the caption,
 * else the file names). Both become a notification of the kind `message` with that text as its
 * second line. A `SendUserFile` answering the user (`status: 'normal'`) is no message: the user is
 * waiting for it, the end of the turn notifies anyway.
 *
 * Only calls of the main agent, finished without an error (`status 'done'`); each tool call once
 * (`ClaudeMessageTracker`, per process – the live stream never repeats an older call). The CLI's
 * own verdict in the result ("not sent": the user is at the terminal) does not count: in Parallax
 * the channel choice decides with the windows' presence (notifier.ts).
 */
import { z } from 'zod';
import { LIMITS } from '@shared/common';
import type { ToolCallItem } from '@shared/model';
import { pathFlavorOfShape, pathRules } from '@shared/paths';
import type { SessionOp } from '@shared/protocol';

export interface ClaudeMessage {
  toolUseId: string;
  /** The second line of the notification; null = none (no text, the kind's line alone). */
  body: string | null;
}

/** Tool calls remembered per process at most (the oldest is forgotten first). */
export const CLAUDE_MESSAGE_SEEN_MAX = 256;

/** Tolerant inputs (zod at the boundary): unknown fields pass, non-strings in `files` are skipped. */
const pushInputSchema = z.object({ message: z.string().optional() });
const sendInputSchema = z.object({
  files: z.array(z.unknown()).optional(),
  caption: z.string().optional(),
  status: z.string().optional(),
});

/**
 * One line, whitespace collapsed, at most `LIMITS.notificationBodyChars` UTF-16 units – what the
 * protocol schema counts – with "…"; never splits a surrogate pair. Empty → null.
 */
export function messageBody(text: string): string | null {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line === '') return null;
  const max = LIMITS.notificationBodyChars;
  if (line.length <= max) return line;
  let cut = '';
  for (const char of line) {
    if (cut.length + char.length > max - 1) break;
    cut += char;
  }
  return `${cut}…`;
}

function fileName(name: string): string {
  const base = pathRules(pathFlavorOfShape(name)).baseName(name);
  return base === '' ? name : base;
}

/** The message of one finished tool call, or null (another tool, not proactive, failed, a subagent). */
export function claudeMessageOf(item: ToolCallItem): ClaudeMessage | null {
  if (item.parentToolUseId !== null || item.status !== 'done') return null;
  if (item.result === null || item.result.isError) return null;
  if (item.toolName === 'PushNotification') {
    const input = pushInputSchema.safeParse(item.input);
    if (!input.success) return null;
    return { toolUseId: item.toolUseId, body: messageBody(input.data.message ?? '') };
  }
  if (item.toolName !== 'SendUserFile') return null;
  const input = sendInputSchema.safeParse(item.input);
  if (!input.success || input.data.status !== 'proactive') return null;
  const caption = (input.data.caption ?? '').split(/\r?\n/)[0] ?? '';
  const files = (input.data.files ?? []).filter(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );
  return {
    toolUseId: item.toolUseId,
    body: messageBody(caption) ?? messageBody(files.map(fileName).join(', ')),
  };
}

/** The new messages of a batch of ops – each tool call once per tracker (one per process). */
export class ClaudeMessageTracker {
  private readonly seen = new Set<string>();

  constructor(private readonly max = CLAUDE_MESSAGE_SEEN_MAX) {}

  take(ops: readonly SessionOp[]): ClaudeMessage[] {
    const messages: ClaudeMessage[] = [];
    for (const op of ops) {
      if (op.op !== 'item.upsert' || op.item.kind !== 'tool_call') continue;
      const message = claudeMessageOf(op.item);
      if (message === null || this.seen.has(message.toolUseId)) continue;
      this.seen.add(message.toolUseId);
      if (this.seen.size > this.max) {
        const [oldest] = this.seen;
        if (oldest !== undefined) this.seen.delete(oldest);
      }
      messages.push(message);
    }
    return messages;
  }
}
