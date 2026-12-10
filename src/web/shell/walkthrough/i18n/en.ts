/**
 * Namespace `walkthrough` (WP-159 §3.7, shell/walkthrough): the walk-through bar – one round through
 * every waiting and unread session – and its start buttons. Package 159d.
 */
export const en = {
  label: 'Go through',
  /** The bar as a region (screen readers). */
  region: 'Walk-through',
  /** "Go through" next to "Waiting" and in the collapsed rail (label and tooltip). */
  start: 'Go through – everything waiting, one after the other',
  separator: '·',
  progress: '{position} of {total}',
  back: 'Back',
  next: 'Next',
  /** The round did not move on by itself (text in the field, typing); `{keys}` = Alt+N. */
  nextHint: 'Next with {keys}',
  menu: 'Walk-through options',
  includeUnread: 'Include unread',
  stop: 'End the walk-through',
  finished: 'All done',
  close: 'Close',
  /** Start without anything open (a short notice). */
  nothing: 'Nothing to do',
  shortcuts: {
    start: 'Go through everything waiting for you, one session after the other',
  },
};
