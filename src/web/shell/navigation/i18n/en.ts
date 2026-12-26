import type { ConversationEndReason, RemoteControlState } from '@shared/model';
import type { LabeledLimitWindow } from '@web/lib/account-limits';

/**
 * English texts of namespace `navigation` – WP-35 (sidebar, quick switcher, header, windows).
 * Same syntax as the shell dictionaries (`{name}` placeholders, `{ one, other }` plurals); a
 * namespace object never uses the key `other` (it marks plural forms).
 */
export const en = {
  sidebar: {
    flat: 'Flat list',
    grouped: 'Group by project',
    nextWaiting: 'Next session waiting for you (Alt+N)',
    archive: { one: 'Archive ({count})', other: 'Archive ({count})' },
    archiveTitle: 'Archive',
    archiveBack: 'Back to the sessions',
    archiveEmpty: 'No archived sessions.',
    group: 'Project {name}',
    /** WP-58 (V3-14): collapses the sidebar into the rail (narrow window: closes the overlay). */
    collapse: 'Collapse the sidebar',
    /** WP-90 (GitHub #4): the handle on the right edge. */
    resize: 'Sidebar width',
    width: '{width} px',
    resizeHint: 'Drag to change the width (far left collapses it), double-click for the default',
  },
  /** The collapsed sidebar (V3-14, WP-58): status icons of the sessions, "Show sessions". */
  rail: {
    label: 'Sessions (collapsed sidebar)',
    show: 'Show sessions',
    session: '{title} – {status}',
    sessionUnread: '{title} – {status}, unread',
    /** WP-90: a session of another computer (the computer's name after the label). */
    sessionOnHost: '{label} · {host}',
    /** WP-90: "Waiting for you" as an icon with a counter. */
    waiting: {
      one: 'Next session waiting for you ({count} waiting)',
      other: 'Next session waiting for you ({count} waiting)',
    },
  },
  /** Side panel buttons of the session header (WP-58); "…" menu items in a narrow header. */
  panels: {
    label: 'Side panel',
    plan: 'Plan',
    files: 'Files of this session',
    /** WP-110: diff, review comments and git bar (Ausbau 1). */
    changes: 'Changes',
    tasks: 'Tasks',
    /** WP-71: `{list}` = `running.agents/shells/misc` joined ("2 agents and 1 shell"). */
    tasksRunning: 'Tasks – running: {list}',
    tasksOpen: { one: 'Tasks – {count} open to-do', other: 'Tasks – {count} open to-dos' },
    /** Counter above its maximum (R5W-06: no literal in the component). */
    countOverflow: '{max}+',
  },
  /** Drop zone over the session pane (R4W-02, WP-58). */
  drop: {
    hint: 'Drop to attach',
    unavailable: 'Files cannot be attached to this session here.',
  },
  /** Error boundary of a lazily loaded area (shell/SlotBoundary.tsx, WP-58). */
  slotError: {
    title: 'This area could not be loaded',
    render: 'Something went wrong while showing it. The rest of Parallax keeps working.',
    chunk: 'A part of the app could not be downloaded – maybe Parallax was updated meanwhile.',
    retry: 'Reload',
    confirmReload: 'Reload the whole window? Your sessions keep running on the server.',
    reloadWindow: 'Reload window',
    cancel: 'Cancel',
    /** Quiet slots in running text (R5W-02): one notice per window, the content stays as text. */
    inlineChunk:
      'A part of the app could not be downloaded – maybe Parallax was updated meanwhile. Until the window is reloaded, some content (such as file links) shows as plain text.',
    inlineRender: 'Some content (such as file links) could not be shown and appears as plain text.',
  },
  row: {
    actions: 'Actions for “{title}”',
    branch: 'Branch',
    model: 'Model',
    context: 'Context',
    /** WP-63 §1.4: screen-reader text of the context symbol. */
    compactSoon: 'Autocompact soon',
    /** WP-65 §1.1: screen-reader prefix of a highlighted line (open decision, error, needs_action). */
    needsYou: 'Needs you:',
    /** WP-80: screen-reader text of the draft symbol (`summary.hasDraft`). */
    draft: 'Unsent draft',
    /** WP-115: screen-reader text of a worktree session's branch; its tooltip line. */
    worktreeBranch: 'Worktree branch',
    worktreeOf: 'Worktree of {repo}',
  },
  /** WP-71: what runs in a session – row counters (screen reader), its tooltip, the header button. */
  running: {
    label: 'Running: {list}',
    agents: { one: '{count} agent', other: '{count} agents' },
    shells: { one: '{count} shell', other: '{count} shells' },
    misc: { one: '{count} other task', other: '{count} other tasks' },
    title: 'Running now',
    more: 'and {count} more',
    kind: { agent: 'Agent', bash: 'Shell', workflow: 'Workflow', task: 'Task' },
  },
  /** WP-65 §1.1: Parallax's live line while no CLI sentence comes (no Remote Control). */
  activity: {
    thinking: 'Thinking…',
    run: 'Running: {target}',
    write: 'Writing {target}',
    edit: 'Editing {target}',
    read: 'Reading {target}',
    search: 'Searching: {target}',
    fetch: 'Fetching {target}',
    agent: 'Subagent: {target}',
    tool: '{tool}: {target}',
    toolOnly: 'Using {tool}',
    /** WP-151: the tool waits for a decision (`{target}` = its target, else the tool). */
    awaiting: 'Waiting for approval: {target}',
    /** WP-167: what an open decision asks for (`{target}` = the question, the plan's title, the MCP server). */
    decision: {
      approval: 'Waiting for approval: {target}',
      question: 'Has a question: {target}',
      plan: 'Review plan: {target}',
      input: 'Needs input: {target}',
    },
    decisionOnly: {
      approval: 'Waiting for approval',
      question: 'Has a question',
      plan: 'Plan to review',
      input: 'Needs input',
    },
    /** WP-159 (ADR-312): questions Parallax found in Claude's answer; `{question}` = the first one. */
    textQuestions: {
      one: '{count} question in text: {question}',
      other: '{count} questions in text: {question}',
    },
    textQuestionsOnly: { one: '{count} question in text', other: '{count} questions in text' },
  },
  actions: {
    menu: 'Session actions',
    rename: 'Rename',
    pin: 'Pin',
    unpin: 'Unpin',
    openWindow: 'Open in new window',
    openFolder: 'Open folder in Explorer',
    newSessionHere: 'New session in this project…',
    sleep: 'Put to sleep',
    openExternal: 'Open in external console',
    copyConsoleCommand: 'Copy console command',
    archive: 'Archive',
    restore: 'Restore',
    conversations: 'Earlier conversations…',
    sessionInfo: 'Session info…',
    /** WP-63 §1.3. */
    remove: 'Remove from Parallax…',
    /** WP-64: Remote Control. */
    remoteOn: 'Turn on Remote Control',
    remoteOff: 'Turn off Remote Control',
    openRemote: 'Open in the Claude app',
    copyRemoteLink: 'Copy Remote Control link',
    /** WP-65 §1.3. */
    regenerateTitle: 'Generate title again',
    /** WP-66: a side question from the sidebar. */
    quickAsk: 'Quick question…',
    /** WP-70: sign in from Parallax (at sign-in errors); the output style of the project. */
    signIn: 'Sign in',
    outputStyle: 'Output style…',
    /** WP-97: cmd, PowerShell or Git Bash as a window in the session's folder (WP-153: "as window"). */
    openShell: 'Open shell as window',
    openTerminal: 'Terminal in panel',
    /** WP-104: "Open folder" on a Linux computer (its file manager, not Explorer). */
    openFolderFileManager: 'Open folder in file manager',
    /** WP-115: `session.setUnread`. */
    markUnread: 'Mark as unread',
    markRead: 'Mark as read',
  },
  /** WP-97: the shells of "Open shell as window" and the header button (WP-153: terminal in the panel first). */
  shells: {
    cmd: 'Command Prompt (cmd)',
    powershell: 'PowerShell',
    gitbash: 'Git Bash',
    /** WP-102: Linux shells. */
    login: 'Login shell',
    bash: 'Bash',
    zsh: 'Zsh',
    fish: 'fish',
    pwsh: 'PowerShell 7',
    default: 'Default',
    /** The header button without a pseudo console: the default shell as a window. */
    open: 'Open {shell} in the project folder',
    /** WP-153: the header button – shows or hides the terminal tab (`{shell}` = the default shell). */
    terminal: 'Terminal in panel ({shell})',
    /** WP-153: the first part of the chevron menu – one more terminal in the side panel. */
    newTerminal: 'New terminal in panel',
    /** WP-153: submenu of the chevron menu – the shells as windows. */
    asWindow: 'Open as window',
    choose: 'Choose shell',
    group: 'Terminal and shells',
    settings: 'Console settings…',
    /** WP-105: SHELL_NOT_FOUND of a Linux shell (`{shell}` = the shell's menu text). */
    missing: '{shell} is not installed on this computer.',
  },
  /** WP-66: the popover of "Quick question…" (a side question, never part of the conversation). */
  quickAsk: {
    title: 'Quick question · {title}',
    hint: 'Answered from the conversation – does not go into the context.',
    placeholder: 'Ask about this session…',
    followUp: 'Follow up…',
    ask: 'Ask',
    pending: 'asking…',
    cancel: 'Cancel',
    open: 'Open session',
    noAnswer: 'No answer available',
    busy: 'Too many side questions right now – try again in a moment',
    unavailable: 'Side question not available',
    answered: '{title}: {answer}',
  },
  /** WP-64: Remote Control (sidebar icon, header button and menu). */
  remote: {
    status: 'Remote Control: {state}',
    states: {
      off: 'off',
      connecting: 'connecting…',
      connected: 'connected – open in the Claude app',
      reconnecting: 'connection lost, reconnecting…',
      failed: 'not connected',
    } satisfies Record<RemoteControlState, string>,
    waiting: 'Remote Control: connects when the session starts',
    button: 'Remote Control of “{title}”',
    copied: 'Remote Control link copied.',
    copyFailed: 'The link could not be copied to the clipboard.',
  },
  /** WP-63 §1.3: remove a session from Parallax only (files stay). */
  remove: {
    title: 'Remove session from Parallax?',
    description:
      '“{title}” disappears from the list and from Parallax. Its files stay on disk: the Claude Code transcript, attachments and plan versions – “claude --resume” keeps working.',
    working:
      'This session is working right now. Removing it ends the running turn and the Claude Code process; open decisions are dropped.',
    running: 'The Claude Code process of this session is closed first.',
    confirm: 'Remove',
    removing: 'Removing…',
    cancel: 'Cancel',
  },
  /** WP-63 §1.3: "Clean up archive…" in the archive view. */
  cleanup: {
    open: 'Clean up archive…',
    title: 'Clean up archive',
    description:
      'Removes the selected sessions from Parallax. Their files stay on disk, “claude --resume” keeps working.',
    list: 'Archived sessions',
    selectAll: 'Select all',
    olderThan: 'Older than {days} days',
    lastActive: 'Last active {time}',
    folder: 'Folder',
    empty: 'No archived sessions.',
    remove: { one: 'Remove ({count})', other: 'Remove ({count})' },
    removing: 'Removing…',
    cancel: 'Cancel',
    failed: { one: '{count} session could not be removed:', other: '{count} sessions could not be removed:' },
    failure: '{title}: {error}',
  },
  rename: {
    label: 'Session title',
    hint: 'Enter saves, Esc cancels. Empty = automatic title.',
  },
  console: {
    copied:
      'Console command copied. Secret values of the profile are not in it – the console asks for them. Do not use this session in Parallax while claude runs in the console – two writers would mix up the conversation.',
    copyFailed: 'The console command could not be copied to the clipboard.',
    /** WP-105 (102e): `claude --resume` in the embedded terminal of the session's computer. */
    continueInTerminal: 'Continue in terminal',
    /** WP-105: claude runs in an embedded terminal – the panel at that terminal. */
    showTerminal: 'Show terminal with claude',
  },
  switcher: {
    title: 'Switch session',
    description: 'Type to search by title, folder, branch or profile.',
    placeholder: 'Search sessions…',
    list: 'Sessions',
    empty: 'No matching session.',
    /** WP-167: offered when no session matches. */
    newSession: 'New session…',
    hint: 'Enter opens · Shift+Enter opens in a new window · Esc closes',
    waiting: 'Waiting for you',
    /** WP-115: last option – opens the full-text search with the text. */
    searchContents: 'Search in contents: “{text}”',
  },
  shortcuts: {
    newSession: 'New session',
    messageField: 'To the message field of the selected session',
    quickSwitcher: 'Quick switcher: search and open a session',
    nextWaiting: 'Next session waiting for you (during a walk-through: the next one of the round)',
    rename: 'Rename the selected session',
    toggleSidebar: 'Collapse or expand the sidebar',
    openShell: 'Open the default shell as a window in the folder of the selected session',
    openTerminal: 'Terminal in the side panel; in the terminal: back to the message field',
    newTerminal: 'New terminal with the default shell in the side panel',
    presentation: 'Presentation mode on or off: hides the projects marked for it',
  },
  conversations: {
    title: 'Earlier conversations',
    description:
      'Earlier conversations of this session. Opening one continues it here – the current one stays in this list.',
    empty: 'No earlier conversations.',
    list: 'Earlier conversations',
    untitled: 'Untitled conversation',
    started: 'Started {time}',
    ended: 'Ended {time}',
    open: 'Open',
    opening: 'Opening…',
    notStarted: 'Never sent to Claude – cannot be continued.',
    reasons: {
      clear: 'Cleared (/clear)',
      plan_mode_exit: 'Left plan mode',
      fresh_session: 'New Claude session',
      onboarding: 'Onboarding',
      fork: 'Forked',
      unknown: 'Ended',
      switched: 'Switched to another conversation',
    } satisfies Record<ConversationEndReason, string>,
  },
  info: {
    title: 'Session info',
    description: 'Facts of this session: from its last start, and in the other tabs live from Claude Code.',
    model: 'Model',
    mode: 'Mode',
    cwd: 'Working directory',
    branch: 'Git branch',
    cliVersion: 'Claude Code version',
    apiKeySource: 'Sign-in (API key source)',
    sessionId: 'Session ID',
    profile: 'Profile',
    mcpServers: 'MCP servers',
    none: 'None',
    unknown: 'Unknown',
    notStarted: 'Not started yet – the details appear after the first message.',
    /** `init.apiKeySource` (SDK `ApiKeySource`); unknown values are shown raw. */
    apiKeySources: {
      subscription: 'Subscription (claude.ai)',
      envKey: 'API key (ANTHROPIC_API_KEY)',
      helper: 'API key helper (apiKeyHelper)',
      loginManaged: 'Key managed by /login',
      user: 'API key from the user settings',
      project: 'API key from the project settings',
      org: 'API key of the organization',
      temporary: 'Temporary API key',
      oauth: 'OAuth sign-in',
    },
    /** Status of an MCP server; unknown values are shown raw. */
    mcpStatus: {
      connected: 'Connected',
      failed: 'Failed',
      needsAuth: 'Sign-in needed',
      pending: 'Starting',
      disabled: 'Disabled',
    },
  },
  pane: {
    externalTitle: 'Opened in an external console (since {time})',
    externalRunning: 'Quit claude there – Parallax then takes the session back automatically.',
    externalEnded: 'The console was closed – Parallax is taking the session back.',
    /** 102e, WP-105: "Continue in terminal" – claude runs in the embedded terminal of the session's computer. */
    terminalTitle: 'Running in the terminal (since {time})',
    terminalRunning: 'Quit claude in the terminal – Parallax then takes the session back automatically.',
    terminalEnded: 'claude in the terminal has ended – Parallax is taking the session back.',
    showTerminal: 'Show terminal',
    reclaim: 'Take back',
    archivedTitle: 'Archived',
    archivedDescription: 'This session is read-only until you restore it.',
    restore: 'Restore',
  },
  limits: {
    label: 'Subscription limits',
    windows: {
      five_hour: '5-hour limit',
      seven_day: 'Weekly limit',
      seven_day_opus: 'Weekly limit Opus',
      seven_day_sonnet: 'Weekly limit Sonnet',
      overage: 'Extra usage',
    } satisfies Record<LabeledLimitWindow, string>,
    /** WP-127: the short names in the lines (the full name is the meter's label). */
    windowsShort: {
      five_hour: '5 h',
      seven_day: 'Week',
      seven_day_opus: 'Opus',
      seven_day_sonnet: 'Sonnet',
      overage: 'Extra',
    } satisfies Record<LabeledLimitWindow, string>,
    window: 'Limit ({name})',
    resetsAt: 'Resets at {time}',
    resetsOn: 'Resets on {date}',
    /** WP-127: value text of a limit's meter (screen readers). */
    valueText: '{percent} · {resets}',
    /** WP-163: the one line of a single sign-in: short window name and its reset ("Week · Mon 09:00"). */
    solo: '{window} · {when}',
    /** WP-163: a sign-in whose default label another one shares: its computer added. */
    qualified: '{name} · {host}',
    thisComputer: 'This computer',
    /** Button over the lines: opens the panel. */
    details: 'Show all sign-ins and limits',
    more: '{count} more',
    /** A reached limit: until its reset ("until 14:35"). */
    until: 'until {when}',
    blocked: 'Limit reached until {when}',
    asOf: 'as of {when}',
    /** Panel: where a sign-in is used ("lab: Standard, Plain"). */
    where: '{host}: {profiles}',
    waiting: 'No current values yet',
    /** Profiles with an API key, an own endpoint or a third-party provider (`list` joined). */
    unlimited: 'No subscription limit: {list}',
    /** WP-163: the bar with several sign-ins collapses to one line (the pinned or the fullest). */
    collapse: 'Collapse limits',
    expand: 'Expand limits',
    /** Panel: the menu of a sign-in (pin, rename, hide). */
    actions: 'Actions for {name}',
    pinItem: 'Show when collapsed',
    renameItem: 'Rename',
    hide: 'Hide',
    pinned: 'Shown when collapsed',
    /** Panel footer, folded: hidden sign-ins and profiles without a subscription limit. */
    notShown: 'Not shown ({count})',
    show: 'Show',
    showLabel: 'Show {name}',
    /** Settings → General: the hidden sign-ins. */
    noneHidden: 'No sign-in is hidden.',
    hiddenOffline: '{count} more on computers that are not connected',
    showAll: 'Show all',
    nameLabel: 'Name of this sign-in',
    renameFailed: 'The name could not be saved.',
  },
  /** Actions of window hints (NotificationCenter, `ClientNotice.action`). */
  notices: {
    enableSounds: 'Enable sounds',
  },
  /** WP-115 (F6): the filter above the sidebar list (`SidebarFilter.tsx`). */
  filter: {
    label: 'Filter sessions',
    text: 'Filter by title, folder or branch',
    placeholder: 'Filter…',
    /** WP-127: the magnifier in the sidebar's head (shows or hides the text field). */
    toggle: 'Filter by text (or just type in the list)',
    close: 'Clear and close the text filter',
    statusLabel: 'Show',
    status: {
      all: 'All',
      waiting: 'Waiting',
      working: 'Working',
      unread: 'Unread',
    },
    /** A filter text inside a sentence. */
    quoted: '“{text}”',
    /** Between status and text of an active filter. */
    separator: ' · ',
    empty: 'No session matches the filter ({filter}).',
    reset: 'Show all sessions',
    /** The rail's button while a filter is active. */
    railActive: 'Filter: {filter} – show all sessions',
  },
  /** WP-115 (F6): muted projects (context menu of a project header, `project-mute.ts`). */
  /** WP-164: presentation mode – mark of a project group, the toggle and its hint in the sidebar. */
  /** WP-164: presentation mode – marks on folder groups, the line in the sidebar, the menu item. */
  presentation: {
    hide: 'Hide while presenting',
    show: 'Show while presenting',
    marked: 'Hidden while presenting',
    menuItem: 'Presentation mode',
    line: 'Presentation mode',
    nothingMarked: 'no project marked',
    waiting: { one: '{count} hidden session waiting', other: '{count} hidden sessions waiting' },
    end: 'End',
    rail: 'Presentation mode is on – end it',
    railWaiting: {
      one: 'Presentation mode is on, {count} hidden session waiting – end it',
      other: 'Presentation mode is on, {count} hidden sessions waiting – end it',
    },
  },
  mute: {
    mute: 'Mute notifications',
    unmute: 'Unmute notifications',
    /** Screen-reader text of the bell symbol in the header. */
    muted: 'Notifications muted',
  },
  /**
   * WP-147: the running and failed tasks of the session header (chips, "+N" list, counter pill of a
   * narrow header, details card on hover). `{kind}` = `running.kind.*`, `{time}` a clock ("3:01").
   */
  headerTasks: {
    label: 'Tasks of this session',
    chipRunning: '{kind} “{name}”, running – show in the task panel',
    chipFailed: '{kind} “{name}” failed – show in the task panel',
    more: { one: '{count} more task – show all', other: '{count} more tasks – show all' },
    moreShort: '+{count}',
    /** `{list}` = `running.*` and `failedCount` joined ("2 agents, 1 shell and 1 failed"). */
    pill: 'Tasks: {list} – show all',
    failedCount: { one: '{count} failed', other: '{count} failed' },
    list: 'Running and failed tasks',
    openPanel: 'Open the task panel',
    failed: 'Failed',
    failedAt: 'Failed {time}',
    now: 'Now:',
    quiet: 'No activity for {time}',
    /** Time of the last progress report (`{time}` e.g. "12 s", "1 min"). */
    ago: '{time} ago',
    tokens: '{count} tokens',
    toolUses: { one: '{count} tool use', other: '{count} tool uses' },
    transcript: 'Transcript',
    transcriptLabel: 'Open the transcript of “{name}”',
  },
  /**
   * WP-160: scheduled sessions in the shell – the line at the top of the sidebar, the clock button of the
   * rail, the badge of a run (row and its tooltip) and "Schedules…" of the settings menu. `{when}` is one
   * of `at.*` (`dueParts` of `@web/lib/schedules`: today, within six days, further away).
   */
  schedules: {
    line: { one: 'Scheduled ({count})', other: 'Scheduled ({count})' },
    next: 'next {when}',
    /** Problems since the user last looked: one kind for all of them, else `mixed`. */
    problems: {
      missed: { one: '{count} missed', other: '{count} missed' },
      skipped: { one: '{count} skipped', other: '{count} skipped' },
      failed: { one: '{count} failed', other: '{count} failed' },
      mixed: { one: '{count} problem', other: '{count} problems' },
    },
    /** The clock button of the rail (screen readers and tooltip). */
    rail: 'Schedules',
    railProblems: { one: 'Schedules, {count} problem', other: 'Schedules, {count} problems' },
    at: {
      today: '{time}',
      week: '{weekday} {time}',
      date: '{date} {time}',
    },
    badge: 'Scheduled · {when}',
    detail: 'Schedule “{name}”, due {weekday} {date} {time}',
    /** The plan was deleted (its runs stay). */
    detailDeleted: 'Scheduled run, due {weekday} {date} {time}',
    menuItem: 'Schedules…',
    /** WP-161: only done one-off plans are left (one of them with a problem). */
    lineDone: 'Schedules',
    /** WP-161: a message scheduled for later (`summary.laterPromptAt`). */
    message: 'Message · {when}',
    messageDetail: 'Scheduled message, due {weekday} {date} {time}',
    /** WP-161: held messages (emergency stop, too late, failed) wait for the user – a problem. */
    messageHeld: { one: 'Message held', other: '{count} messages held' },
    messageHeldDetail: {
      one: 'A scheduled message is held – open the session to send or discard it.',
      other: '{count} scheduled messages are held – open the session to send or discard them.',
    },
  },
};
