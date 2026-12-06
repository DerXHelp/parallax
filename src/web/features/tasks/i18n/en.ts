/**
 * English texts of namespace `tasks` – task panel and task strip (Phase 3, WP-55; WP-50
 * registered the namespace as a stub).
 */
export const en = {
  title: 'Tasks',
  kind: {
    agent: 'Agent',
    bash: 'Shell',
    workflow: 'Workflow',
  },
  status: {
    started: 'Started',
    running: 'Running',
    pending: 'Waiting',
    completed: 'Completed',
    failed: 'Failed',
    stopped: 'Stopped',
    killed: 'Killed',
    /** WP-154: the task was open when its source stopped (process exit, restart). */
    interrupted: 'Interrupted',
  },
  panel: {
    label: 'Tasks of this session',
    todos: 'Task list',
    background: 'Background tasks',
    running: { one: '{count} running', other: '{count} running' },
    finished: { one: '{count} finished', other: '{count} finished' },
    /** `{running}` and `{finished}` are the two texts above. */
    summary: '{running} · {finished}',
    /** WP-154: headings of the two groups of rows. */
    runningGroup: 'Running · {count}',
    finishedGroup: 'Finished · {count}',
    stopAll: 'Stop all',
    confirmTitle: { one: 'Stop the running task?', other: 'Stop all {count} running tasks?' },
    confirmText: 'The tasks are stopped one after the other; what they have done so far is kept.',
    confirmStop: 'Stop all',
    cancel: 'Cancel',
    stoppingAll: 'Stopping {done} of {total}…',
    empty: 'No background tasks',
    emptyHint:
      'Agents and shell commands running in the background appear here and stay for the whole conversation. Commands Claude runs directly are in the transcript.',
  },
  row: {
    stopLabel: 'Stop “{description}”',
    /** WP-155: the "…" menu of a running task (Stop lives there). */
    moreLabel: 'More actions for “{description}”',
    stop: 'Stop',
    stopping: 'Stopping…',
    runtime: 'Runtime {duration}',
    tokens: '{count} tokens',
    toolUses: { one: '{count} tool use', other: '{count} tool uses' },
    output: 'Output file:',
    ended: '{status} at {time}',
    transcriptLabel: 'Open the transcript of “{description}”',
    /** WP-154: jump to the tool call that started the task. */
    revealLabel: 'Show “{description}” in the transcript',
    /** WP-154: a long summary (an agent's report) unfolds. */
    more: 'Show more',
    less: 'Show less',
    /** WP-147: what a running task does right now (the CLI's progress text follows, in English). */
    now: 'Now:',
    /** WP-147: no progress report for a while (`{time}` e.g. "3 min"); a long tool call reports nothing. */
    quiet: 'No activity for {time}',
    /** WP-147: time of the last progress report (`{time}` e.g. "12 s", "1 min"). */
    ago: '{time} ago',
  },
  /** WP-154: filter chips of the task panel. */
  filter: {
    statusLabel: 'Filter by status',
    /** Accessible name of a chip: `{label}` its text, `{count}` its rows. */
    chip: '{label}, {count}',
    kindLabel: 'Filter by kind',
    status: {
      all: 'All',
      running: 'Running',
      failed: 'Failed',
      done: 'Done',
    },
    kind: {
      agent: 'Agents',
      bash: 'Shells',
      workflow: 'Workflows',
      /** Kind `other` (a key `other` would read as a plural form). */
      misc: 'Other',
    },
    empty: 'No task matches this filter.',
    reset: 'Show all',
  },
  strip: {
    label: 'Task list',
    progress: '{done} of {total} done',
    /** Collapsed strip: `{progress}` is the text above, `{active}` the item in progress. */
    line: '{progress} · {active}',
    openPanel: 'Tasks',
    openPanelLabel: 'Show the tasks in the side panel',
  },
  todo: {
    pending: 'Pending',
    in_progress: 'In progress',
    completed: 'Completed',
  },
};
