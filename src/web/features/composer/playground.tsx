import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import { laterPromptSchema, type HostState, type LaterPrompt, type QueuedPrompt } from '@shared/model';
import type { Command } from '@shared/protocol';
import { sampleDecisions, sampleId, sampleRateLimitInfo, SAMPLE_IDS } from '@shared/samples';
import { INITIAL_STATUS_FACTS } from '@shared/status';
import type { PlaygroundDemo } from '@web/playground/types';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import type { FeatureSlots } from '@web/shell/slots';
import { DEMO_ENTRIES, demoHostState, type DemoData } from '../decisions/lib/demo-data';
import type { DemoHost } from '../decisions/lib/demo-host';
import { DemoButton, DemoSession } from '../decisions/lib/demo-session';
import { Composer } from './Composer';
import { ComposerDemo } from './demo/ComposerDemo';
import {
  DEMO_COMMANDS,
  DEMO_MODELS_14,
  dropFolderOnComposer,
  oversizedPdf,
  pasteIntoComposer,
  sampleFile,
  sampleLog,
  samplePdf,
  sampleScreenshot,
  setDemoFilesMode,
  withDetail,
  withSummary,
} from './demo/data';
import { addAttachmentFiles } from './state/attachments';
import {
  demoTextQuestions,
  textQuestionsHostState,
  withTextQuestions,
  type DemoTextQuestionState,
} from './demo/text-questions';

/**
 * Playground demos of the composer (WP-16; `#playground=composer/<id>`) in the real SessionPane.
 * The FakeHost has no prompt queue (R1W-22): `simulateQueue` adds one – while the session works a
 * `next` prompt waits in `detail.queue` ("sending" → "queued") and is taken over after a while;
 * Stop ends the turn and takes the queue over. The queue shows in the header badge and – with
 * the transcript slot – grey at the end of the transcript, not in the composer (R2W-04).
 */

const TAKE_OVER_MS = 4000;

/** WP-159: the states of the card "Questions in text" (demo buttons). */
const TEXT_QUESTION_STATES: readonly (readonly [DemoTextQuestionState, string])[] = [
  ['fresh', 'Four questions'],
  ['answered', 'One answered + a passage'],
  ['queued', 'Two sent (queued)'],
  ['many', '50 questions (scrolls, limit)'],
];

function setQueue(host: FakeHost, entryId: string, queue: QueuedPrompt[]): void {
  host.pushOps(entryId, [{ op: 'detail.patch', patch: { queue } }]);
  host.patchSummary(entryId, {}, { queuedPrompts: queue.length });
}

function takeOver(host: FakeHost, entryId: string): void {
  const view = host.view(entryId);
  if (view === null) return;
  let order = view.items.at(-1)?.order ?? 0;
  const ops = view.detail.queue.map((prompt) => ({
    op: 'item.upsert' as const,
    item: {
      kind: 'user_message' as const,
      id: prompt.messageUuid,
      order: ++order,
      at: new Date().toISOString(),
      parentToolUseId: null,
      text: prompt.text,
      attachments: [],
      origin: 'human' as const,
      originKind: null,
      source: 'local' as const,
      slashCommand: null,
      priority: prompt.priority,
    },
  }));
  if (ops.length > 0) host.pushOps(entryId, ops);
  setQueue(host, entryId, []);
}

function simulateQueue(cmd: Command, host: FakeHost): FakeAck | undefined {
  if (cmd.name === 'session.sendPrompt' && cmd.priority === 'next') {
    const summary = host.summaries.get(cmd.entryId);
    if (summary?.status.runState !== 'working') return undefined;
    const messageUuid = crypto.randomUUID();
    const queued: QueuedPrompt = {
      messageUuid,
      text: { text: cmd.prompt.text, truncated: null },
      attachments: [],
      priority: 'next',
      state: 'sending',
      queuedAt: new Date().toISOString(),
    };
    setQueue(host, cmd.entryId, [...(host.view(cmd.entryId)?.detail.queue ?? []), queued]);
    host.later(() => {
      const queue = host.view(cmd.entryId)?.detail.queue ?? [];
      setQueue(
        host,
        cmd.entryId,
        queue.map((prompt) => (prompt.messageUuid === messageUuid ? { ...prompt, state: 'queued' } : prompt)),
      );
    }, 700);
    host.later(() => {
      takeOver(host, cmd.entryId);
    }, TAKE_OVER_MS);
    return { ok: true, result: { messageUuid } };
  }
  if (cmd.name === 'session.interrupt') {
    host.interruptStreams(cmd.entryId);
    takeOver(host, cmd.entryId);
    host.patchSummary(cmd.entryId, { lastActivityAt: new Date().toISOString() }, { runState: 'idle' });
    return { ok: true, result: { stillQueued: [] } };
  }
  return undefined;
}

