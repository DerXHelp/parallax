/**
 * Windows shortcuts (`.lnk`) without a script host (ADR-326): the binary Shell Link format of
 * Microsoft's open specification [MS-SHLLINK] is written and read here, in this process. The one
 * part that only Windows knows – the target as an item ID list – comes from shell32
 * (`ILCreateFromPathW`, `ILGetSize`, `ILFree` through `node:ffi`, lib/ffi.ts); the rest are plain
 * fields. Before, a hidden Windows PowerShell with `-EncodedCommand` drove `WScript.Shell` – a
 * pattern virus scanners take for a script downloader that installs itself.
 *
 * Written: header (show command, icon index 0), the target's ID list, and the Unicode strings
 * description, working directory, arguments and icon location – what `WshShortcut` set before.
 * No LinkInfo block: the ID list alone resolves the target (Explorer, the Startup folder, the start
 * menu, `WshShortcut.TargetPath`); Windows adds its tracking data itself when it needs any.
 * Read: the same strings of any shortcut (Unicode or ANSI, with or without ID list and LinkInfo),
 * enough to tell an own shortcut by the markers in its arguments (system/markers.ts).
 */
import { loadFfi, openLibrary, pointerValue, type FfiFunction } from './ffi';

/** `ShellLinkHeader.HeaderSize`. */
const HEADER_SIZE = 0x4c;
/** `LinkCLSID` 00021401-0000-0000-C000-000000000046 in its on-disk byte order. */
const LINK_CLSID = Buffer.from('0114020000000000c000000000000046', 'hex');

const HAS_LINK_TARGET_ID_LIST = 0x1;
const HAS_LINK_INFO = 0x2;
const HAS_NAME = 0x4;
const HAS_RELATIVE_PATH = 0x8;
const HAS_WORKING_DIR = 0x10;
const HAS_ARGUMENTS = 0x20;
const HAS_ICON_LOCATION = 0x40;
const IS_UNICODE = 0x80;

/** Header offsets (all little endian). */
const FLAGS_OFFSET = 20;
const ICON_INDEX_OFFSET = 56;
const SHOW_COMMAND_OFFSET = 60;

/** `ShowCommand` values the specification allows. */
export const SW_SHOWNORMAL = 1;
export const SW_SHOWMAXIMIZED = 3;
export const SW_SHOWMINNOACTIVE = 7;

/** A `StringData` field counts its characters in 16 bits. */
const MAX_STRING_CHARS = 0xffff;

export interface ShellLinkSpec {
  /** The target as an item ID list, terminator included (`shellIdList`). */
  idList: Buffer;
  /** `NAME_STRING` (the tooltip), empty = none. */
  description: string;
  workingDirectory: string;
  /** One command line (`windowsCommandLine`), empty = none. */
  arguments: string;
  /** Icon file (index 0), null = the target's icon. */
  iconPath: string | null;
  /** `SW_SHOWNORMAL`, `SW_SHOWMAXIMIZED` or `SW_SHOWMINNOACTIVE`. */
  showCommand: number;
}

export interface ShellLinkFields {
  description: string;
  relativePath: string;
  workingDirectory: string;
  arguments: string;
  iconLocation: string;
  iconIndex: number;
  showCommand: number;
  /** The target's ID list (terminator included), null if the shortcut has none. */
  idList: Buffer | null;
}

/** A valid ID list: at most 64 KiB, ends with the 2-byte terminator, every item inside the buffer. */
export function isIdList(idList: Buffer): boolean {
  if (idList.length < 2 || idList.length > 0xffff) return false;
  let offset = 0;
  for (;;) {
    if (offset + 2 > idList.length) return false;
    const size = idList.readUInt16LE(offset);
    if (size === 0) return offset + 2 === idList.length;
    if (size < 2) return false;
    offset += size;
  }
}

function stringData(text: string): Buffer {
  if (text.length > MAX_STRING_CHARS) throw new Error('shortcut string too long');
  const count = Buffer.alloc(2);
  count.writeUInt16LE(text.length, 0);
  return Buffer.concat([count, Buffer.from(text, 'utf16le')]);
}

