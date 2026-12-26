import type { PermissionMode } from '@shared/common';
import type { DisplayStatusKind, NotificationKind } from '@shared/status';
import type { ConnectionStatus } from '@web/state/store';

/**
 * English shell dictionary (default language). Namespaces: common, shell, status, auth,
 * connection, settings. Feature namespaces live in src/web/features/<f>/i18n (registered in
 * index.ts), error texts in errors.en.ts. `de.ts` must have exactly this shape (`typeof en`).
 * Placeholders: `{name}`; plural forms: `{ one, other }` selected by `params.count`.
 */
export const en = {
  common: {
    close: 'Close',
    cancel: 'Cancel',
    retry: 'Retry',
    retryNow: 'Retry now',
    reload: 'Reload',
    loading: 'Loading…',
    dismiss: 'Dismiss',
    unknown: 'Unknown',
    keys: {
      ctrl: 'Ctrl',
      alt: 'Alt',
      shift: 'Shift',
      meta: 'Win',
      escape: 'Esc',
      enter: 'Enter',
      space: 'Space',
      tab: 'Tab',
      backspace: 'Backspace',
      arrowUp: '↑',
      arrowDown: '↓',
      arrowLeft: '←',
      arrowRight: '→',
      plus: '+',
      minus: '−',
      wheel: 'Wheel',
    },
    /** WP-93: the feedback "Keep planning" sends to Claude from plan annotations (lib/plan-feedback.ts). */
    planFeedback: {
      intro: {
        one: 'Please revise the plan. My annotation:',
        other: 'Please revise the plan. My {count} annotations:',
      },
      section: 'Section "{path}"',
      line: 'line {line}',
      lines: 'lines {from}–{to}',
      strike: 'Remove this passage.',
      strikeReason: 'Remove this passage: {reason}',
      /** WP-140 §4 (ADR-293): a strike of a whole heading removes its section. */
      strikeSection: 'Remove this whole section.',
      strikeSectionReason: 'Remove this whole section: {reason}',
      /** WP-140 §4: "replace" – also used by the notes of "Implement with notes". */
      replace: 'Replace with: "{replacement}"',
      replaceReason: 'Replace with: "{replacement}" – {reason}',
      general: 'General:',
      /** WP-140 §1 (ADR-290): after the numbered annotations – change only those passages, report per number at the top of the revised plan (live check: a reply before the plan does not come). */
      rules:
        'Change only the passages these annotations concern, unless one of them asks for a larger restructuring. Right below the title of the revised plan, add a short section "## On your annotations": one list item per number, e.g. "- 1: done" or "- 2: not done, because …".',
    },
    /**
     * WP-140 §1 (ADR-290): the section "Implement with notes" appends to the approved plan
     * (lib/plan-feedback.ts `planHintsSection`); location and "General:" come from `planFeedback`.
     */
    planHints: {
      heading: 'Notes for implementation',
      intro:
        'The plan was approved with these notes. Follow them while implementing; where they contradict the plan, the notes take precedence.',
      strike: 'Leave this passage out.',
      strikeReason: 'Leave this passage out: {reason}',
      /** WP-140 §4: a strike of a whole heading leaves its section out. */
      strikeSection: 'Leave this whole section out.',
      strikeSectionReason: 'Leave this whole section out: {reason}',
    },
  },
  shell: {
    /** Window title with sessions waiting for the user (Plan "Fenstertitel"). */
    windowTitle: '({count}) {product}',
    /** WP-65 §1.6b: the default browser could not be started – the link opened in this window. */
    linkFallback: 'The default browser could not be started – the link opened here.',
    sidebar: {
      label: 'Sessions',
      count: { one: '{count} session', other: '{count} sessions' },
      empty: 'No sessions yet.',
      unread: 'Unread',
      pinned: 'Pinned',
      newSession: 'New session',
      fakeBadge: 'Fake',
      fakeHint: 'This server runs the FakeBackend: sessions get simulated answers, not the real Claude Code.',
    },
    session: {
      loading: 'Loading session…',
      notFound: 'This session no longer exists.',
      /** WP-167: the session's computer is no longer coupled (e.g. an old link or a reloaded window). */
      hostUnknown: 'The computer of this session is no longer coupled.',
      backToOverview: 'Back to overview',
      /** WP-164: a session of a project the presentation mode hides (no name). */
      hidden: 'Hidden while presenting.',
      unavailable: 'The session could not be loaded.',
      cwd: 'Working directory',
      /** WP-130 (ADR-275): the worktree Claude switched to (EnterWorktree). */
      workDir: 'Claude works in',
      workDirHint: 'Claude switched to this worktree. Files, changes, branch and new shells follow it.',
      modelDefault: 'Default model',
      permissionMode: 'Mode',
      sessionId: 'Session ID',
      profile: 'Profile',
      context: 'Context',
      contextSource: { sdk: 'measured', estimate: 'estimated' },
      /** WP-63 §1.4: the bar runs up to the autocompact; the color is the share of the model window. */
      contextUntilCompact:
        '{used} of {threshold} until autocompact ({compactPercent}) · model {max} ({percent})',
      contextOfWindow: '{used} of {max} ({percent})',
      contextCompactSoon: 'Autocompact in about {left}',
      /** Per session (C.7): `init.claude_code_version` of its last start. */
      cliVersionLabel: 'Claude Code version',
      cliVersionShort: 'CLI {version}',
      cliVersion: 'Claude Code {version}',
      cliVersionHint: 'Reported by this session at its last start.',
      cliTooOld: 'Older than the version the Agent SDK expects ({required}) – update Claude Code.',
      /** WP-151: the port block of a worktree session – `{variable}` is `PARALLAX_WORKTREE_PORT`, `{port}` its value. */
      ports: {
        label: 'Worktree ports',
        range: '{from}–{to}',
        title: 'Ports {from}–{to} of this worktree',
        variable: '{variable}={port} – for Claude, the setup and every terminal of this session.',
      },
    },
    /** Read-only facts of the server in the settings menu (R3-01, R3-02). */
    info: {
      title: 'About this server',
      claude: 'Claude Code {version}',
      claudeChecking: 'Claude Code: checking…',
      claudeMissing: 'Claude Code: not found',
      claudeUnknown: 'Claude Code: version unknown',
      claudeTooOld: 'Older than the Agent SDK expects (at least {required}).',
      /** WP-62: quiet hint, no error – a newer CLI stays supported. */
      claudeNewerThanTested:
        'Claude Code {version} is newer than the version tested with Parallax ({tested}).',
      sdk: 'Agent SDK {version} · expects Claude Code {required} or newer',
      parallax: 'Parallax {version}',
      data: 'Data: {path}',
      backendFake: 'FakeBackend – no real Claude Code',
    },
    /** WP-63 §1.1: effort levels (row tooltip; WP-127: no longer in the row, WP-147: no longer in the header). */
    effortLevels: { low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' },
    badges: {
      compacting: 'Compacting',
      retrying: 'Retrying',
      queued: { one: '{count} queued', other: '{count} queued' },
      expiredDecisions: { one: '{count} expired decision', other: '{count} expired decisions' },
    },
    /** Labels of the permission modes everywhere (Plan C.3: "Manual" is the UI label of `default`). */
    permissionMode: {
      default: 'Manual',
      acceptEdits: 'Accept edits',
      plan: 'Plan',
      auto: 'Auto',
      dontAsk: "Don't ask",
      bypassPermissions: 'Bypass permissions',
    } satisfies Record<PermissionMode, string>,
    empty: {
      title: 'No session selected',
      description: 'Pick a session on the left or start a new one.',
      welcomeTitle: 'Welcome to {product}',
      welcomeDescription: 'Start your first Claude Code session in a project folder.',
    },
    placeholders: {
      transcript: {
        one: 'Transcript view not connected ({count} item).',
        other: 'Transcript view not connected ({count} items).',
      },
      decisionBar: { one: '{count} open decision', other: '{count} open decisions' },
      decisionCard: 'Decision (view not connected)',
      composer: 'Composer not connected.',
    },
    setup: {
      title: 'Claude Code needs attention',
      description: 'The default profile cannot start sessions yet. Run “pnpm preflight” for details.',
      preflight: 'Details: “pnpm preflight”.',
      /** While the server tests the default profile after its start (R3-03): no warning yet. */
      checkingTitle: 'Checking Claude Code…',
      checkingDescription:
        'Parallax tests the installed claude (version and sign-in) – this takes a few seconds.',
    },
    warnings: {
      title: 'Server warning',
    },
    shortcuts: {
      title: 'Keyboard shortcuts',
      description:
        'Shortcuts do not fire while you type in a text field – except Esc and the ones marked “also in text fields”. Ctrl+Enter answers only from the fields of the decision bar, never from the message field.',
      inInputs: 'also in text fields',
      help: 'Show keyboard shortcuts',
      selectSession: 'Select session 1–9 in the sidebar',
      empty: 'No shortcuts registered.',
      sections: {
        everyday: 'Everyday',
        decisions: 'Answers and plan review',
        window: 'Session and window',
        zoom: 'Zoom',
      },
      zoomWheel: 'Zoom in or out',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      zoomReset: 'Reset zoom to 100 %',
    },
    notifications: {
      region: 'Notifications',
      show: 'Show session',
      toastBody: 'Click to show the session.',
      /** WP-130: in-app hint of a message from Claude with its text. */
      messageWithBody: '{title} – message from Claude: {body}',
      /** WP-159: questions Parallax found in Claude's answer (not Claude's own question). */
      textQuestions: {
        one: '{title} – Parallax: {count} question in Claude’s answer',
        other: '{title} – Parallax: {count} questions in Claude’s answer',
      },
      textQuestionsWithBody: {
        one: '{title} – Parallax: {count} question in Claude’s answer: {body}',
        other: '{title} – Parallax: {count} questions in Claude’s answer: {body}',
      },
      /** WP-161: a message scheduled for later waits for the user (kind `error`, `body` = its start). */
      laterPrompt: {
        failed: '{title} – the scheduled message could not be sent',
        late: '{title} – the scheduled message was missed',
      },
      laterPromptWithBody: {
        failed: '{title} – the scheduled message could not be sent: {body}',
        late: '{title} – the scheduled message was missed: {body}',
      },
      /** WP-160: notices about schedules (`notify.schedule`); sound and toast follow the event “Error”. */
      schedules: {
        missedOne: {
          one: 'Schedule “{name}” missed {count} run – computer off, asleep or Parallax not running',
          other: 'Schedule “{name}” missed {count} runs – computer off, asleep or Parallax not running',
        },
        missedMany: '{plans} schedules missed {count} runs – computer off, asleep or Parallax not running',
        skipped: 'Schedule “{name}” skipped',
        skippedWorking: 'Schedule “{name}” skipped – the previous run has been working since {since}',
        skippedWaiting: 'Schedule “{name}” skipped – the previous run has been waiting for you since {since}',
        skippedLimit: 'Schedule “{name}” skipped – usage limit reached until {until}',
        /** WP-161: a reached limit while paid extra usage is on; the plan's threshold for the 5-hour window. */
        skippedOverage:
          'Schedule “{name}” skipped – usage limit reached until {until}, extra usage would cost money',
        skippedThreshold: 'Schedule “{name}” skipped – the 5-hour window is above {percent} % until {until}',
        failed: 'Schedule “{name}” could not start',
        /** WP-161: a run stopped after the plan's maximum run time. */
        stopped: 'Schedule “{name}”: run stopped after {minutes} min (maximum run time)',
        open: 'Open schedules',
        toastBody: 'Click to open the schedules.',
      },
      permission: {
        title: 'Get notified when a session needs you',
        description:
          'Windows notifications for “waiting for you” and “done” while Parallax is in the background.',
        enable: 'Enable notifications',
        later: 'Not now',
        granted: 'Notifications are on.',
        denied:
          'Notifications are blocked. Allow them in the Chrome settings (chrome://settings/content/notifications) to get toasts.',
      },
      kinds: {
        permission: '{title} – needs permission',
        question: '{title} – has a question',
        plan: '{title} – plan ready for review',
        done: '{title} – done',
        error: '{title} – error',
        rate_limit: '{title} – rate limit reached',
        message: '{title} – message from Claude',
      } satisfies Record<NotificationKind, string>,
    },
    playground: {
      title: 'Playground',
      description: 'Development only: components with sample data, no server.',
      demos: 'Demos',
      noDemos: 'No demos found.',
      demoFailed: 'This demo crashed.',
      openApp: 'Open app',
    },
  },
  /** `status.<DisplayStatusKind>` – label of the status icon (never color only). */
  status: {
    'needs-permission': 'Needs permission',
    'needs-answer': 'Has a question',
    'needs-review': 'Plan ready for review',
    'needs-resume': 'Waiting to resume',
    'needs-text-reply': 'Questions in text',
    error: 'Error',
    interrupted: 'Interrupted',
    'rate-limited': 'Rate limited',
    starting: 'Starting',
    working: 'Working',
    background: 'Working in the background',
    done: 'Done',
    idle: 'Idle',
    sleeping: 'Sleeping',
    external: 'Opened elsewhere',
  } satisfies Record<DisplayStatusKind, string>,
  auth: {
    signedOutTitle: 'Not signed in',
    signedOutDescription:
      'This window has no valid sign-in. Open Parallax through the launcher (pnpm start).',
    devHint: 'Development: open the URL with “#code=…” from the server log.',
    checkAgain: 'Check again',
  },
  connection: {
    connecting: 'Connecting…',
    unreachableTitle: 'Server not reachable',
    unreachableDescription: 'Parallax cannot reach its local server.',
    upgradeRejected:
      'The server answers but refuses the live connection (WebSocket). Check security software or proxies that filter local traffic.',
    retryIn: { one: 'Retrying in {count} second…', other: 'Retrying in {count} seconds…' },
    reconnecting: 'Connection lost – reconnecting…',
    /** WP-87: close 4504 – the server restarts for an update or a rollback. */
    restartingTitle: 'Parallax is restarting…',
    restartingDescription: 'Switching versions. This window reconnects by itself.',
    serverStoppedTitle: 'Parallax server stopped',
    serverStoppedDescription: 'The local server was shut down. Start Parallax again, then reconnect.',
    reconnect: 'Reconnect',
    versionMismatchTitle: 'Parallax was updated',
    versionMismatchDescription:
      'This window and the server run different versions. Reload to continue – if this stays, restart Parallax.',
    versionMismatchStuck:
      'Still here after reloading? Then the running server is older than this window: stop it and start Parallax again.',
    /** R3-05: server messages that failed the contract were dropped (counter of this window). */
    invalidMessages: {
      one: '{count} server message did not match the contract and was dropped.',
      other: '{count} server messages did not match the contract and were dropped.',
    },
    status: {
      connecting: 'Connecting',
      open: 'Connected',
      reconnecting: 'Reconnecting',
      closed: 'Disconnected',
    } satisfies Record<ConnectionStatus, string>,
  },
  settings: {
    label: 'Settings',
    theme: 'Theme',
    themes: { dark: 'Dark', light: 'Light', system: 'System' },
    language: 'Language',
    languages: { en: 'English', de: 'Deutsch' },
    /** ADR-153: the lazy dictionary of the chosen language could not be loaded (shown once). */
    languageLoadFailed:
      'The texts of the chosen language could not be loaded – Parallax stays in English. Reload the window to try again.',
    shortcuts: 'Keyboard shortcuts',
    saveFailed: 'The setting could not be saved.',
  },
};