/** Phase-2 commands the FakeHost leaves to the packages (WP-30): a plausible engine answer. */
function phase2Commands(cmd: Command, host: FakeHost): FakeAck | undefined {
  const now = new Date().toISOString();
  switch (cmd.name) {
    case 'session.setFastMode':
      host.patchSummary(cmd.entryId, { fastMode: cmd.enabled });
      return { ok: true, result: {} };
    case 'session.openExternal':
      host.patchSummary(
        cmd.entryId,
        { external: { since: now, pid: 52_000, running: true, terminalId: null } },
        { runState: 'external' },
      );
      host.pushOps(cmd.entryId, [
        {
          op: 'item.upsert',
          item: {
            kind: 'system',
            id: crypto.randomUUID(),
            order: (host.view(cmd.entryId)?.items.at(-1)?.order ?? 0) + 1,
            at: now,
            parentToolUseId: null,
            event: 'handoff',
            phase: 'external',
            importedItems: 0,
          },
        },
      ]);
      return { ok: true, result: { pid: 52_000 } };
    case 'session.reclaim':
      host.patchSummary(cmd.entryId, { external: null }, { runState: 'sleeping' });
      host.pushOps(cmd.entryId, [
        {
          op: 'item.upsert',
          item: {
            kind: 'system',
            id: crypto.randomUUID(),
            order: (host.view(cmd.entryId)?.items.at(-1)?.order ?? 0) + 1,
            at: now,
            parentToolUseId: null,
            event: 'handoff',
            phase: 'returned',
            importedItems: 2,
          },
        },
      ]);
      return { ok: true, result: { importedItems: 2 } };
    case 'session.continueAfterLimit': {
      const until = host.summaries.get(cmd.entryId)?.status.rateLimitedUntil ?? null;
      const future = until !== null && Date.parse(until) > Date.now();
      if (!cmd.enabled) host.patchSummary(cmd.entryId, {}, { wakeupAt: null });
      else if (future) host.patchSummary(cmd.entryId, {}, { wakeupAt: until });
      else host.patchSummary(cmd.entryId, {}, { wakeupAt: null, rateLimitedUntil: null });
      return { ok: true, result: { continueAt: cmd.enabled && future ? until : null } };
    }
    default:
      return undefined;
  }
}

/** The slash catalog plus the CLI's own terminal list (L1). */
function withCatalog(data: DemoData): DemoData {
  return {
    ...data,
    sessions: data.sessions.map((session) => ({
      ...session,
      detail: {
        ...session.detail,
        commands: DEMO_COMMANDS,
        init:
          session.detail.init === null
            ? null
            : { ...session.detail.init, terminalSlashCommands: ['statusline', 'theme'] },
      },
    })),
  };
}

// ---- WP-161: messages scheduled for later ----

const HOUR_MS = 3_600_000;

/** A computer with "Send later" (`features.schedulesV2`). */
function laterHostState(): HostState {
  const base = demoHostState();
  return { ...base, features: { ...base.features, schedulesV2: true } };
}

type DemoLaterState = 'one' | 'several' | 'none';

/** A pasted text of the second message (a chip again after "Edit"). */
const DEMO_CHECKLIST = Array.from({ length: 30 }, (_, i) => `- [ ] step ${String(i + 1)}`).join('\n');

function demoLaterPrompt(n: number, p: Partial<LaterPrompt>): LaterPrompt {
  return laterPromptSchema.parse({
    id: sampleId('lp', n),
    text: 'Please check whether the nightly build is green and summarize the failures.',
    sendAt: new Date(Date.now() + n * HOUR_MS).toISOString(),
    createdAt: new Date(Date.now() - HOUR_MS).toISOString(),
    ...p,
  });
}

