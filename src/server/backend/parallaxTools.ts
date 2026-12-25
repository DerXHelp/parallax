/**
 * WP-165 (ADR-327): the in-process MCP server `parallax` – two tools with which Claude starts an
 * independent session in Parallax (`list_projects`, `start_session`) instead of running `claude` in a
 * shell. Only for sessions with Remote Control; the engine decides (`StartSessionRequest.hostTools`),
 * this module only maps `HostTools` to the SDK.
 *
 * `start_session` always asks the user: the server's policy `always_ask` covers allow rules and
 * `bypassPermissions`; `destructiveHint` keeps the auto mode's classifier from answering instead
 * (checked live with CLI 2.1.358 in the modes default, auto and bypassPermissions).
 *
 * The SDK's factories come in as a parameter: the SDK is loaded lazily (`loadAgentSdk`).
 */
import type {
  createSdkMcpServer,
  McpSdkServerConfigWithInstance,
  tool,
} from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { LIMITS } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { HostProjects, HostStartResult, HostTools, PermissionRequest } from './types';

/** The SDK functions the server is built with. */
export interface SdkMcpFactory {
  createSdkMcpServer: typeof createSdkMcpServer;
  tool: typeof tool;
}

export const PARALLAX_MCP_SERVER = 'parallax';
export const START_SESSION_TOOL = 'start_session';
export const LIST_PROJECTS_TOOL = 'list_projects';

/**
 * Longest first message. Far below the caps of the approval card (normalizer/limits.ts): the user always
 * sees everything that will be sent.
 */
export const START_PROMPT_MAX_CHARS = 10_000;

/**
 * Read-only and Parallax's own: answered without the user (`start_session` asks anyway). `source` is
 * `sdk` only for a server this host registered – never for one of the same name from a `.mcp.json`.
 */
export function isUnaskedParallaxTool(req: Pick<PermissionRequest, 'toolName' | 'mcpServer'>): boolean {
  return (
    req.toolName === `mcp__${PARALLAX_MCP_SERVER}__${LIST_PROJECTS_TOOL}` &&
    req.mcpServer?.source === 'sdk' &&
    req.mcpServer.name === PARALLAX_MCP_SERVER
  );
}

const setServersSchema = z.object({ errors: z.record(z.string(), z.string()) });

/** `setMcpServers` resolves also when the server could not be connected; null = it was. */
export function parallaxServerError(raw: unknown): string | null {
  const parsed = setServersSchema.safeParse(raw);
  return parsed.success ? (parsed.data.errors[PARALLAX_MCP_SERVER] ?? null) : null;
}

const INSTRUCTIONS =
  'This session runs in Parallax, an app that manages Claude Code sessions on this computer. When the user ' +
  `asks for a new or separate session or a new project with its own session, use ${START_SESSION_TOOL}; never ` +
  'start `claude` through a shell for that (the user could not see or reach that session).';

const START_DESCRIPTION =
  'Starts a new, independent Claude Code session in a folder on this computer. It appears in Parallax and, ' +
  'through Remote Control, in the Claude app; it shares nothing with this conversation. Use it only when the ' +
  `user asks for a new session or project. If the user did not name the full path, call ${LIST_PROJECTS_TOOL} ` +
  'first and pick the parent folder that fits the topic; ask the user when several fit or none does. The user ' +
  'confirms every call. Give the user the returned link.';

const LIST_DESCRIPTION =
  'Lists the project folders known to Parallax on this computer (most recently used first) and the parent ' +
  'folders they are in, to find the right place for a new project or an existing one by name.';

const startShape = {
  folder: z
    .string()
    .min(1)
    .max(LIMITS.pathChars)
    .describe('Absolute path of the project folder the session works in.'),
  create_folder: z
    .boolean()
    .default(false)
    .describe('Create the folder when it does not exist. Its parent folder must exist.'),
  title: z
    .string()
    .max(LIMITS.titleChars)
    .optional()
    .describe("Short title of the session; default: the folder's name."),
  prompt: z
    .string()
    .max(START_PROMPT_MAX_CHARS)
    .optional()
    .describe(
      'First message to the new session, with all context it needs. Leave it out when the user only wants the ' +
        'session to be ready.',
    ),
};

