import { describe, expect, it } from 'vitest';
import {
  SW_SHOWMINNOACTIVE,
  SW_SHOWNORMAL,
  decodeShellLink,
  encodeShellLink,
  isIdList,
  shellIdList,
  type ShellLinkSpec,
} from './shellLink';

/** One item carrying `name`, then the terminator. */
function idList(name: string): Buffer {
  const body = Buffer.from(name, 'utf16le');
  const item = Buffer.alloc(2 + body.length);
  item.writeUInt16LE(item.length, 0);
  body.copy(item, 2);
  return Buffer.concat([item, Buffer.alloc(2)]);
}

const SPEC: ShellLinkSpec = {
  idList: idList('node.exe'),
  description: 'Parallax',
  workingDirectory: 'D:\\Bürotools\\Größe Ü\\Parallax',
  arguments: '--use-system-ca --use-env-proxy "D:\\Bürotools\\Größe Ü\\Parallax\\start.mjs"',
  iconPath: 'D:\\Bürotools\\Größe Ü\\Parallax\\parallax.ico',
  showCommand: SW_SHOWMINNOACTIVE,
};

describe('Shell Link format ([MS-SHLLINK], ADR-326)', () => {
  it('writes the header, the ID list and the Unicode strings; reads them back', () => {
    const data = encodeShellLink(SPEC);
    expect(data.readUInt32LE(0)).toBe(0x4c);
    expect(data.subarray(4, 20).toString('hex')).toBe('0114020000000000c000000000000046');
    // HasLinkTargetIDList | HasName | HasWorkingDir | HasArguments | HasIconLocation | IsUnicode.
    expect(data.readUInt32LE(20)).toBe(0x1 | 0x4 | 0x10 | 0x20 | 0x40 | 0x80);
    expect(data.readUInt32LE(60)).toBe(7);
    // The ID list follows the header with its size; the data end with the terminal block.
    expect(data.readUInt16LE(0x4c)).toBe(SPEC.idList.length);
    expect(data.subarray(-4).equals(Buffer.alloc(4))).toBe(true);
    expect(decodeShellLink(data)).toEqual({
      description: 'Parallax',
      relativePath: '',
      workingDirectory: SPEC.workingDirectory,
      arguments: SPEC.arguments,
      iconLocation: SPEC.iconPath,
      iconIndex: 0,
      showCommand: 7,
      idList: SPEC.idList,
    });
  });

  it('leaves empty strings out (no flag, no field)', () => {
    const data = encodeShellLink({ ...SPEC, description: '', arguments: '', iconPath: null, showCommand: SW_SHOWNORMAL });
    expect(data.readUInt32LE(20)).toBe(0x1 | 0x10 | 0x80);
    expect(decodeShellLink(data)).toMatchObject({
      description: '',
      arguments: '',
      iconLocation: '',
      workingDirectory: SPEC.workingDirectory,
      showCommand: 1,
    });
  });

  it('refuses an invalid ID list, show command or an overlong string', () => {
    expect(() => encodeShellLink({ ...SPEC, idList: Buffer.alloc(0) })).toThrow(/item ID list/);
    expect(() => encodeShellLink({ ...SPEC, idList: Buffer.from([4, 0, 1, 2]) })).toThrow(/item ID list/);
    expect(() => encodeShellLink({ ...SPEC, showCommand: 0 })).toThrow(/show command/);
    expect(() => encodeShellLink({ ...SPEC, arguments: 'x'.repeat(0x10000) })).toThrow(/too long/);
  });

  it('isIdList: items inside the buffer, terminator exactly at the end', () => {
    expect(isIdList(Buffer.alloc(2))).toBe(true);
    expect(isIdList(idList('a'))).toBe(true);
    expect(isIdList(Buffer.concat([idList('a'), Buffer.alloc(2)]))).toBe(false);
    expect(isIdList(Buffer.from([1, 0, 0, 0]))).toBe(false);
    expect(isIdList(Buffer.from([9, 0, 0, 0]))).toBe(false);
  });

  it('reads a shortcut with LinkInfo and ANSI strings (another program, an older Windows)', () => {
    const header = Buffer.alloc(0x4c);
    header.writeUInt32LE(0x4c, 0);
    Buffer.from('0114020000000000c000000000000046', 'hex').copy(header, 4);
    // HasLinkInfo | HasRelativePath | HasArguments, not Unicode.
    header.writeUInt32LE(0x2 | 0x8 | 0x20, 20);
    header.writeUInt32LE(1, 60);
    const linkInfo = Buffer.alloc(0x1c + 8);
    linkInfo.writeUInt32LE(linkInfo.length, 0);
    const ansi = (text: string): Buffer => {
      const size = Buffer.alloc(2);
      size.writeUInt16LE(text.length, 0);
      return Buffer.concat([size, Buffer.from(text, 'latin1')]);
    };
    const data = Buffer.concat([header, linkInfo, ansi('..\\tool.exe'), ansi('--run "D:\\Tools\\x"'), Buffer.alloc(4)]);
    expect(decodeShellLink(data)).toMatchObject({
      relativePath: '..\\tool.exe',
      arguments: '--run "D:\\Tools\\x"',
      idList: null,
    });
  });

  it('anything else is no shortcut: too short, other header or class, cut-off fields', () => {
    const data = encodeShellLink(SPEC);
    expect(decodeShellLink(Buffer.from('lnk'))).toBeNull();
    expect(decodeShellLink(Buffer.alloc(200))).toBeNull();
    const otherClass = Buffer.from(data);
    otherClass[4] = 0x02;
    expect(decodeShellLink(otherClass)).toBeNull();
    for (const cut of [0x4c + 1, 0x4c + 2 + SPEC.idList.length + 3, data.length - 30]) {
      expect(decodeShellLink(data.subarray(0, cut))).toBeNull();
    }
  });

  it.runIf(process.platform === 'win32')('shellIdList: Windows builds the list of an existing file, none for a missing one', () => {
    const list = shellIdList(process.execPath);
    expect(list).not.toBeNull();
    if (list !== null) expect(isIdList(list)).toBe(true);
    expect(shellIdList('C:\\does-not-exist-parallax\\node.exe')).toBeNull();
  });

  it.runIf(process.platform !== 'win32')('shellIdList: none off Windows', () => {
    expect(shellIdList('/usr/bin/node')).toBeNull();
  });
});
