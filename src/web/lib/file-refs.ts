import { LIMITS } from '@shared/common';
import {
  WIN32_PATHS,
  fromGitBashPath,
  isPosixPathInside,
  posixPathKey,
  resolvePosixPath,
  resolveWindowsPath,
  type PathRules,
} from '@shared/paths';

/**
 * Pure recognizer of file references in text (WP-55, ADR-141, L15): drive paths (`C:\…`, `C:/…`),
 * Git Bash paths (`/c/…`), `file://` URLs and relative paths with a separator and an extension
 * (`src/a.ts`, `./a.ts`, `..\b.md`), each with an optional `:line[:col]` or `#L12[-L20]` suffix.
 * No DOM, no file system, no commands – it only finds and resolves strings. UNC and device paths
 * (`\\server\share`, `//server/share`, `file://server/…`, `\\?\…`) are recognized but marked
 * `unsafe`: they are never resolved, so nothing can touch them (an fs call would leak the NTLM hash,
 * C.10). Web URLs and e-mail addresses are never references. Rendering (FileLink, `verify`) is the
 * caller's business; this module is shared by every package that shows text.
 *
 * Spaces (V4-01): running text splits at whitespace, except that an absolute path continues over
 * single spaces into folder names (`C:\Program Files\nodejs\node.exe`, `extendOverSpaces`); an
 * inline code span is one candidate as a whole (`findCodeRefs`). A cut-off prefix of a name with
 * spaces is never reported. All patterns run in linear time (R5W-05).
 *
 * Host platform (WP-104): every function takes the path rules of the session's HOST (default
 * `WIN32_PATHS` – everything above, unchanged). On a POSIX host (Linux) drive, Git Bash, UNC and device
 * paths are no references; instead absolute paths under well-known roots (`/home/…`, `/tmp/…`, `/usr/…`
 * …, `POSIX_ROOT`) or under the session's cwd, `~/…` (home of the host – unknown to the UI, so only
 * resolved when the home derived from the cwd puts the file under the cwd) and relative paths with `/`.
 * URLs, fractions (`1/2`), dates (`2026/11/21`) and slash commands (`/clear`) stay text.
 */

export type FileRefKind =
  | 'drive'
  | 'git_bash'
  | 'file_url'
  | 'relative'
  | 'unc'
  | 'device'
  /** WP-104, POSIX hosts: an absolute path (`/home/u/a.ts`). */
  | 'posix'
  /** WP-104, POSIX hosts: `~/…` as written (resolved with `resolveFileRef`). */
  | 'home';

/** Which host the text belongs to (WP-104): its path rules and the session's cwd. */
export interface FileRefScope {
  /** Path rules of the session's host; `WIN32_PATHS` = everything as before WP-104. */
  readonly rules: PathRules;
  /** cwd of the session: on a POSIX host absolute paths below it are references too. */
  readonly cwd: string | null;
}

/** The default: a Windows host, no cwd needed (relative references resolve later). */
export const WINDOWS_FILE_REF_SCOPE: FileRefScope = { rules: WIN32_PATHS, cwd: null };

/** Where a reference points to – also the result of `parseFileTarget` (Markdown link targets). */
export interface FileTarget {
  /** Drive, Git Bash and `file://` references: an absolute drive path; relative: as written. */
  path: string;
  line: number | null;
  col: number | null;
  /** Last line of a `#L12-L20` range, else null. */
  endLine: number | null;
  kind: FileRefKind;
  /** UNC/device: recognized but never resolved or linked. */
  unsafe: boolean;
}

export interface FileRef extends FileTarget {
  /** Position in the text: `text.slice(start, end) === raw`. */
  start: number;
  end: number;
  /** The reference as written, including its line suffix. */
  raw: string;
}