function errorText(error: ErrorPayload): string {
  const reason = error.params.reason;
  const detail = typeof reason === 'string' ? ` (${reason})` : '';
  switch (error.code) {
    case 'CWD_NOT_FOUND':
      return 'The folder or its parent folder does not exist.';
    case 'CWD_NOT_DIRECTORY':
      return 'The path is not a folder.';
    case 'PATH_REJECTED':
      return `Parallax does not accept this path${detail}. Use a plain absolute path on a local drive.`;
    case 'FOLDER_NOT_WRITABLE':
      return 'The folder could not be created: no write access to the parent folder.';
    default:
      return `${error.code}${detail}`;
  }
}

export function startResultText(result: HostStartResult): { text: string; isError: boolean } {
  if (!result.ok) {
    const { refusal } = result;
    switch (refusal.reason) {
      case 'remote_control_off':
        return {
          text: 'Not started: Remote Control is off for this session. The user can start a session in Parallax.',
          isError: true,
        };
      case 'limit':
        return {
          text: `Not started: at most ${String(refusal.max)} sessions can be started this way within ${String(refusal.minutes)} minutes. Do not retry; tell the user.`,
          isError: true,
        };
      case 'folder_missing':
        return {
          text: 'Not started: the folder does not exist. Check the path, or set create_folder if the user wants a new project.',
          isError: true,
        };
      case 'error':
        return { text: `Not started: ${errorText(refusal.error)}`, isError: true };
    }
  }
  const lines = [
    `Session "${result.title}" was created in ${result.folder} (${result.folderCreated ? 'new folder' : 'existing folder'}).`,
  ];
  if (result.startError !== null) {
    lines.push(`It could not be started: ${errorText(result.startError)}. The user sees it in Parallax.`);
    return { text: lines.join('\n'), isError: true };
  }
  switch (result.remote) {
    case 'connected':
      lines.push('Remote Control is connected: it is in the session list of the Claude app.');
      break;
    case 'pending':
      lines.push('Remote Control is still connecting; it should appear in the Claude app shortly.');
      break;
    case 'failed':
      lines.push(
        `It runs in Parallax, but Remote Control could not connect${result.remoteError === null ? '' : `: ${errorText(result.remoteError)}`}. It is not reachable from the Claude app.`,
      );
      break;
  }
  if (result.sessionUrl !== null) lines.push(`Link: ${result.sessionUrl}`);
  return { text: lines.join('\n'), isError: false };
}

export function projectsText(projects: HostProjects): string {
  if (projects.folders.length === 0) return 'Parallax knows no projects yet. Ask the user for the folder.';
  return JSON.stringify(
    {
      parent_folders: projects.parents.map((p) => ({ folder: p.folder, projects: p.projects })),
      projects: projects.folders,
      ...(projects.truncated ? { note: 'Only the most recent projects are listed.' } : {}),
    },
    null,
    1,
  );
}

/** A new server instance (one per process: the SDK connects it to that process). */
export function createParallaxServer(sdk: SdkMcpFactory, tools: HostTools): McpSdkServerConfigWithInstance {
  const server = sdk.createSdkMcpServer({
    name: PARALLAX_MCP_SERVER,
    version: '1.0.0',
    instructions: INSTRUCTIONS,
    tools: [
      sdk.tool(
        LIST_PROJECTS_TOOL,
        LIST_DESCRIPTION,
        {},
        () => Promise.resolve({ content: [{ type: 'text', text: projectsText(tools.listProjects()) }] }),
        { annotations: { title: 'List Parallax projects', readOnlyHint: true, openWorldHint: false } },
      ),
      sdk.tool(
        START_SESSION_TOOL,
        START_DESCRIPTION,
        startShape,
        async (args) => {
          const { text, isError } = startResultText(
            await tools.startSession({
              folder: args.folder,
              createFolder: args.create_folder,
              title: args.title ?? null,
              prompt: args.prompt ?? null,
            }),
          );
          return { content: [{ type: 'text', text }], isError };
        },
        {
          // Otherwise it hides behind the tool search and Claude takes the shell instead.
          alwaysLoad: true,
          annotations: {
            title: 'Start a Parallax session',
            readOnlyHint: false,
            destructiveHint: true,
            openWorldHint: false,
          },
        },
      ),
    ],
  });
  return { ...server, tools: [{ name: START_SESSION_TOOL, permission_policy: 'always_ask' }] };
}
