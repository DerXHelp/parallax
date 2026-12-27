/**
 * Step 4 of `pnpm cli-check` (WP-169, ADR-331): does a Parallax session have what a real console
 * session of the same `claude` has? Pure part: what a session offers (read from its transcript), the
 * menu lines of the console, the comparison. The two live sessions: `paritySessions.ts`.
 *
 * Every other step compares the CLI with an earlier CLI; none of them sees a function that only the
 * console has. Here each gap is a deviation unless it is listed with its reason (`KNOWN_GAPS`, for
 * commands `CONSOLE_COMMANDS` in `src/shared/consoleCommands.ts`). `--accept` does not take a new gap over
 * (`parityBlocksAccept`), and a comparison that did not come about is a deviation, too.
 */
import { z } from 'zod';
import { CONSOLE_COMMANDS } from '@shared/consoleCommands';
import type { Finding } from './compare';

export const inventorySchema = z.object({
  commands: z.array(z.string()),
  tools: z.array(z.string()),
  servers: z.array(z.string()),
  agents: z.array(z.string()),
  skills: z.array(z.string()),
});
export type Inventory = z.infer<typeof inventorySchema>;

export const parityResultSchema = z.object({
  console: inventorySchema.nullable(),
  parallax: inventorySchema.nullable(),
  /** Why there is no comparison (English); null = both sessions were read. */
  detail: z.string().nullable(),
  costUsd: z.number(),
});
export type ParityResult = z.infer<typeof parityResultSchema>;

export type ParityArea = 'tools' | 'servers' | 'agents' | 'skills';

/**
 * What only the console has and no setting or variable of the CLI brings into an Agent SDK session
 * (checked live with CLI 2.1.358). "Continue in terminal" reaches all of it. A new entry needs the
 * same check first: is there a switch (like `CLAUDE_CODE_ARTIFACT`)?
 */
export const KNOWN_GAPS: Readonly<Record<ParityArea, Readonly<Record<string, string>>>> = {
  tools: {
    EndConversation: 'not available in the Agent SDK (documented); depends on the model',
  },
  servers: {
    'claude-code-remote': 'built into the console only (list_events)',
    'plugin_claude-platform_docs': 'built-in plugin of the console',
  },
  agents: {
    'claude-code-guide': 'explains the console itself; the CLI leaves it out for the Agent SDK',
  },
  skills: {
    'claude-in-chrome': 'needs the browser connection of the console (/chrome)',
    'ship-local': 'bundled with the console only',
    steward: 'bundled with the console only',
  },
};

/** A menu with fewer commands was not read completely (CLI 2.1.358 offers 133). */
export const MIN_CONSOLE_COMMANDS = 60;

/** One spelling per server: `claude.ai Docs` in lists, `claude_ai_Docs` in tool names. */
export function serverKey(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** `mcp__<server>__<tool>` → server, else null. */
export function serverOfTool(tool: string): string | null {
  return /^mcp__(.+?)__/.exec(tool)?.[1] ?? null;
}

const names = z.array(z.string()).catch([]);
const attachmentSchema = z.looseObject({
  type: z.string(),
  addedNames: names,
  surfacedNames: names,
  addedTypes: names,
  names,
  tools: z.array(z.looseObject({ name: z.string() })).catch([]),
});
const lineSchema = z.looseObject({
  type: z.string().optional(),
  entrypoint: z.string().optional(),
  attachment: attachmentSchema.optional().catch(undefined),
  message: z
    .looseObject({
      id: z.string().optional(),
      usage: z
        .looseObject({
          input_tokens: z.number().catch(0),
          cache_creation_input_tokens: z.number().catch(0),
          cache_read_input_tokens: z.number().catch(0),
          output_tokens: z.number().catch(0),
        })
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
});

export interface TranscriptView {
  /** `cli` = the console. */
  entrypoint: string | null;
  inventory: Omit<Inventory, 'commands'>;
  /** Answers of the model. */
  answers: number;
  /** Tokens weighted like prices (cache write 2, cache read 0.1, output 5): relates two sessions. */
  weight: number;
}

/** What the CLI told the model of a session: tools, servers, agents, skills (its own transcript). */
export function readTranscript(text: string): TranscriptView {
  const tools = new Set<string>();
  const servers = new Set<string>();
  const agents = new Set<string>();
  const skills = new Set<string>();
  const answers = new Map<string, number>();
  let entrypoint: string | null = null;
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      continue;
    }
    const parsed = lineSchema.safeParse(json);
    if (!parsed.success) continue;
    const { attachment, message } = parsed.data;
    entrypoint ??= parsed.data.entrypoint ?? null;
    if (parsed.data.type === 'assistant' && message?.usage !== undefined) {
      const u = message.usage;
      answers.set(
        message.id ?? String(answers.size),
        u.input_tokens + 2 * u.cache_creation_input_tokens + 0.1 * u.cache_read_input_tokens + 5 * u.output_tokens,
      );
    }
    if (attachment === undefined) continue;
    if (attachment.type === 'deferred_tools_delta') {
      for (const name of [...attachment.addedNames, ...attachment.surfacedNames]) tools.add(name);
    } else if (attachment.type === 'prompt_snapshot') {
      for (const tool of attachment.tools) tools.add(tool.name);
    } else if (attachment.type === 'mcp_instructions_delta') {
      for (const name of attachment.addedNames) servers.add(serverKey(name));
    } else if (attachment.type === 'agent_listing_delta') {
      for (const name of attachment.addedTypes) agents.add(name);
    } else if (attachment.type === 'skill_listing') {
      for (const name of attachment.names) skills.add(name);
    }
  }
  for (const tool of tools) {
    const server = serverOfTool(tool);
    if (server !== null) servers.add(serverKey(server));
  }
  return {
    entrypoint,
    inventory: { tools: [...tools].sort(), servers: [...servers].sort(), agents: [...agents].sort(), skills: [...skills].sort() },
    answers: answers.size,
    weight: [...answers.values()].reduce((sum, value) => sum + value, 0),
  };
}

const MENU_LINE = /^\s*(❯)?\s*\/([a-z_][\w:.-]*)(?: \(([^)]*)\))?\s{2,}\S/;

