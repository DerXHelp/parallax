import type { RuleDestination } from '@shared/common';
import type { ToolCallStatus } from '@shared/model';
import type { TurnOutcome } from '@shared/status';
import type { RateLimitWindow } from '../lib/rate-limit';

/**
 * English dictionary of the `transcript` namespace (owner WP-15): `t('transcript.<path>')`.
 * Registered statically in src/web/i18n/index.ts (stub created by WP-14). Leaves are strings or
 * plural forms `{ one, other }`; never use `other` as a namespace key.
 */
export const en = {
  list: {
    label: 'Transcript',
    empty: 'No messages yet.',
    loadEarlier: 'Load earlier messages',
    loadingEarlier: 'Loading earlier messages…',
    jumpToLatest: 'Jump to latest',
  },
  /** WP-65 §1.2: the card at the top of the transcript. */
  since: {
    title: 'Since you were last here',
    turns: { one: '{count} turn', other: '{count} turns' },
    answered: { one: '{count} decision answered', other: '{count} decisions answered' },
    open: { one: '{count} decision open', other: '{count} decisions open' },
    cost: 'Cost {cost}',
    files: { one: 'Changed file:', other: '{count} changed files:' },
    more: 'and {count} more',
    summary: 'Last summary:',
    jump: 'To the first new message',
    close: 'Close the summary',
  },
  user: {
    label: 'You',
    queued: 'Queued – sent after the current step',
    sending: 'Sending…',
    sendNow: 'Sent immediately',
    /** WP-72: the collapsed line of a message not typed by you, by its origin (`originKind`). */
    origin: {
      peer: 'Message from another session',
      coordinator: 'Message from the coordinator',
      notification: 'Automatic notification',
      channel: 'Message from a channel',
      unknown: 'Not typed by you',
    },
    /** WP-64: a prompt typed in the Claude app or on claude.ai (Remote Control). */
    fromClaudeApp: 'From the Claude app',
    slashCommand: 'Command',
    attachment: 'Attachment: {name}',
    image: 'Image: {name}',
    unnamed: 'unnamed',
    /** A long message starts collapsed (V4-07). */
    showAll: { one: 'Show all ({count} line)', other: 'Show all {count} lines' },
    showLess: 'Show less',
    /** WP-66 §1.5: take a waiting message back into the composer. */
    withdraw: 'Take back into the message field',
    alreadyTaken: 'Already taken over – Claude has the message.',
    withdrawnCopied: 'Message taken back – its text is on the clipboard.',
  },
  /** WP-66: the side-question card (`/btw`, never part of the conversation). */
  side: {
    label: 'Side question · not in the context',
    pending: 'asking…',
    retry: 'asking… (retry {attempt} of {max})',
    cancel: 'Cancel',
    cancelled: 'Cancelled',
    synthetic: 'No answer available',
    fallback: 'Answered by {model}',
    busy: 'Too many side questions right now – try again in a moment',
    unavailable: 'Side question not available',
    ended: 'The session ended before the answer came',
    followUp: 'Follow up',
    followUpPlaceholder: 'Follow-up – does not go into the context',
    ask: 'Ask',
    closeFollowUp: 'Close',
    copy: 'Copy the answer',
    delete: 'Delete the side question',
  },
  /** Thumbnails and the lightbox (WP-37). */
  image: {
    open: 'Enlarge image {name}',
    zoomIn: 'Zoom in (+)',
    zoomOut: 'Zoom out (−)',
    fit: 'Fit to window (0)',
    actualSize: 'Actual size (1)',
    save: 'Save as…',
    close: 'Close (Esc)',
    /** WP-63: gallery navigation in the lightbox. */
    previous: 'Previous image (←)',
    next: 'Next image (→)',
    position: 'Image {index} of {count}',
  },
  /** WP-63 §1.5: compact view – one line per run of work steps, pictures as a gallery. */
  group: {
    steps: { one: '{count} step', other: '{count} steps' },
    thinking: { one: 'Thought', other: 'Thought {count} times' },
    notices: { one: '{count} note', other: '{count} notes' },
    toolCount: '{count}× {tool}',
    moreTools: '+{count}',
    errors: { one: '{count} error', other: '{count} errors' },
    running: 'running: {step}',
    runningThinking: 'running: thinking',
    expand: 'Show the steps',
    collapse: 'Hide the steps',
    openErrors: 'Show the steps with errors',
    gallery: { one: '{count} image', other: '{count} images' },
  },
  assistant: {
    label: 'Claude',
    aborted: 'Stopped before the answer was complete.',
    streaming: 'Writing…',
    localCommand: 'Local command /{command}',
  },
  thinking: {
    label: 'Thinking',
    streaming: 'Thinking…',
    redacted: 'Thinking (hidden by the model)',
    empty: 'No thinking text was shared.',
  },
  markdown: {
    image: 'Image: {alt}',
    imageNoAlt: 'Image',
    blockedLink: 'Not a web link – only http and https links can be opened.',
    externalLink: 'Opens in your web browser: {url}',
  },
  code: {
    copy: 'Copy code',
    copied: 'Copied to the clipboard.',
    copyFailed: 'Could not copy to the clipboard.',
    plain: 'Text',
  },
  capped: {
    notice: 'Shortened: {shown} of {total} characters shown.',
    loadFull: 'Load full text',
    loading: 'Loading full text…',
    loadFailed: 'The full text could not be loaded.',
    retry: 'Try again',
    loaded: 'Full text loaded ({total} characters).',
    clipped: 'Full text loaded ({total} characters) – too large to show here, the first {shown} are shown.',
    input: 'Long input shortened ({total} characters in total).',
    structured: 'The structured result was too large and was left out.',
  },
  tool: {
    status: {
      streaming_input: 'Preparing',
      pending: 'Pending',
      awaiting_decision: 'Waiting for your decision',
      running: 'Running',
      background: 'Running in the background',
      done: 'Done',
      error: 'Failed',
      denied: 'Denied',
      interrupted: 'Interrupted',
    } satisfies Record<ToolCallStatus, string>,
    elapsed: '{seconds} s',
    result: 'Result',
    error: 'Error message',
    noOutput: 'No output',
    preparing: 'Claude is writing the tool input…',
    mcp: '{tool} · MCP {server}',
    /** WP-65 §1.5: running Bash call / subagent → background task. */
    background: 'Move to background',
    backgroundLabel: 'Move “{title}” to the background',
    backgroundHint:
      'Keeps running as a background task while Claude continues (Ctrl+B: everything that runs)',
    goToDecision: 'Go to decision',
    waitingForDecision: 'Waiting for your decision in the decision bar.',
    decisionExpired: 'Expired – continue in the decision bar.',
    decision: {
      allowed: 'Allowed',
      allowedRemembered: 'Allowed and remembered for {destination}',
      acceptEdits: 'Edits are now accepted automatically.',
      denied: 'Denied',
      deniedWithMessage: 'Denied with a message to Claude',
      deniedInterrupt: 'Denied and stopped',
      answered: 'Answered',
      declined: 'Declined',
      cancelled: 'Cancelled',
      expired: 'Expired',
      answeredElsewhere: 'Answered in the Claude app',
      destinations: {
        session: 'this session',
        localSettings: 'this project (local settings)',
        projectSettings: 'this project (shared settings)',
        userSettings: 'all projects (user settings)',
      } satisfies Record<RuleDestination, string>,
    },
  },
  shell: {
    command: 'Command',
    background: 'Moved to the background (task {id})',
    interrupted: 'Interrupted',
    noOutput: 'No output',
  },
  edit: {
    stats: '+{added} −{removed}',
    replaceAll: 'All occurrences',
    newFile: 'New file',
    overwritten: 'File overwritten',
    written: 'Written content',
    snippet: 'Change without file context – line numbers count from the changed text.',
    computing: 'Computing the diff…',
    noChanges: 'No changes',
    moreLines: { one: 'Show {count} more line', other: 'Show {count} more lines' },
    editCount: { one: '{count} edit', other: '{count} edits' },
    oldLine: 'Old line {line}',
    newLine: 'New line {line}',
  },
  read: {
    range: 'Lines {from}–{to} of {total}',
    rangeOpen: 'Lines {from}–{to}',
    from: 'From line {from}',
    lines: { one: '{count} line', other: '{count} lines' },
    pages: 'Pages {pages}',
    empty: 'The file is empty.',
  },
  search: {
    files: { one: '{count} file', other: '{count} files' },
    matches: { one: '{count} match', other: '{count} matches' },
    lines: { one: '{count} line', other: '{count} lines' },
    in: 'in {path}',
    noResults: 'No results',
    truncated: 'More results were left out.',
    more: { one: 'Show {count} more result', other: 'Show {count} more results' },
  },
  agent: {
    label: 'Subagent',
    steps: { one: '{count} step', other: '{count} steps' },
    task: 'Task',
    summary: 'Result',
    runtime: 'Runtime {duration}',
    tokens: '{count} tokens',
    toolUses: { one: '{count} tool use', other: '{count} tool uses' },
    model: 'Model {model}',
    output: 'Output file:',
  },
  question: {
    answer: 'Answer: {answer}',
    notes: 'Notes: {notes}',
    noAnswer: 'No answer',
  },
  todo: {
    progress: '{done} of {total} done',
    status: {
      pending: 'Open',
      in_progress: 'In progress',
      completed: 'Done',
    },
  },
  plan: {
    title: 'Plan',
    version: 'Plan v{version}',
    approved: 'Approved – {mode}',
    approvedPlain: 'Approved',
    approvedEdited: 'Approved with your edits – {mode}',
    /** Same wording as the plan tab (features/decisions `versions.status.revised`, WP-56). */
    revised: 'Rejected with feedback',
    /** Approved with "fresh context" (ADR-147): implemented in a new conversation; wording of WP-56. */
    freshContext: 'With fresh context',
    freshContextHint: 'Implemented in a new conversation that only got the plan.',
    cancelled: 'Cancelled',
    denied: 'Not approved',
    pending: 'Waiting for your decision',
    unresolved: 'Not decided',
    file: 'Plan file:',
  },
  turn: {
    label: 'Turn summary',
    /** WP-74: the model ids that answered in this turn (screen readers; shown as the ids). */
    models: 'Answered by {models}',
    tokens: '{input} in · {output} out',
    cached: '{count} cached',
    costTitle: 'Estimated cost of this turn',
    turns: { one: '{count} request', other: '{count} requests' },
    denials: { one: '{count} denied tool', other: '{count} denied tools' },
    outcome: {
      success: 'Done',
      error: 'Ended with an error',
      interrupted: 'Interrupted',
    } satisfies Record<TurnOutcome, string>,
  },
  system: {
    compact: {
      auto: 'Context compacted automatically',
      manual: 'Context compacted',
      tokens: '{before} → {after} tokens',
    },
    apiRetry: {
      active: 'API not available – retry {attempt} of {max} in {delay}',
      done: { one: 'API recovered after {count} retry', other: 'API recovered after {count} retries' },
      status: 'HTTP {status}',
    },
    rateLimit: {
      rejected: 'Usage limit reached',
      utilization: '{percent} used',
      resetsAt: 'Resets {time}',
      /** `rateLimitType` of the SDK (V3-13); unknown windows are shown as sent. */
      windows: {
        five_hour: '5-hour limit',
        seven_day: 'weekly limit',
        seven_day_opus: 'weekly Opus limit',
        seven_day_sonnet: 'weekly Sonnet limit',
        overage: 'extra usage',
      } satisfies Record<RateLimitWindow, string>,
    },
    notification: 'Notification',
    informational: 'Note',
    informationalWarning: 'Warning',
    preventContinuation: 'The turn was stopped by this message.',
    hook: 'Hook {name}',
    hookOutcome: '{event} · {outcome}',
    permissionDenied: 'Blocked: {tool}',
    memoryRecall: { one: 'Recalled {count} memory', other: 'Recalled {count} memories' },
    localCommandOutput: 'Command output',
    modelFallback: 'Switched model: {from} → {to}',
    interrupted: 'Interrupted by you',
    interruptedTool: 'Interrupted by you during a tool call',
    conversationReset: 'New conversation',
    conversationResetTrigger: 'New conversation ({trigger})',
    taskNotification: 'Background task: {description}',
    taskOutput: 'Output file:',
    error: 'Error',
    /** WP-156: under CLAUDE_TERMS_PENDING with the link of the CLI's message. */
    openTermsPage: 'Open claude.ai',
    unknown: 'Unknown event {type}',
    handoff: {
      external: 'Opened in an external console',
      returned: {
        one: 'Back from the console – {count} entry taken over',
        other: 'Back from the console – {count} entries taken over',
      },
      /** Nothing new in the CLI transcript (no turns in the console, or not readable – L7). */
      returnedNone: 'Back from the console – no new entries taken over',
    },
  },
  generic: {
    input: 'Input',
    structured: 'Structured result',
  },
  /**
   * WP-159 (ADR-312): marks of "questions in text" – a Parallax add-on, never Claude's own question
   * tool – and answering a marked passage of Claude's text.
   */
  textQuestions: {
    /** The number button after a mark (`aria-label`); the number itself comes from CSS. */
    answer: 'Answer question in text {number}',
    answered: 'Question in text {number} – answered, edit the answer',
    answerPassage: 'Answer passage {number}',
    answeredPassage: 'Passage {number} – answered, edit the answer',
    /** Tooltips of the marks. */
    detected: 'Detected by Parallax',
    marked: 'Marked by you',
    /** The small bar at a selection in Claude's text. */
    toolbar: 'Answer this passage',
    reply: 'Answer',
    replyKey: 'C',
    replyHint: 'Adds the passage with a quote to "Questions in text" at the message field',
    full: 'At most {max} passages',
  },
};