/** One waiting message; or one waiting (with a paste) and the three held kinds. */
function demoLaterPrompts(state: DemoLaterState): LaterPrompt[] {
  if (state === 'none') return [];
  const first = demoLaterPrompt(2, {});
  if (state === 'one') return [first];
  return [
    first,
    demoLaterPrompt(3, {
      text: `Run the release checklist once the limit is over:\n${DEMO_CHECKLIST}`,
      afterReset: true,
      pastes: [DEMO_CHECKLIST],
    }),
    demoLaterPrompt(4, { held: 'late', sendAt: new Date(Date.now() - 2 * HOUR_MS).toISOString() }),
    demoLaterPrompt(5, { held: 'stop', text: 'Deploy the preview environment.' }),
    demoLaterPrompt(6, {
      held: 'failed',
      text: 'Continue with step 4.',
      error: makeError('SESSION_EXTERNAL'),
    }),
  ];
}

/** A known limit for "After the limit reset" (the fake schedules 2 min after `detail.rateLimit.resetsAt`). */
function setLaterLimit(running: DemoHost | null, on: boolean): void {
  if (running === null) return;
  const until = on ? new Date(Date.now() + 2 * HOUR_MS).toISOString() : null;
  running.host.patchSummary(DEMO_ENTRIES.idle, {}, { rateLimitedUntil: until, wakeupAt: null });
  running.host.pushOps(DEMO_ENTRIES.idle, [
    {
      op: 'detail.patch',
      patch: { rateLimit: until === null ? null : sampleRateLimitInfo({ resetsAt: until }) },
    },
  ]);
}

function setLimit(running: DemoHost | null, untilOffsetMs: number, planned: boolean): void {
  if (running === null) return;
  const until = new Date(Date.now() + untilOffsetMs).toISOString();
  running.host.patchSummary(
    DEMO_ENTRIES.idle,
    {},
    { rateLimitedUntil: until, wakeupAt: planned ? until : null },
  );
}

async function addScreenshot(entryId: EntryId, name: string): Promise<void> {
  addAttachmentFiles(makeSessionKey(LOCAL_HOST_ID, entryId), [await sampleScreenshot(name)]);
}

function addFiles(entryId: EntryId, files: File[]): void {
  addAttachmentFiles(makeSessionKey(LOCAL_HOST_ID, entryId), files);
}

let lateCounter = 0;

/** Opens a permission of the main agent or a subagent in the `working` demo session. */
function openLateDecision(running: DemoHost | null, requester: 'main' | 'subagent'): void {
  if (running === null) return;
  const entryId = DEMO_ENTRIES.working;
  lateCounter += 1;
  const decision = sampleDecisions.permission({
    entryId,
    id: sampleId('dc', 0xd00 + lateCounter),
    toolUseId: `toolu_demo_late_${String(lateCounter)}`,
    createdAt: new Date().toISOString(),
    input: { command: 'pnpm install', description: 'Install dependencies' },
    description: 'Install dependencies',
    requester:
      requester === 'main'
        ? { kind: 'main' }
        : {
            kind: 'subagent',
            agentId: 'agent_explore_1',
            description: 'Explore the store code',
            parentToolUseId: 'toolu_demo_agent',
          },
  });
  running.host.pushOps(entryId, [{ op: 'decision.upsert', decision }]);
  running.host.syncDecisionCounts(entryId);
}

