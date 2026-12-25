import { z } from 'zod';
import type { JsonValue } from '@shared/common';

/** WP-165 (ADR-327): the tool of Parallax's own MCP server that starts a session (backend/parallaxTools.ts). */
export const START_SESSION_TOOL_NAME = 'mcp__parallax__start_session';

const inputSchema = z.object({
  folder: z.string().min(1),
  create_folder: z.boolean().default(false),
  title: z.string().optional(),
  prompt: z.string().optional(),
});

export interface StartSessionInput {
  folder: string;
  createFolder: boolean;
  title: string | null;
  prompt: string | null;
}

const textOrNull = (text: string | undefined): string | null =>
  text === undefined || text.trim() === '' ? null : text;

/** The input of `start_session`; null = another tool or an unreadable input (the card shows JSON). */
export function startSessionInput(toolName: string, input: JsonValue): StartSessionInput | null {
  if (toolName !== START_SESSION_TOOL_NAME) return null;
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return null;
  const { folder, create_folder: createFolder, title, prompt } = parsed.data;
  return { folder, createFolder, title: textOrNull(title), prompt: textOrNull(prompt) };
}