/** The commands on a screen of the console with its open slash menu, and the selected one. */
export function menuLines(screen: readonly string[]): { commands: string[]; selected: string | null } {
  const commands: string[] = [];
  let selected: string | null = null;
  for (const line of screen) {
    const match = MENU_LINE.exec(line);
    const name = match?.[2];
    if (name === undefined) continue;
    commands.push(name);
    if (match?.[1] !== undefined) selected = name;
  }
  return { commands, selected };
}

export interface ParityGaps {
  /** Only in the console, not explained. */
  missing: { area: ParityArea | 'commands'; names: string[] }[];
  /** Listed as a gap, but the Parallax session has it now. */
  closed: string[];
}

export function parityGaps(consoleSide: Inventory, parallax: Inventory): ParityGaps {
  const missing: ParityGaps['missing'] = [];
  const closed: string[] = [];
  const offered = new Set(parallax.commands);
  const commands = consoleSide.commands.filter(
    (name) => !offered.has(name) && !Object.hasOwn(CONSOLE_COMMANDS, name),
  );
  if (commands.length > 0) missing.push({ area: 'commands', names: commands });
  for (const [name, coverage] of Object.entries(CONSOLE_COMMANDS)) {
    if (coverage === 'terminal' && offered.has(name)) closed.push(`/${name}`);
  }
  for (const area of ['tools', 'servers', 'agents', 'skills'] as const) {
    const known = KNOWN_GAPS[area];
    const own = new Set(parallax[area]);
    const gaps = consoleSide[area].filter((name) => {
      if (own.has(name) || Object.hasOwn(known, name)) return false;
      // The tools of a missing server: the server is the gap.
      const server = area === 'tools' ? serverOfTool(name) : null;
      return server === null || parallax.servers.includes(serverKey(server));
    });
    if (gaps.length > 0) missing.push({ area, names: gaps });
    closed.push(...Object.keys(known).filter((name) => own.has(name)));
  }
  return { missing, closed };
}

const GAP_HINT =
  'Only the real console has this. Look for a switch (settings, variable, SDK option) and set it in ' +
  'backend/sdkOptions.ts; a command goes into src/shared/consoleCommands.ts. Only without a switch: ' +
  'KNOWN_GAPS (scripts/cli-check/parity.ts) with the reason. --accept does not take it over.';

/** Findings of the step; `null` = it never ran (also a deviation: no silent pass). */
export function compareParity(parity: ParityResult | null): Finding[] {
  if (parity === null || parity.console === null || parity.parallax === null) {
    return [
      {
        area: 'parity',
        level: 'deviation',
        title: `parity with the console: NOT checked – ${parity?.detail ?? 'the step did not run'}`,
        added: [],
        removed: [],
        hint: 'scripts/cli-check/paritySessions.ts (menu or transcript format of the CLI changed?).',
      },
    ];
  }
  const { missing, closed } = parityGaps(parity.console, parity.parallax);
  const findings: Finding[] = missing.map(({ area, names: gap }) => ({
    area: `parity.${area}`,
    level: 'deviation',
    title: `parity with the console, ${area} missing in Parallax: ${gap.join(', ')}`,
    added: gap,
    removed: [],
    hint: GAP_HINT,
  }));
  if (closed.length > 0) {
    findings.push({
      area: 'parity.closed',
      level: 'note',
      title: `parity with the console, no gap any more: ${closed.join(', ')}`,
      added: [],
      removed: closed,
      hint: 'Remove it from KNOWN_GAPS or CONSOLE_COMMANDS.',
    });
  }
  return findings;
}

/** `--accept` takes changes of the CLI over, never a gap to the console. */
export function parityBlocksAccept(findings: readonly Finding[]): boolean {
  return findings.some((finding) => finding.level === 'deviation' && /^parity(\.|$)/.test(finding.area));
}
