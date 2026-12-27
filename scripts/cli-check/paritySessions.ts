/**
 * Step 4 of `pnpm cli-check` (WP-169), live part: the same folder, the same user settings, Haiku –
 * once as a real console (pseudo terminal of the embedded terminal, screen read with xterm) and once
 * as a Parallax session (`buildQueryOptions` unchanged, Remote Control on). The console lists its slash
 * menu (no cost) and answers one prompt; the Parallax session answers two, because servers may still
 * connect during the first. What each offers comes from the transcripts the CLI writes.
 *
 * Unlike the probe nothing is isolated: settings, plugins and connectors of the user count, that is
 * what a session has. No tool runs (denied; the prompts need none). The folder is an own, empty temp
 * folder; the trust question of the console is answered with yes for it.
 */
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { LaunchSpec } from '../../src/server/claude/ports';
import { withTimeout } from '../../src/server/backend/sdkBackend';
import { buildQueryOptions } from '../../src/server/backend/sdkOptions';
import { createSpawner } from '../../src/server/backend/spawn';
import { sleep } from '../../src/server/lib/async';
import { killProcessTree, spawnHidden } from '../../src/server/lib/process';
import { createPlatformPty } from '../../src/server/terminal/platformPty';
import { projectDirName } from './cleanup';
import {
  menuLines,
  MIN_CONSOLE_COMMANDS,
  readTranscript,
  serverKey,
  type Inventory,
  type ParityResult,
  type TranscriptView,
} from './parity';
import { probeGuard, type ProbeTrace } from './probe';
import { REMOTE_CONTROL_PROBE_NAME, type RemoteControlProbeHandle } from './remoteControl';

const PROMPT = 'Reply with exactly: OK';
const COLS = 200;
const ROWS = 60;
const SESSION_MS = 120_000;

export interface ParityOptions {
  launch: LaunchSpec;
  consoleEnv: Readonly<Record<string, string | undefined>>;
  /** Own, empty scratch folder. */
  cwd: string;
  configDir: string;
  entryId: string;
  budgetUsd: number;
  repoRoot: string;
  log: (line: string) => void;
}

interface Screen {
  write(data: string): void;
  buffer: { active: { getLine(y: number): { translateToString(trim: boolean): string } | undefined } };
}

/** xterm without a page: only its parser and buffer are used. */
async function createScreen(repoRoot: string): Promise<Screen> {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.window ??= globalThis;
  scope.self ??= globalThis;
  const file = path.join(repoRoot, 'node_modules', '@xterm', 'xterm', 'lib', 'xterm.mjs');
  const module = (await import(pathToFileURL(file).href)) as {
    Terminal: new (options: Record<string, unknown>) => Screen;
  };
  return new module.Terminal({ cols: COLS, rows: ROWS, scrollback: 0, allowProposedApi: true });
}

/** The transcripts of the folder (one per session). */
async function transcripts(options: ParityOptions): Promise<TranscriptView[]> {
  const dir = path.join(options.configDir, 'projects', projectDirName(options.cwd));
  const files = await readdir(dir).catch(() => []);
  const views: TranscriptView[] = [];
  for (const file of files) {
    if (file.endsWith('.jsonl')) views.push(readTranscript(await readFile(path.join(dir, file), 'utf8')));
  }
  return views;
}

const isConsole = (view: TranscriptView): boolean => view.entrypoint === 'cli';