/** Characters that end a reference token (besides whitespace): quotes, list separators, glob/shell signs. */
const TOKEN = /[^\s,;"'`<>|*?«»‹›“”„‘’]+/gu;
/** One token right at `lastIndex` (the word after a space, `extendOverSpaces`). */
const WORD = /[^\s,;"'`<>|*?«»‹›“”„‘’]+/uy;
/**
 * Any URL with a scheme (`file://` is handled, the rest is excluded). The scheme is bounded: an
 * unbounded `[A-Za-z0-9+.-]*` rescanned the rest of a long `b.b.b…`/`a-a-a…` word from every letter
 * after a `.`/`-` (quadratic, R5W-05); real schemes are short.
 */
const URL_PATTERN = /(?<![\p{L}\p{N}])([A-Za-z][A-Za-z0-9+.-]{0,31}):\/\/[^\s<>"'`]*/gu;
const WWW_PATTERN = /(?<![\p{L}\p{N}.])www\.[^\s<>"'`]*/giu;
/**
 * E-mail addresses. The lookbehind lets a match start only where the local part can start (R5W-05:
 * without it every position of a long word without `@` rescanned the rest – quadratic); the
 * leftmost match is the same, so the masked text does not change.
 */
const EMAIL_PATTERN =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
/** `:12`, `:12:4`, `#L12`, `#L12C4`, `#L12-L20`. */
const LINE_SUFFIX = /(?::(\d{1,7})(?::(\d{1,7}))?|#L(\d{1,7})(?:C(\d{1,7}))?(?:-L?(\d{1,7})(?:C\d{1,7})?)?)$/;
const DRIVE = /^[A-Za-z]:[\\/]/;
const DRIVE_INSIDE = /(?<![\p{L}\p{N}_])[A-Za-z]:[\\/]/u;
const DEVICE = /^(?:[\\/]{2}[?.][\\/]|[\\/]\?\?[\\/])/;
/** Device paths in running text – their `?` would otherwise split the token (`\\?\C:\x` → `C:\x`). */
const DEVICE_PATTERN = /(?:[\\/]{2}[?.][\\/]|\\\?\?\\)[^\s<>"'`|*]*/g;
const UNC = /^[\\/]{2}[\p{L}\p{N}_$-]/u;
const GIT_BASH = /^\/[A-Za-z]\/[^\\/]/;
/** One segment of a relative path. */
const SEGMENT = String.raw`[\p{L}\p{N}_.@+~$%()\[\]-]+`;
const RELATIVE = new RegExp(String.raw`^(?:\.{1,2}[\\/])*(?:${SEGMENT}[\\/])*${SEGMENT}$`, 'u');
/** An extension: letters and digits with at least one letter (`ts`, `mp4`; not `5`). */
const EXTENSION_TEXT = /^[\p{L}\p{N}]*\p{L}[\p{L}\p{N}]*$/u;
const KEY_PREFIX = /^[\p{L}\p{N}_.-]+=(?=\S)/u;
/** Characters no Windows path holds (besides the `:` of the drive and of a line suffix); controls: `\p{Cc}`. */
const NOT_IN_PATH = /[<>"|?*\p{Cc}]/u;
/** Whitespace other than a plain space (a path in a code span has none). */
const OTHER_WHITESPACE = /[^\S ]/u;
const OPENERS = new Set(['(', '[', '{']);
const TRAILING = new Set(['.', ',', ':', ';', '!']);
const CLOSERS: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

// ---- POSIX hosts (WP-104) ----

/** Roots under which an absolute path in running text is a reference on a POSIX host. */
const POSIX_ROOTS = 'home|root|tmp|usr|etc|var|opt|mnt|media|srv|run|workspace';
/** An absolute path under a well-known root with at least one name below it (`/home/u`, not `/home`). */
const POSIX_ROOT = new RegExp(String.raw`^\/(?:${POSIX_ROOTS})\/[^/]`);
/** Such a path after a prefix that is no path (`→/home/u/x`); not after a word, `:` (`host:/x`) or a path sign. */
const POSIX_ROOT_INSIDE = new RegExp(String.raw`(?<![\p{L}\p{N}_.~/:\\-])\/(?:${POSIX_ROOTS})\/[^/]`, 'u');
/** A relative path with `/` as the only separator (`\` is an ordinary character on Linux). */
const POSIX_RELATIVE = new RegExp(String.raw`^(?:\.{1,2}\/)*(?:${SEGMENT}\/)*${SEGMENT}$`, 'u');
/** `~/` followed by a name (spaces only reach `classify` from a code span, `wholeCodeRef`). */
const POSIX_HOME = /^~\/[^/]/;
/** `/C:/…` – a Windows drive path in a `file:` URL, never a file of a POSIX host. */
const SLASHED_DRIVE = /^\/[A-Za-z]:[\\/]/;

/** The part after the last separator (the name; empty after a trailing separator). */
function lastSegment(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
}

/**
 * Does the last segment carry an extension with at least one letter (`a.ts`, `.env.local`; not
 * `1.5`, not `.env`)? A non-dot character must come before the last dot. Linear, unlike a regex
 * that would retry every start position.
 */
function hasExtension(path: string): boolean {
  const name = lastSegment(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 && /[^.]/.test(name.slice(0, dot)) && EXTENSION_TEXT.test(name.slice(dot + 1));
}

/**
 * Drops trailing punctuation and closing brackets without an opening one in the token. Counts the
 * brackets once (linear – R5W-05: counting again per dropped character was quadratic).
 */
function trimEnd(token: string): string {
  const counts = new Map<string, number>();
  for (const char of token) {
    if (OPENERS.has(char) || CLOSERS[char] !== undefined) counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  let end = token.length;
  while (end > 0) {
    const last = token.charAt(end - 1);
    const opener = CLOSERS[last];
    if (TRAILING.has(last)) {
      end--;
      continue;
    }
    const closers = counts.get(last) ?? 0;
    if (opener !== undefined && (counts.get(opener) ?? 0) < closers) {
      counts.set(last, closers - 1);
      end--;
      continue;
    }
    break;
  }
  return token.slice(0, end);
}

function positive(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

interface Suffixed {
  body: string;
  line: number | null;
  col: number | null;
  endLine: number | null;
}

function splitSuffix(value: string): Suffixed {
  const match = LINE_SUFFIX.exec(value);
  if (match === null) return { body: value, line: null, col: null, endLine: null };
  const line = positive(match[1] ?? match[3]);
  return {
    body: value.slice(0, match.index),
    line,
    col: line === null ? null : positive(match[2] ?? match[4]),
    endLine: line === null ? null : positive(match[5]),
  };
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

type Classified = Pick<FileTarget, 'path' | 'kind' | 'unsafe'>;

function isPosix(scope: FileRefScope): boolean {
  return scope.rules.flavor === 'posix';
}

/** Segments that end with a dot are prose (`e.g./i.e.`), not names (Windows even drops the dot). */
function hasProseSegment(segments: readonly string[]): boolean {
  return segments.some((segment) => segment !== '.' && segment !== '..' && segment.endsWith('.'));
}

/**
 * POSIX `classify`: absolute paths (running text: under a well-known root or the cwd; a link target:
 * any), `~/…` and relative paths with `/`. `//…` (protocol-relative, comments) is never a path here.
 */
function classifyPosix(body: string, relativeNeedsExtension: boolean, cwd: string | null): Classified | null {
  if (body.startsWith('~/')) {
    if (!POSIX_HOME.test(body) || hasProseSegment(body.slice(2).split('/'))) return null;
    return { path: body, kind: 'home', unsafe: false };
  }
  if (body.startsWith('/')) {
    if (body.startsWith('//') || body.length < 2 || SLASHED_DRIVE.test(body)) return null;
    // A link target is explicit; running text needs a known root or the session's folder.
    if (!relativeNeedsExtension || POSIX_ROOT.test(body)) return { path: body, kind: 'posix', unsafe: false };
    if (cwd === null || posixPathKey(cwd) === '/') return null;
    const resolved = resolvePosixPath(body, body);
    return resolved !== null && isPosixPathInside(resolved, cwd)
      ? { path: body, kind: 'posix', unsafe: false }
      : null;
  }
  if (/^[\\~$%]/.test(body) || !POSIX_RELATIVE.test(body)) return null;
  const segments = body.split('/');
  if (hasProseSegment(segments)) return null;
  if (relativeNeedsExtension && (segments.length < 2 || !hasExtension(body))) return null;
  if (!/[^/.]/.test(body)) return null;
  return { path: body, kind: 'relative', unsafe: false };
}

/** Kind and normalized path of a reference body (without suffix); null when it is no path. */
function classify(
  body: string,
  relativeNeedsExtension: boolean,
  scope: FileRefScope = WINDOWS_FILE_REF_SCOPE,
): Classified | null {
  if (isPosix(scope)) return classifyPosix(body, relativeNeedsExtension, scope.cwd);
  if (DEVICE.test(body)) return { path: body, kind: 'device', unsafe: true };
  if (UNC.test(body)) return { path: body, kind: 'unc', unsafe: true };
  if (DRIVE.test(body)) return body.length > 3 ? { path: body, kind: 'drive', unsafe: false } : null;
  if (GIT_BASH.test(body)) {
    const path = fromGitBashPath(body);
    return path === null ? null : { path, kind: 'git_bash', unsafe: false };
  }
  // Rooted without a drive, home/environment prefixes (`~/`, `$HOME/`, `%TEMP%\`) – unknown bases.
  if (/^[\\/~$%]/.test(body) || !RELATIVE.test(body)) return null;
  const segments = body.split(/[\\/]/);
  // Windows drops a trailing dot of a name – such a "segment" is prose (`e.g./i.e.`), not a path.
  if (hasProseSegment(segments)) return null;
  if (relativeNeedsExtension && (segments.length < 2 || !hasExtension(body))) return null;
  if (!/[^\\/.]/.test(body)) return null;
  return { path: body, kind: 'relative', unsafe: false };
}

/**
 * `file:///C:/x`, `file://localhost/C:/x` → drive path; `file://host/share` → unsafe UNC. On a POSIX
 * host `file:///home/u/x` and `file://localhost/home/u/x` → `/home/u/x`; another host is no reference.
 */
function classifyFileUrl(rest: string, scope: FileRefScope = WINDOWS_FILE_REF_SCOPE): Classified | null {
  const decoded = decode(rest);
  if (isPosix(scope)) {
    const path = /^(?:localhost)?(\/.*)$/i.exec(decoded)?.[1] ?? null;
    if (path === null || path.length < 2 || path.startsWith('//') || SLASHED_DRIVE.test(path)) return null;
    return { path, kind: 'file_url', unsafe: false };
  }
  const local = /^(?:\/|localhost\/)([A-Za-z]:[\\/].*)$/i.exec(decoded);
  if (local !== null) {
    const path = local[1] ?? '';
    return path.length > 3 ? { path, kind: 'file_url', unsafe: false } : null;
  }
  if (/^[A-Za-z]:[\\/]./.test(decoded)) return { path: decoded, kind: 'file_url', unsafe: false };
  const host = /^([^/\\]+)[/\\]/.exec(decoded);
  if (host === null || /^localhost$/i.test(host[1] ?? '')) return null;
  return { path: `\\\\${decoded.replace(/\//g, '\\')}`, kind: 'unc', unsafe: true };
}

function deviceTarget(path: string): FileTarget {
  return { path, line: null, col: null, endLine: null, kind: 'device', unsafe: true };
}

function makeRef(text: string, start: number, end: number, target: FileTarget): FileRef {
  return { ...target, start, end, raw: text.slice(start, end) };
}

/** A `file://` URL in running text (the scheme match covers it up to whitespace). */
function fileUrlRef(text: string, start: number, match: string, scope: FileRefScope): FileRef | null {
  const value = trimEnd(match);
  const { body, line, col, endLine } = splitSuffix(value);
  const target = classifyFileUrl(body.slice('file://'.length), scope);
  if (target === null) return null;
  return makeRef(text, start, start + value.length, { ...target, line, col, endLine });
}

/** One token of running text (between delimiters); null when it holds no reference. */
function tokenRef(text: string, tokenStart: number, token: string, scope: FileRefScope): FileRef | null {
  let offset = 0;
  while (offset < token.length && OPENERS.has(token.charAt(offset))) offset++;
  const key = KEY_PREFIX.exec(token.slice(offset));
  if (key !== null) offset += key[0].length;
  let value = token.slice(offset);
  if (isPosix(scope)) {
    // An absolute path under a known root after a prefix that is no path (`→/home/u/x`).
    if (!value.startsWith('/') && !value.startsWith('~/')) {
      const inside = POSIX_ROOT_INSIDE.exec(value);
      if (inside !== null && inside.index > 0 && !POSIX_RELATIVE.test(value)) {
        offset += inside.index;
        value = value.slice(inside.index);
      }
    }
  } else if (!DRIVE.test(value) && !DEVICE.test(value) && !UNC.test(value) && !GIT_BASH.test(value)) {
    // A drive path after a prefix that is no path (`→C:\x`, `at:C:\x`).
    const inside = DRIVE_INSIDE.exec(value);
    if (inside !== null && inside.index > 0 && !RELATIVE.test(value)) {
      offset += inside.index;
      value = value.slice(inside.index);
    }
  }
  value = trimEnd(value);
  if (value === '' || value.length > LIMITS.pathChars) return null;
  const { body, line, col, endLine } = splitSuffix(value);
  const target = classify(body, true, scope);
  if (target === null) return null;
  const start = tokenStart + offset;
  return makeRef(text, start, start + value.length, { ...target, line, col, endLine });
}

/**
 * V4-01: an absolute path with spaces in folder names, in running text (`C:\Program Files\nodejs\
 * node.exe`, `C:\Users\Max Mustermann\a.md`). Prose has no quotes around it, so the rule is narrow:
 * - the path goes on over single spaces only into a folder name: a later word has to hold a
 *   separator of the path's own style (`\` after `C:\`, `/` after `C:/` and `/c/`);
 * - the result ends in a file with an extension or in a separator (no extensionless guess);
 * - a word with an extension before a space ends the path (`C:\a\b.ts and c.md`,
 *   `C:\a\b.ts and src\c.md`), and so do a colon (`… and C:\x`), punctuation and a line suffix.
 * A base whose name has no extension and is directly followed by another word may be the start of
 * a name with spaces (`…\Projekt mit Leerzeichen`, `…\My File.txt`): that base is dropped (null)
 * instead of linking – or refusing – a mere prefix. Each step looks at most `LIMITS.pathChars`
 * ahead and stops at the next drive, so long texts stay linear.
 * POSIX hosts (WP-104, `/home/u/My Project/a.md`, `~/My Notes/a.md`): the same extension with `/`, but
 * a base without an extension stays a reference (`/etc/hosts contains …`): names with spaces are rare
 * on Linux, many files have no extension, and the stat check (`verify`) keeps a prefix that does not
 * exist plain text.
 */
function extendOverSpaces(
  text: string,
  working: string,
  ref: FileRef,
  tokenEnd: number,
  scope: FileRefScope,
): FileRef | null {
  const posix = isPosix(scope);
  if (posix ? ref.kind !== 'posix' && ref.kind !== 'home' : ref.kind !== 'drive' && ref.kind !== 'git_bash') {
    return ref;
  }
  // Trimmed punctuation or brackets, a line suffix, a trailing separator or a file name: complete.
  if (ref.end !== tokenEnd || splitSuffix(ref.raw).body !== ref.raw) return ref;
  const tail = lastSegment(ref.raw);
  if (tail === '' || hasExtension(tail)) return ref;
  const separator = posix || ref.kind === 'git_bash' ? '/' : ref.raw.charAt(2);
  const otherSeparator = separator === '/' ? '\\' : '/';
  let best: FileRef | null = null;
  let previous = tail;
  let position = ref.end;
  while (working.charAt(position) === ' ') {
    // No name starts with a space; a name with an extension before a space ends the path.
    if (previous === '' || hasExtension(previous)) break;
    WORD.lastIndex = position + 1;
    const word = WORD.exec(working)?.[0];
    if (word === undefined) break;
    const end = position + 1 + word.length;
    if (end - ref.start > LIMITS.pathChars || word.includes(otherSeparator)) break;
    const first = word.indexOf(separator);
    if (first < 0) {
      if (word.includes(':')) break;
      previous = word;
      position = end;
      continue;
    }
    if (first === 0 || word.slice(0, first).includes(':')) break;
    const raw = trimEnd(text.slice(ref.start, end));
    const { body, line, col, endLine } = splitSuffix(raw);
    if (body.includes(':', posix ? 0 : 2)) break;
    const name = lastSegment(body);
    const target = name === '' || hasExtension(name) ? classify(body, true, scope) : null;
    if (target?.kind === ref.kind) {
      best = makeRef(text, ref.start, ref.start + raw.length, { ...target, line, col, endLine });
    }
    if (raw.length < end - ref.start || line !== null) break;
    previous = lastSegment(word);
    position = end;
  }
  if (best !== null) return best;
  if (posix) return ref;
  WORD.lastIndex = ref.end + 1;
  const continues = working.charAt(ref.end) === ' ' && WORD.test(working);
  return continues ? null : ref;
}

/** Replaces the matches of `pattern` with spaces (same length, so offsets stay valid). */
function mask(text: string, pattern: RegExp, onMatch?: (match: string, index: number) => void): string {
  let out = '';
  let position = 0;
  for (const match of text.matchAll(pattern)) {
    onMatch?.(match[0], match.index);
    out += text.slice(position, match.index) + ' '.repeat(match[0].length);
    position = match.index + match[0].length;
  }
  return out + text.slice(position);
}

/**
 * Every file reference of `text`, in order and without overlaps. Positions refer to `text`.
 * Never throws; texts without a separator return quickly. `scope`: the host the text belongs to.
 */
export function findFileRefs(text: string, scope: FileRefScope = WINDOWS_FILE_REF_SCOPE): FileRef[] {
  if (!/[\\/]/.test(text)) return [];
  const posix = isPosix(scope);
  const refs: FileRef[] = [];
  let working = mask(text, URL_PATTERN, (match, index) => {
    if (!/^file:\/\//i.test(match)) return;
    const ref = fileUrlRef(text, index, match, scope);
    if (ref !== null) refs.push(ref);
  });
  working = mask(working, DEVICE_PATTERN, (match, index) => {
    // Masked on every host (the `?` would split the token); a reference only on Windows.
    const value = trimEnd(match);
    if (!posix && value.length > 4)
      refs.push(makeRef(text, index, index + value.length, deviceTarget(value)));
  });
  working = mask(working, WWW_PATTERN);
  if (working.includes('@')) working = mask(working, EMAIL_PATTERN);
  let consumed = 0;
  for (const token of working.matchAll(TOKEN)) {
    // Words a path with spaces already took.
    if (token.index < consumed) continue;
    const base = tokenRef(text, token.index, token[0], scope);
    const ref =
      base === null ? null : extendOverSpaces(text, working, base, token.index + token[0].length, scope);
    if (ref === null) continue;
    refs.push(ref);
    consumed = ref.end;
  }
  return refs.sort((a, b) => a.start - b.start);
}

/**
 * The whole text of an inline code span as one absolute path (V4-01): spaces are allowed anywhere,
 * also in the file name (`C:\Users\Max Mustermann\My File.txt`). Not for a command or several paths:
 * no characters a path never holds, no colon after the drive (except a line suffix), no name that
 * starts or ends with a space, and no word with an extension before a space (`C:\a\b.ts and c.md`,
 * `C:\x\tool.exe --help`). Null when the span is something else. POSIX hosts (WP-104): the same
 * for an absolute path under a known root or the cwd and for `~/…`, without any colon.
 */
function wholeCodeRef(code: string, scope: FileRefScope): FileRef | null {
  const posix = isPosix(scope);
  const value = code.trim();
  if (!value.includes(' ') || value.length > LIMITS.pathChars) return null;
  const absolute = posix
    ? value.startsWith('/') || value.startsWith('~/')
    : DRIVE.test(value) || GIT_BASH.test(value);
  if (!absolute) return null;
  if (NOT_IN_PATH.test(value) || OTHER_WHITESPACE.test(value)) return null;
  const { body, line, col, endLine } = splitSuffix(value);
  if (body.includes(':', posix ? 0 : 2)) return null;
  for (const segment of body.split(posix ? '/' : /[\\/]/)) {
    if (segment !== segment.trim()) return null;
    const words = segment.split(' ');
    if (words.slice(0, -1).some((word) => hasExtension(word))) return null;
  }
  const target = classify(body, true, scope);
  const kinds: readonly FileRefKind[] = posix ? ['posix', 'home'] : ['drive', 'git_bash'];
  if (target === null || !kinds.includes(target.kind)) return null;
  const start = code.indexOf(value);
  return makeRef(code, start, start + value.length, { ...target, line, col, endLine });
}

/**
 * File references of an inline code span (V4-01): the span as one path when it is one
 * (`wholeCodeRef`), else the references of its text like running text (a command with a path).
 */
export function findCodeRefs(code: string, scope: FileRefScope = WINDOWS_FILE_REF_SCOPE): FileRef[] {
  const whole = wholeCodeRef(code, scope);
  return whole === null ? findFileRefs(code, scope) : [whole];
}

/**
 * The home folder of a POSIX host as far as the cwd tells it (`/home/<name>`, `/root`), else null.
 * The UI does not know the real one (no contract field), so `resolveHome` only accepts a result
 * below the cwd – then the guess cannot point anywhere the session does not work in anyway.
 */
function homeOf(cwd: string): string | null {
  const key = posixPathKey(cwd);
  return (/^\/home\/[^/]+/.exec(key) ?? /^\/root(?=\/|$)/.exec(key))?.[0] ?? null;
}

/** `~/…` on a POSIX host: against the home derived from the cwd, only when the file lies under the cwd. */
function resolveHome(path: string, cwd: string | null): string | null {
  if (cwd === null || !path.startsWith('~/')) return null;
  const home = homeOf(cwd);
  if (home === null) return null;
  const resolved = resolvePosixPath(home, path.slice(2));
  return resolved !== null && isPosixPathInside(resolved, cwd) ? resolved : null;
}

/**
 * The absolute path of a reference on its host (`rules`, default Windows): relative ones against
 * `cwd` (null without one), `~/…` see `resolveHome`, the others only normalized (Windows: `/` → `\`;
 * `..` resolved). Null for unsafe references and for every result that fails the C.10 filter of
 * the host (`rules.resolve`).
 */
export function resolveFileRef(
  ref: Pick<FileTarget, 'path' | 'kind' | 'unsafe'>,
  cwd: string | null,
  rules: PathRules = WIN32_PATHS,
): string | null {
  if (ref.unsafe) return null;
  if (ref.kind === 'relative') return cwd === null ? null : rules.resolve(cwd, ref.path);
  if (ref.kind === 'home') return rules.flavor === 'posix' ? resolveHome(ref.path, cwd) : null;
  return rules.resolve(ref.path, ref.path);
}

/** `classify` of a link target: an (encoded) `#` belongs to the name, unlike in running text. */
function classifyTarget(path: string, scope: FileRefScope): Classified | null {
  const direct = classify(path, false, scope);
  if (direct !== null || !path.includes('#')) return direct;
  const named = classify(path.replaceAll('#', '_'), false, scope);
  return named?.kind === 'relative' || named?.kind === 'home' ? { ...named, path } : null;
}

/**
 * The target of a Markdown link (`[text](target)`) when it is local: a drive path, a Git Bash path,
 * `file:///C:/…` or a relative path (no extension needed – a link is explicit); `#L12`/`:12` give
 * the line, another fragment or a query is dropped. Link destinations come percent-encoded (`\` →
 * `%5C`): fragment and query are split off first, then each part is decoded (WP-167: `C%23/a.md` is the
 * folder `C#`). Null for web URLs, other schemes, anchors and rooted paths;
 * `file://host/…` and UNC targets come back `unsafe`. On a POSIX host (`rules`, WP-104) any absolute
 * path (`/docs/a.md`), `~/…` and `file:///home/…` are local targets instead of drive paths.
 */
export function parseFileTarget(target: string, rules: PathRules = WIN32_PATHS): FileTarget | null {
  const scope: FileRefScope = { rules, cwd: null };
  const raw = target.trim();
  if (raw === '' || raw.startsWith('#') || raw.startsWith('?')) return null;
  const hashAt = raw.indexOf('#');
  const fragment = hashAt >= 0 ? decode(raw.slice(hashAt)) : '';
  let base = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const queryAt = base.indexOf('?');
  if (queryAt > 0 && !/^file:/i.test(base)) base = base.slice(0, queryAt);
  const value = decode(base);
  if (value === '' || value.length > LIMITS.pathChars) return null;
  const fileUrl = /^file:\/\/(.*)$/i.exec(value);
  if (fileUrl === null && /^[A-Za-z][A-Za-z0-9+.-]+:/.test(value)) return null;
  // `#L12` counts as the line suffix; any other fragment is dropped.
  const anchor = splitSuffix(`x${fragment}`);
  const suffix = anchor.body === 'x' && fragment !== '' ? { ...anchor, body: value } : splitSuffix(value);
  const { body: path, line, col, endLine } = suffix;
  const kind =
    fileUrl === null ? classifyTarget(path, scope) : classifyFileUrl(path.slice('file://'.length), scope);
  return kind === null ? null : { ...kind, line, col, endLine };
}

/**
 * The absolute path of a path string from a tool input or a tool result (`file_path`, Grep/Glob
 * hits): drive and Git Bash paths are normalized, relative ones resolved against `cwd`; UNC, device
 * and rooted paths without a drive give null. On a POSIX host (`rules`, WP-104): absolute paths are
 * normalized, `~/…` see `resolveHome`, relative ones resolved against `cwd`, drive paths give null.
 */
export function resolveFilePath(
  path: string,
  cwd: string | null,
  rules: PathRules = WIN32_PATHS,
): string | null {
  const value = path.trim();
  if (value === '' || value.length > LIMITS.pathChars) return null;
  if (rules.flavor === 'posix') {
    if (value.startsWith('/')) return resolvePosixPath(value, value);
    if (value.startsWith('~/')) return resolveHome(value, cwd);
    if (value.startsWith('~') || /^[A-Za-z]:/.test(value)) return null;
    return cwd === null ? null : resolvePosixPath(cwd, value);
  }
  if (DRIVE.test(value)) return resolveWindowsPath(value, value);
  const bash = GIT_BASH.test(value) ? fromGitBashPath(value) : null;
  if (bash !== null) return resolveWindowsPath(bash, bash);
  if (/^[\\/]/.test(value) || /^[A-Za-z]:/.test(value)) return null;
  return cwd === null ? null : resolveWindowsPath(cwd, value);
}