/** The bytes of a shortcut (see the file comment); throws on an invalid ID list or show command. */
export function encodeShellLink(spec: ShellLinkSpec): Buffer {
  if (!isIdList(spec.idList)) throw new Error('invalid item ID list');
  if (![SW_SHOWNORMAL, SW_SHOWMAXIMIZED, SW_SHOWMINNOACTIVE].includes(spec.showCommand)) {
    throw new Error(`invalid show command ${String(spec.showCommand)}`);
  }
  const strings: Buffer[] = [];
  let flags = IS_UNICODE | HAS_LINK_TARGET_ID_LIST;
  const add = (flag: number, text: string): void => {
    if (text === '') return;
    flags |= flag;
    strings.push(stringData(text));
  };
  // StringData order of the specification: name, relative path, working dir, arguments, icon.
  add(HAS_NAME, spec.description);
  add(HAS_WORKING_DIR, spec.workingDirectory);
  add(HAS_ARGUMENTS, spec.arguments);
  add(HAS_ICON_LOCATION, spec.iconPath ?? '');

  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt32LE(HEADER_SIZE, 0);
  LINK_CLSID.copy(header, 4);
  header.writeUInt32LE(flags, FLAGS_OFFSET);
  header.writeInt32LE(0, ICON_INDEX_OFFSET);
  header.writeUInt32LE(spec.showCommand, SHOW_COMMAND_OFFSET);
  const idListSize = Buffer.alloc(2);
  idListSize.writeUInt16LE(spec.idList.length, 0);
  // ExtraData: only the terminal block (4 zero bytes).
  return Buffer.concat([header, idListSize, spec.idList, ...strings, Buffer.alloc(4)]);
}

/** The fields of a shortcut, or null if `data` is no Shell Link (or cut short). */
export function decodeShellLink(data: Buffer): ShellLinkFields | null {
  if (data.length < HEADER_SIZE || data.readUInt32LE(0) !== HEADER_SIZE) return null;
  if (!data.subarray(4, 20).equals(LINK_CLSID)) return null;
  const flags = data.readUInt32LE(FLAGS_OFFSET);
  let offset = HEADER_SIZE;
  let idList: Buffer | null = null;
  if ((flags & HAS_LINK_TARGET_ID_LIST) !== 0) {
    if (offset + 2 > data.length) return null;
    const size = data.readUInt16LE(offset);
    offset += 2;
    if (offset + size > data.length) return null;
    idList = Buffer.from(data.subarray(offset, offset + size));
    offset += size;
  }
  if ((flags & HAS_LINK_INFO) !== 0) {
    if (offset + 4 > data.length) return null;
    const size = data.readUInt32LE(offset);
    if (size < 4 || offset + size > data.length) return null;
    offset += size;
  }
  const unicode = (flags & IS_UNICODE) !== 0;
  const read = (flag: number): string | null => {
    if ((flags & flag) === 0) return '';
    if (offset + 2 > data.length) return null;
    const count = data.readUInt16LE(offset);
    offset += 2;
    const bytes = unicode ? count * 2 : count;
    if (offset + bytes > data.length) return null;
    const text = data.toString(unicode ? 'utf16le' : 'latin1', offset, offset + bytes);
    offset += bytes;
    return text;
  };
  const description = read(HAS_NAME);
  const relativePath = read(HAS_RELATIVE_PATH);
  const workingDirectory = read(HAS_WORKING_DIR);
  const args = read(HAS_ARGUMENTS);
  const iconLocation = read(HAS_ICON_LOCATION);
  if (
    description === null ||
    relativePath === null ||
    workingDirectory === null ||
    args === null ||
    iconLocation === null
  ) {
    return null;
  }
  return {
    description,
    relativePath,
    workingDirectory,
    arguments: args,
    iconLocation,
    iconIndex: data.readInt32LE(ICON_INDEX_OFFSET),
    showCommand: data.readUInt32LE(SHOW_COMMAND_OFFSET),
    idList,
  };
}

interface Shell32 {
  ILCreateFromPathW: FfiFunction;
  ILGetSize: FfiFunction;
  ILFree: FfiFunction;
}

let shell32: Shell32 | null | undefined;

function loadShell32(): Shell32 | null {
  if (shell32 !== undefined) return shell32;
  shell32 = openLibrary('shell32.dll', {
    ILCreateFromPathW: { return: 'pointer', arguments: ['buffer'] },
    ILGetSize: { return: 'uint32', arguments: ['pointer'] },
    ILFree: { return: 'void', arguments: ['pointer'] },
  });
  return shell32;
}

/**
 * The item ID list of an existing file or folder, as Windows builds it (shell32
 * `ILCreateFromPathW`), or null: no `node:ffi`/shell32 (off Windows), or a path Windows cannot
 * resolve. Synchronous, a few milliseconds.
 */
export function shellIdList(target: string): Buffer | null {
  const api = loadShell32();
  const ffi = loadFfi();
  if (api === null || ffi === null) return null;
  const pidl = pointerValue(api.ILCreateFromPathW(Buffer.from(`${target}\0`, 'utf16le')));
  if (pidl === 0n) return null;
  try {
    const size = api.ILGetSize(pidl);
    if (typeof size !== 'number' || size < 2) return null;
    const list = Buffer.from(ffi.toBuffer(pidl, size));
    return isIdList(list) ? list : null;
  } finally {
    api.ILFree(pidl);
  }
}
