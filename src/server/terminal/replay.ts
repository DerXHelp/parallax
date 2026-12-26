/**
 * The replay of a terminal's scrollback without its queries (WP-167). Programs ask the terminal
 * things in their output – `ESC[c` (which terminal?), `ESC[6n` (where is the cursor?), colors, modes –
 * and xterm answers through its input. A query that already reached a window was answered then;
 * replayed, xterm would answer it again and the reply would land in the shell as typed text
 * (`^[[?1;2c` at the prompt). The queries draw nothing, so dropping them changes no picture.
 *
 * Output no window has seen yet (a shell started before its first `attach`) keeps its queries: the
 * program still waits for the answer.
 */

/* eslint-disable no-control-regex -- escape sequences are exactly what is matched */
const QUERIES = new RegExp(
  [
    // Device attributes (primary, secondary, tertiary), DECID.
    /\x1b\[[>=]?0*c|\x1bZ/,
    // Device status reports: cursor position, "are you OK", color scheme …
    /\x1b\[\??[\d;]*n/,
    // DECRQM (is this mode set?), XTVERSION, kitty keyboard flags.
    /\x1b\[\??[\d;]*\$p|\x1b\[>0*q|\x1b\[\?u/,
    // Window reports (sizes, title).
    /\x1b\[(?:1[134568]|19|2[01])(?:;\d+)*t/,
    // Colors (OSC 4, 10–19 with `?`).
    /\x1b\](?:4(?:;\d+;\?)+|1\d(?:;\?)+)(?:\x07|\x1b\\)/,
    // DECRQSS, XTGETTCAP.
    /\x1bP[$+]q[^\x07\x1b]*(?:\x07|\x1b\\)/,
  ]
    .map((part) => part.source)
    .join('|'),
  'g',
);
/* eslint-enable no-control-regex */

/**
 * `snapshot` for a replay: queries are dropped from everything but its last `unseen` bytes (output no
 * window received yet).
 */
export function replayOf(snapshot: Uint8Array, unseen: number): Uint8Array {
  const seen = snapshot.subarray(0, Math.max(0, snapshot.length - unseen));
  // latin1 maps every byte to one character and back: UTF-8 text passes unchanged.
  const text = Buffer.from(seen.buffer, seen.byteOffset, seen.byteLength).toString('latin1');
  const cleaned = text.replace(QUERIES, '');
  if (cleaned.length === text.length) return snapshot;
  return Buffer.concat([Buffer.from(cleaned, 'latin1'), snapshot.subarray(seen.length)]);
}
