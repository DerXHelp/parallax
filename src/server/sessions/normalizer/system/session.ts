/** `system/*` messages about the session itself: init, status, title, commands (split from live.ts in WP-167). */
import {
  parseEffortLevel,
  parsePermissionMode,
  unknownEnumCountKey,
  type EffortLevel,
  type PermissionMode,
} from '@shared/common';
import type { SessionInitInfo, SlashCommandInfo } from '@shared/model';
import {
  commandsChangedMessageSchema,
  elicitationCompleteMessageSchema,
  initMessageSchema,
  sessionStateMessageSchema,
  statusMessageSchema,
  titleChangedMessageSchema,
} from '../sdk-schemas';
import { handler, type LiveParts, type SystemHandler } from './handler';

/** MCP server status values that mean "not approved / not loaded" (C.5; heuristic, see WP-12.md). */
const NOT_APPROVED_MCP_STATUS: ReadonlySet<string> = new Set(['disabled', 'needs-approval', 'rejected']);

const LIFECYCLE_CAPABILITY = 'msg_lifecycle_v1';

function readPermissionMode(live: LiveParts, value: unknown): PermissionMode | null {
  const mode = parsePermissionMode(value);
  if (mode === null && typeof value === 'string')
    live.state.countUnknown(unknownEnumCountKey('permissionMode', value));
  return mode;
}

function readEffort(live: LiveParts, value: unknown): EffortLevel | null {
  if (value === undefined || value === null) return null;
  const effort = parseEffortLevel(value);
  if (effort === null && typeof value === 'string')
    live.state.countUnknown(unknownEnumCountKey('effort', value));
  return effort;
}

const init: SystemHandler = ({ raw, out }, live) => {
  const parsed = initMessageSchema.safeParse(raw);
  if (!parsed.success || parsed.data.session_id.length > 100) {
    live.state.countUnknown('invalid:system/init');
    return;
  }
  const i = parsed.data;
  const permissionMode = readPermissionMode(live, i.permissionMode);
  const capabilities = i.capabilities ?? [];
  const info: SessionInitInfo = {
    sessionId: i.session_id,
    cwd: i.cwd ?? '',
    model: i.model ?? '',
    permissionMode,
    apiKeySource: i.apiKeySource ?? '',
    cliVersion: i.claude_code_version ?? '',
    tools: i.tools ?? [],
    slashCommands: i.slash_commands ?? [],
    terminalSlashCommands: i.terminal_slash_commands ?? [],
    mcpServers: (i.mcp_servers ?? []).map((s) => ({
      name: s.name,
      status: s.status,
      source: s.source ?? null,
    })),
    skills: i.skills ?? [],
    agents: i.agents ?? [],
    plugins: (i.plugins ?? []).map((p) => ({ name: p.name, version: p.version ?? null })),
    capabilities,
    outputStyle: i.output_style ?? null,
    fastModeState: i.fast_mode_state ?? null,
    effort: readEffort(live, i.effort),
  };
  const json = JSON.stringify(info);
  if (json !== live.system.lastInitJson) {
    live.system.lastInitJson = json;
    out.detail.init = info;
  }
  live.prompts.lifecycleSupported = capabilities.includes(LIFECYCLE_CAPABILITY);
  out.signals.push({
    type: 'init',
    sessionId: info.sessionId,
    model: info.model,
    permissionMode,
    cliVersion: info.cliVersion,
    apiKeySource: info.apiKeySource,
    capabilities,
  });
  const notApproved = info.mcpServers
    .filter((s) => NOT_APPROVED_MCP_STATUS.has(s.status) && (s.source ?? '').startsWith('project'))
    .map((s) => s.name)
    .sort();
  const key = notApproved.join('\n');
  if (key !== live.system.notApprovedKey) {
    live.system.notApprovedKey = key;
    out.signals.push({ type: 'mcp_servers', notApproved });
  }
};

const status: SystemHandler = handler(statusMessageSchema, (data, { out }, live) => {
  const compacting = data.status === 'compacting';
  if (compacting !== live.system.compacting) {
    live.system.compacting = compacting;
    out.signals.push({ type: 'compacting', active: compacting });
  }
  if (data.permissionMode !== undefined && data.permissionMode !== null) {
    out.signals.push({ type: 'permission_mode', mode: readPermissionMode(live, data.permissionMode) });
  }
  live.prompts.fallbackPrompts(data.user_message_uuids, out);
});

const sessionStateChanged: SystemHandler = handler(sessionStateMessageSchema, (data, { out }, live) => {
  const state = data.state;
  if (state === 'running' || state === 'requires_action' || state === 'idle') {
    out.signals.push({ type: 'session_state', state });
  } else {
    live.state.countUnknown(`system/session_state_changed:${state.slice(0, 50)}`);
  }
});

const sessionTitleChanged: SystemHandler = handler(titleChangedMessageSchema, (data, { out }) => {
  out.signals.push({ type: 'title_changed', title: data.title });
});

const commandsChanged: SystemHandler = handler(commandsChangedMessageSchema, (data, { out }) => {
  const commands: SlashCommandInfo[] = data.commands.map((cmd) => ({
    name: cmd.name,
    description: cmd.description ?? '',
    argumentHint: cmd.argumentHint ?? '',
    aliases: cmd.aliases ?? [],
    builtin: cmd.builtin ?? false,
  }));
  out.detail.commands = commands;
});

const elicitationComplete: SystemHandler = handler(elicitationCompleteMessageSchema, (data, { out }) => {
  // WP-112 (ADR-256): the engine closes the matching open URL-mode request.
  out.signals.push({
    type: 'elicitation_complete',
    serverName: data.mcp_server_name,
    elicitationId: data.elicitation_id,
  });
});

const vcsStateChanged: SystemHandler = ({ out }) => {
  out.signals.push({ type: 'vcs_changed' });
};

export const SESSION_HANDLERS: Readonly<Record<string, SystemHandler>> = {
  init,
  status,
  session_state_changed: sessionStateChanged,
  session_title_changed: sessionTitleChanged,
  commands_changed: commandsChanged,
  elicitation_complete: elicitationComplete,
  // Known and meaningless here: neither counted nor shown.
  thinking_tokens: () => undefined,
  vcs_state_changed: vcsStateChanged,
};