/** The commands of the console's slash menu; afterwards one prompt, so the CLI writes its transcript. */
async function runConsole(options: ParityOptions): Promise<string[]> {
  const platform = createPlatformPty();
  if (platform.pty === null) throw new Error(`no pseudo terminal (${platform.unavailableReason})`);
  const screen = await createScreen(options.repoRoot);
  const decoder = new TextDecoder();
  const terminal = platform.pty.spawn({
    executablePath: options.launch.executablePath,
    args: ['--model', 'haiku'],
    cwd: options.cwd,
    env: options.consoleEnv,
    cols: COLS,
    rows: ROWS,
  });
  const timer = setInterval(() => {
    for (let part = terminal.read(65_536); part !== null && part.length > 0; part = terminal.read(65_536)) {
      screen.write(decoder.decode(part, { stream: true }));
    }
  }, 15);
  const lines = (): string[] =>
    Array.from({ length: ROWS }, (_, y) => screen.buffer.active.getLine(y)?.translateToString(true) ?? '');
  const until = async (what: string, ms: number, done: () => boolean | Promise<boolean>): Promise<void> => {
    const end = Date.now() + ms;
    while (!(await done())) {
      if (terminal.exitCode() !== null) throw new Error(`the console ended (${what})`);
      if (Date.now() > end) throw new Error(`the console did not get to: ${what}`);
      await sleep(150);
    }
  };
  try {
    // The trust question preselects "No"; the folder is ours and empty.
    let trusted = false;
    await until('the prompt', 45_000, async () => {
      const text = lines().join('\n');
      if (/❯.*No, exit/.test(text)) {
        terminal.write('\x1b[B');
        await sleep(500);
      } else if (!trusted && /❯.*Yes/.test(text)) {
        trusted = true;
        terminal.write('\r');
        await sleep(1500);
      } else if (/^\s*❯/m.test(text)) {
        return true;
      }
      return false;
    });
    await sleep(3000);
    terminal.write('/');
    await until('the slash menu', 15_000, () => menuLines(lines()).selected !== null);
    await sleep(1500);
    const commands = new Set<string>();
    const first = menuLines(lines()).selected;
    for (let press = 0; press < 600; press += 1) {
      const view = menuLines(lines());
      for (const name of view.commands) commands.add(name);
      if (press > 5 && view.selected === first) break;
      terminal.write('\x1b[B');
      await sleep(70);
    }
    if (commands.size < MIN_CONSOLE_COMMANDS) {
      throw new Error(`the slash menu was not read completely (${String(commands.size)} commands)`);
    }
    // Close the menu, empty the field, one prompt.
    terminal.write('\x1b');
    await sleep(600);
    terminal.write('\x7f');
    await sleep(400);
    terminal.write(PROMPT);
    await sleep(600);
    terminal.write('\r');
    await until('an answer', SESSION_MS, async () =>
      (await transcripts(options)).some((view) => isConsole(view) && view.answers > 0),
    );
    await sleep(1000);
    return [...commands].sort();
  } finally {
    clearInterval(timer);
    terminal.close();
  }
}

const head = z.looseObject({ type: z.string(), subtype: z.string().optional(), session_id: z.string().optional() });
const initSchema = z.looseObject({ slash_commands: z.array(z.string()).catch([]), skills: z.array(z.string()).catch([]) });
const resultSchema = z.looseObject({ total_cost_usd: z.number().catch(0) });

