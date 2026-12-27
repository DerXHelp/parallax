/**
 * Lazy namespace of the transcript (WP-69): texts that only lazily loaded modules use – hook runs
 * (`SystemRow`, `StepGroupRow`), the Agent card's "Transcript", the subagent tab and since WP-95 the
 * notices of newer CLI messages (permission check, missing attachments, held peer messages, the
 * `/rename` echo). Those modules
 * import it, so the texts come with the transcript and subagent chunks, never with the start chunk
 * (start-chunk budget; pattern of WP-67 `useInfoT`). Keys without a namespace prefix:
 * `lt('subagent.finished')`.
 */
export const en = {
  group: {
    /** Hook runs in a step group. */
    hookCount: '{count}× Hook',
    /** WP-95: the running step waits for the automatic permission check. */
    checkingPermission: 'checking permission: {step}',
  },
  tool: {
    /** WP-95: the CLI's automatic permission check holds the call longer than usual. */
    checkingPermission: 'Checking permission…',
  },
  user: {
    /** WP-95: `/rename <title>` passed on to Claude Code (sent by Parallax or typed in the composer). */
    renamed: 'Title passed to Claude Code: {title}',
    /** WP-95: `/rename <title>` typed in the Claude app (Remote Control). */
    renamedRemote: 'Renamed in the Claude app: {title}',
  },
  agent: {
    openTranscript: 'Transcript',
    openTranscriptLabel: 'Open the transcript of the agent “{title}”',
    /** fix/ablehnung-im-agenten: calls of this agent the CLI denied without asking (marker in the card head). */
    blocked: { one: '{count} blocked', other: '{count} blocked' },
    blockedLabel: { one: 'Show the blocked action', other: 'Show the {count} blocked actions' },
  },
  system: {
    /** Failed hook runs (exit code 2 = blocking). */
    hookBlockedTool: 'Hook {event} blocked {tool}',
    hookBlocked: 'Hook {name} blocked',
    hookFailed: 'Hook {name} failed',
    hookFailedCode: 'Hook {name} failed (exit code {code})',
    hookOutput: 'Output',
    /** WP-167: below the error of a crashed Claude process. */
    crashContinue: 'Your next message continues the session.',
    /**
     * fix/ablehnung-im-agenten: a tool call the CLI denied without asking – the title names who decided
     * (`decision_reason_type`), `unknown` for any other or no reason type.
     */
    denied: {
      classifier: 'Blocked by auto mode: {tool}',
      rule: 'Blocked by a permission rule: {tool}',
      mode: 'Blocked by the permission mode: {tool}',
      asyncAgent: 'Blocked – a background agent cannot ask: {tool}',
      hook: 'Blocked by a hook: {tool}',
      safetyCheck: 'Blocked by a safety check: {tool}',
      workingDir: 'Blocked – outside the allowed folders: {tool}',
      unknown: 'Blocked: {tool}',
      reason: 'Reason: {reason}',
      /** An older entry at top level whose call ran in a subagent. */
      subagent: 'In the subagent “{name}”',
      /** The rejection text the CLI returned to Claude (instructions for the model). */
      message: 'Message to Claude',
    },
    /** WP-95: files a message sent by reference (Remote Control, the Claude app) did not arrive. */
    attachmentsMissing: {
      /** Some of them: {count} missing of {sent}. */
      some: {
        one: '{count} of {sent} attached files did not arrive',
        other: '{count} of {sent} attached files did not arrive',
      },
      /** All of them ({count} files). */
      all: { one: 'The attached file did not arrive', other: 'None of the {count} attached files arrived' },
      /** No count reported. */
      unknown: 'Attached files did not arrive',
      detail: { one: 'Claude continues without it.', other: 'Claude continues without them.' },
    },
    /** WP-95: a message of another session that the receive rule held back ({from} = its sender). */
    peerHold: {
      held: 'Message from {from} held back',
      released: 'Held message from {from} let through',
      dropped: 'Message from {from} not delivered',
      /** A state Parallax does not know, as the CLI sent it. */
      unknownState: 'Message from {from}: {state}',
      /** No sender reported. */
      anotherSession: 'another session',
      /** Why it is held; unknown causes are shown as sent. */
      cause: {
        explicitSetting: 'set in your settings',
        managedSetting: 'required by managed settings',
        repoSetting: 'set in the project settings',
        invalidSetting: 'the setting is invalid',
        bypassDefault: 'default in the mode “Bypass permissions”',
        modeUnknown: 'the sender’s permission mode is not recognized',
        modeMismatch: 'the sender uses a different permission mode',
        noModeAsserted: 'the sender did not state a permission mode',
      },
      /** Why it was not delivered; unknown outcomes are shown as sent. */
      outcome: {
        expired: 'expired',
        refused: 'refused',
        dropped: 'dropped',
        discarded: 'discarded',
      },
    },
  },
  /** The side panel tab "Agent" – the read-only transcript of one subagent. */
  subagent: {
    label: 'Transcript of the agent “{title}”',
    running: 'Running – updates every few seconds',
    finished: 'Finished',
    count: { one: '{count} entry', other: '{count} entries' },
    loadEarlier: 'Load earlier entries',
    empty: 'The transcript is still empty.',
    failed: 'The transcript could not be loaded.',
    retry: 'Try again',
    refresh: 'Refresh',
  },
  /** WP-115: the jump to a search hit that is not part of the list (another conversation, too far back). */
  reveal: {
    label: 'Search hit',
    otherConversation: 'Search hit from an earlier conversation',
    notLoaded: 'Search hit further back in this conversation',
    close: 'Close the search hit',
  },
  /** WP-129: what Claude hands to the user (SendUserFile, an Artifact publish, PushNotification). */
  delivery: {
    files: {
      sending: { one: 'Sending you a file…', other: 'Sending you {count} files…' },
      sent: { one: 'File sent to you', other: '{count} files sent to you' },
      failed: { one: 'The file could not be sent', other: 'The files could not be sent' },
      stopped: 'Sending stopped',
    },
    filesLabel: 'Files sent to you',
    openImage: 'Open {name} in the viewer',
    page: {
      sending: 'Publishing a page…',
      sent: 'Page published',
      failed: 'The page could not be published',
      stopped: 'Publishing stopped',
      open: 'Open the published page',
    },
    /** WP-169: an artifact saved through the claude-artifacts server (private until shared). */
    artifact: {
      sending: 'Saving an artifact…',
      sent: 'Artifact saved',
      failed: 'The artifact could not be saved',
      stopped: 'Saving stopped',
      open: 'Open the artifact',
    },
    /** Before the text of a PushNotification. */
    push: 'Notification to you:',
  },
  /** WP-131: the findings of a code review (ReportFindings). */
  findings: {
    reporting: 'Reporting review findings…',
    reported: { one: 'Review: {count} finding', other: 'Review: {count} findings' },
    none: 'Review: no findings',
    failed: 'The review findings could not be reported',
    stopped: 'Reporting stopped',
    /** The effort level the review ran at (low … max, as reported). */
    level: 'effort {level}',
    listLabel: 'Review findings',
    scenario: 'Failure scenario:',
    showAll: 'Show all {count} findings',
    showFewer: 'Show fewer',
    severity: { important: 'Important', pre_existing: 'Pre-existing', nit: 'Nit' },
    verdict: { confirmed: 'Confirmed', plausible: 'Plausible' },
    outcome: { fixed: 'Fixed', skipped: 'Skipped', no_change_needed: 'No change needed' },
  },
};