export const demos: PlaygroundDemo[] = [
  {
    id: 'idle',
    title: 'Composer – idle (mode, model + effort, context 71 %)',
    description: 'Enter sends, Shift+Enter breaks the line; the draft survives a reload.',
    render: () => <DemoSession entries={['idle']} show="idle" />,
  },
  {
    id: 'working',
    title: 'Composer – working (queue, send now, stop, Esc)',
    description: 'Enter queues (priority next), "Send now" interrupts; Esc in the empty field stops.',
    render: () => <DemoSession entries={['working']} show="working" onCommand={simulateQueue} />,
  },
  {
    id: 'with-permission',
    title: 'Composer – open permission ("send as answer" = deny + message)',
    render: () => <DemoSession entries={['permission']} show="permission" />,
  },
  {
    id: 'late-decision',
    title: 'Composer – a decision appears while typing (target lock, R2W-01)',
    description:
      'Type first, then open a permission: Enter still queues the text; "Send as answer" answers explicitly.',
    render: () => (
      <DemoSession
        entries={['working']}
        show="working"
        onCommand={simulateQueue}
        controls={(host) => (
          <>
            <DemoButton
              label="Open a permission now"
              onClick={() => {
                openLateDecision(host.current, 'main');
              }}
            />
            <DemoButton
              label="Open a subagent permission"
              onClick={() => {
                openLateDecision(host.current, 'subagent');
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'with-plan',
    title: 'Composer – open plan ("keep planning with feedback")',
    render: () => <DemoSession entries={['plan']} show="plan" />,
  },
  {
    id: 'bypass',
    title: 'Composer – profile allows bypass (red mode)',
    render: () => <DemoSession entries={['bypass']} show="bypass" />,
  },
  {
    id: 'slash',
    title: 'Composer – slash menu with catalog (WP-37)',
    description:
      'Type /: native commands (Parallax), Claude Code, skills, MCP; /model, /effort, /fast, /help, /status, /resume, /rename run here; /vim or /theme shows the terminal hint.',
    render: () => <ComposerDemo setup={withCatalog} onCommand={phase2Commands} />,
  },
  {
    id: 'slash-plain',
    title: 'Composer – slash menu without catalog (names from init)',
    description: 'Before supportedCommands() reported: only names, no descriptions or origin.',
    render: () => (
      <ComposerDemo setup={(data) => withDetail(data, { commands: null })} onCommand={phase2Commands} />
    ),
  },
  {
    id: 'attachments',
    title: 'Composer – screenshots: paste, drop, paper clip (WP-37)',
    description:
      'Chips with preview and upload state (fake uploader, 1.2 s). Names with "fail" get 413, with "type" 415. Sending waits for uploads.',
    render: () => (
      <ComposerDemo
        onCommand={phase2Commands}
        controls={() => (
          <>
            <DemoButton
              label="Add a 2560×1440 screenshot (scaled to 1568)"
              onClick={() => {
                void addScreenshot(DEMO_ENTRIES.idle, 'Screenshot 2026-10-16 141502.png');
              }}
            />
            <DemoButton
              label="Add one that fails (413)"
              onClick={() => {
                void addScreenshot(DEMO_ENTRIES.idle, 'fail-too-large.png');
              }}
            />
            <DemoButton
              label="Add one with a rejected type (415)"
              onClick={() => {
                void addScreenshot(DEMO_ENTRIES.idle, 'wrong-type.png');
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'files',
    title: 'Composer – PDFs and other files (WP-57, ADR-146)',
    description:
      'PDF and file chips with icon, name and size; over the limit = error chip without upload; "fail" = 413. A dropped folder is left out with a hint.',
    render: () => (
      <ComposerDemo
        onCommand={phase2Commands}
        controls={() => (
          <>
            <DemoButton
              label="Add PDF + zip + log"
              onClick={() => {
                addFiles(DEMO_ENTRIES.idle, [
                  samplePdf('Architecture review.pdf'),
                  sampleFile('build-output.zip', 'application/zip', 2_400_000),
                  sampleFile('server.log', 'text/plain', 48_200),
                ]);
              }}
            />
            <DemoButton
              label="PDF over 10 MB"
              onClick={() => {
                addFiles(DEMO_ENTRIES.idle, [oversizedPdf()]);
              }}
            />
            <DemoButton
              label="File that fails (413)"
              onClick={() => {
                addFiles(DEMO_ENTRIES.idle, [sampleFile('fail-dump.bin', 'application/octet-stream', 9_000)]);
              }}
            />
            <DemoButton label="Drop a folder + a file" onClick={dropFolderOnComposer} />
          </>
        )}
      />
    ),
  },
  {
    id: 'pastes',
    title: 'Composer – paste chips (WP-57, ADR-146)',
    description:
      'From 2 000 characters or 30 lines a paste becomes a token + chip: click it for the preview, "Convert to text" or remove (= delete the token). Sending replaces the tokens.',
    render: () => (
      <ComposerDemo
        onCommand={phase2Commands}
        controls={() => (
          <>
            <DemoButton
              label="Paste a 120-line log"
              onClick={() => {
                pasteIntoComposer(sampleLog(120));
              }}
            />
            <DemoButton
              label="Paste 29 lines (stays text)"
              onClick={() => {
                pasteIntoComposer(sampleLog(29).slice(0, 1990));
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'mention',
    title: 'Composer – @ file picker (WP-57, ADR-151)',
    description:
      'Type @ at a word start: project files (fuzzy, at most 50), arrows, Tab/Enter, Esc. The mode applies to the next opening.',
    render: () => (
      <ComposerDemo
        onCommand={phase2Commands}
        controls={() => (
          <>
            <DemoButton
              label="Hits (fast)"
              onClick={() => {
                setDemoFilesMode('ready');
              }}
            />
            <DemoButton
              label="Slow (4 s loading)"
              onClick={() => {
                setDemoFilesMode('slow');
              }}
            />
            <DemoButton
              label="Cut at 20 000 files"
              onClick={() => {
                setDemoFilesMode('truncated');
              }}
            />
            <DemoButton
              label="Error"
              onClick={() => {
                setDemoFilesMode('error');
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'models',
    title: 'Composer – model picker with 14 models (WP-57)',
    description: 'Aliases first, full model ids under "More models"; the list scrolls.',
    render: () => (
      <ComposerDemo
        setup={(data) => withDetail(data, { models: DEMO_MODELS_14 })}
        onCommand={phase2Commands}
      />
    ),
  },
  {
    id: 'suggestion',
    title: 'Composer – prompt suggestion as ghost text (ADR-117)',
    description: 'Empty field shows the suggestion; Tab takes it.',
    render: () => (
      <ComposerDemo
        setup={(data) => withDetail(data, { promptSuggestion: 'Run the tests and fix what fails' })}
      />
    ),
  },
  {
    id: 'rate-limit',
    title: 'Composer – rate-limit banner (ADR-112)',
    description: 'Limited → "Continue at HH:MM" plans → "Cancel"; after the reset "Continue" right away.',
    render: () => (
      <ComposerDemo
        setup={(data) =>
          withSummary(data, {
            status: {
              ...(data.summaries[0]?.status ?? INITIAL_STATUS_FACTS),
              rateLimitedUntil: new Date(Date.now() + 2 * 3600_000).toISOString(),
            },
          })
        }
        onCommand={phase2Commands}
        controls={(host) => (
          <>
            <DemoButton
              label="Limited (2 h)"
              onClick={() => {
                setLimit(host.current, 2 * 3600_000, false);
              }}
            />
            <DemoButton
              label="Continue planned"
              onClick={() => {
                setLimit(host.current, 2 * 3600_000, true);
              }}
            />
            <DemoButton
              label="Limit reset (expired)"
              onClick={() => {
                setLimit(host.current, -60_000, false);
              }}
            />
            <DemoButton
              label="Resets in 10 s"
              onClick={() => {
                setLimit(host.current, 10_000, false);
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'disabled',
    title: 'Composer – archived / open in an external console',
    description: 'No field, one short line; the pane banner has the actions ("Restore", "Take back").',
    render: () => (
      <ComposerDemo
        setup={(data) => withSummary(data, { archived: true })}
        onCommand={phase2Commands}
        controls={(host) => (
          <>
            <DemoButton
              label="Archive"
              onClick={() => {
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, { archived: true });
              }}
            />
            <DemoButton
              label="Open in external console"
              onClick={() => {
                host.current?.host.patchSummary(
                  DEMO_ENTRIES.idle,
                  {
                    archived: false,
                    external: {
                      since: new Date().toISOString(),
                      pid: 52_000,
                      running: true,
                      terminalId: null,
                    },
                  },
                  { runState: 'external' },
                );
              }}
            />
            <DemoButton
              label="Console ended"
              onClick={() => {
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, {
                  external: {
                    since: new Date().toISOString(),
                    pid: 52_000,
                    running: false,
                    terminalId: null,
                  },
                });
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'text-questions',
    title: 'Composer – questions in text (WP-159): card, answers, send guard',
    description:
      'A Parallax add-on at the message field (badge, dashed border): one line per question, the current one open; Enter goes on and sends after the last one, quick answers, ✕ with undo, preview and "Hide all" in the menu. A message goes out without a question, written answers go along. The buttons switch the states.',
    render: () => (
      <ComposerDemo
        hostState={textQuestionsHostState()}
        setup={(data) => withTextQuestions(data, demoTextQuestions('fresh'))}
        onCommand={phase2Commands}
        controls={(host) => (
          <>
            {TEXT_QUESTION_STATES.map(([state, label]) => (
              <DemoButton
                key={state}
                label={label}
                onClick={() => {
                  host.current?.host.setTextQuestions(DEMO_ENTRIES.idle, demoTextQuestions(state));
                }}
              />
            ))}
            <DemoButton
              label="Claude works"
              onClick={() => {
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, {}, { runState: 'working' });
              }}
            />
            <DemoButton
              label="Claude is done"
              onClick={() => {
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, {}, { runState: 'idle' });
              }}
            />
            <DemoButton
              label="No questions"
              onClick={() => {
                host.current?.host.setTextQuestions(DEMO_ENTRIES.idle, []);
              }}
            />
          </>
        )}
      />
    ),
  },
  {
    id: 'text-questions-vs-claude',
    title: "Composer – questions in text next to Claude's own question (WP-159 §3.0)",
    description:
      "Claude's question waits in the decision bar (Claude stops); the Parallax card at the message field is collapsed until it is answered – open it to compare: other place, badge, border, color.",
    render: () => (
      <ComposerDemo
        entry="question"
        hostState={textQuestionsHostState()}
        setup={(data) => withTextQuestions(data, demoTextQuestions('answered'))}
        onCommand={phase2Commands}
      />
    ),
  },
  {
    id: 'later-prompts',
    title: 'Composer – send later, scheduled messages (WP-161)',
    description:
      'The arrow next to Send: "Send now" (while Claude works) and "Send later…" – quick choices, date and time, "After the limit reset" with a known limit. The bar above the field lists the scheduled messages (one line; several compact and expandable; held ones with their reason). The rate-limit banner offers "Own message after the reset…"; a run Parallax stopped says so above the field.',
    render: () => (
      <ComposerDemo
        hostState={laterHostState()}
        onCommand={phase2Commands}
        controls={(host) => (
          <>
            <DemoButton
              label="One message"
              onClick={() => {
                host.current?.host.setLaterPrompts(DEMO_ENTRIES.idle, demoLaterPrompts('one'));
              }}
            />
            <DemoButton
              label="Several + held"
              onClick={() => {
                host.current?.host.setLaterPrompts(DEMO_ENTRIES.idle, demoLaterPrompts('several'));
              }}
            />
            <DemoButton
              label="No messages"
              onClick={() => {
                host.current?.host.setLaterPrompts(DEMO_ENTRIES.idle, demoLaterPrompts('none'));
              }}
            />
            <DemoButton
              label="Send due ones"
              onClick={() => {
                host.current?.host.sendDueLaterPrompts();
              }}
            />
            <DemoButton
              label="Limit (2 h)"
              onClick={() => {
                setLaterLimit(host.current, true);
              }}
            />
            <DemoButton
              label="No limit"
              onClick={() => {
                setLaterLimit(host.current, false);
              }}
            />
            <DemoButton
              label="Run stopped (1 h)"
              onClick={() => {
                const at = new Date().toISOString();
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, {
                  scheduledRun: { scheduleId: SAMPLE_IDS.schedule, dueAt: at, stopped: { at, minutes: 60 } },
                });
              }}
            />
            <DemoButton
              label="Claude works"
              onClick={() => {
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, {}, { runState: 'working' });
              }}
            />
            <DemoButton
              label="Claude is done"
              onClick={() => {
                host.current?.host.patchSummary(DEMO_ENTRIES.idle, {}, { runState: 'idle' });
              }}
            />
          </>
        )}
      />
    ),
  },
];

export const slots: Partial<FeatureSlots> = { Composer };