/** The Parallax session: commands, connected servers and their tools as the SDK reports them. */
async function runParallax(
  options: ParityOptions,
  trace: ProbeTrace,
): Promise<{ inventory: Inventory; costUsd: number }> {
  const child: { pid: number | null; exited: boolean } = { pid: null, exited: false };
  const abort = new AbortController();
  const next: (() => void)[] = [];
  const signal = (): Promise<void> => new Promise((resolve) => next.push(resolve));
  const message = (): SDKUserMessage => ({
    type: 'user',
    message: { role: 'user', content: PROMPT },
    parent_tool_use_id: null,
    uuid: randomUUID(),
  });
  const second = signal();
  const end = signal();
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield message();
    await second;
    yield message();
    await end;
  }
  const deny = () => Promise.resolve({ behavior: 'deny' as const, message: 'cli-check: no tools.' });
  const sdkOptions = buildQueryOptions(
    {
      entryId: options.entryId,
      cwd: options.cwd,
      launch: options.launch,
      resumeSessionId: null,
      model: 'haiku',
      permissionMode: 'default',
      effort: null,
      promptSuggestions: false,
      canUseTool: deny,
    },
    {
      canUseTool: deny,
      stderr: () => undefined,
      spawn: createSpawner({
        spawn: spawnHidden,
        killProcessTree,
        now: () => new Date(),
        expectedCommand: options.launch.executablePath,
        onSpawned: (value) => {
          child.pid = value;
        },
        onStderr: () => undefined,
        onExit: () => {
          child.exited = true;
        },
        onError: () => {
          child.exited = true;
        },
      }),
    },
  );
  sdkOptions.abortController = abort;
  const q = query({ prompt: input(), options: sdkOptions });
  const remote = q as unknown as RemoteControlProbeHandle;
  const inventory: Inventory = { commands: [], tools: [], servers: [], agents: [], skills: [] };
  let costUsd = 0;
  let turns = 0;
  const run = async (): Promise<void> => {
    // Remote Control brings tools of its own; a failure shows up as a gap, never silently.
    await remote.enableRemoteControl?.(true, REMOTE_CONTROL_PROBE_NAME).catch(() => undefined);
    for await (const raw of q) {
      const stop = probeGuard(raw, options.budgetUsd);
      if (stop !== null) throw stop;
      const parsed = head.safeParse(raw);
      if (!parsed.success) continue;
      if (parsed.data.session_id !== undefined) trace.sessionIds.add(parsed.data.session_id);
      if (parsed.data.type === 'system' && parsed.data.subtype === 'init') {
        const init = initSchema.parse(raw);
        inventory.commands.push(...init.slash_commands);
        inventory.skills.push(...init.skills);
      }
      if (parsed.data.type !== 'result') continue;
      costUsd = resultSchema.parse(raw).total_cost_usd;
      turns += 1;
      // Servers connect in the background; the second turn sees them.
      await sleep(5000);
      if (turns === 1) {
        next[0]?.();
        continue;
      }
      for (const server of await q.mcpServerStatus()) {
        if (server.status !== 'connected') continue;
        const key = serverKey(server.name);
        inventory.servers.push(key);
        inventory.tools.push(...(server.tools ?? []).map((tool) => `mcp__${key}__${tool.name}`));
      }
      const { commands } = await q.initializationResult();
      for (const command of commands) inventory.commands.push(command.name, ...(command.aliases ?? []));
      return;
    }
    throw new Error('the Parallax session ended early');
  };
  try {
    await withTimeout(run(), SESSION_MS, 'parity session');
  } finally {
    await withTimeout(
      Promise.resolve(remote.enableRemoteControl?.(false)),
      10_000,
      'remote control off',
    ).catch(() => undefined);
    for (const resolve of next) resolve();
    q.close();
    for (let wait = 0; wait < 50 && !child.exited; wait += 1) await sleep(200);
    if (!child.exited && child.pid !== null) await killProcessTree(child.pid);
  }
  return { inventory, costUsd };
}

const merged = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])].sort();

/** Never throws: what went wrong is `detail` – a finding of its own (`compareParity`). */
export async function runParity(options: ParityOptions, trace: ProbeTrace): Promise<ParityResult> {
  const result: ParityResult = { console: null, parallax: null, detail: null, costUsd: 0 };
  try {
    options.log('cli-check: parity – slash menu and one turn of a real console …');
    const commands = await runConsole(options);
    options.log(`cli-check: parity – ${String(commands.length)} console commands; Parallax session …`);
    const own = await runParallax(options, trace);
    result.costUsd = own.costUsd;
    const views = await transcripts(options);
    const consoleView = views.find((view) => isConsole(view) && view.answers > 0);
    const ownView = views.find((view) => !isConsole(view) && view.answers > 0);
    if (consoleView === undefined || ownView === undefined) throw new Error('a transcript is missing');
    // The console reports no cost: related to the Parallax session by its tokens.
    if (ownView.weight > 0) result.costUsd += (own.costUsd * consoleView.weight) / ownView.weight;
    for (const [side, view] of [['console', consoleView], ['Parallax', ownView]] as const) {
      const empty = (['tools', 'agents', 'skills'] as const).filter((area) => view.inventory[area].length === 0);
      if (empty.length > 0) throw new Error(`${side} transcript without ${empty.join(', ')} (format changed?)`);
    }
    result.console = { commands, ...consoleView.inventory };
    result.parallax = {
      commands: merged(own.inventory.commands, []),
      tools: merged(own.inventory.tools, ownView.inventory.tools),
      servers: merged(own.inventory.servers, ownView.inventory.servers),
      agents: ownView.inventory.agents,
      skills: merged(own.inventory.skills, ownView.inventory.skills),
    };
  } catch (error) {
    result.console = null;
    result.parallax = null;
    result.detail = error instanceof Error ? error.message : String(error);
  }
  return result;
}
