import { describe, expect, it } from 'vitest';
import {
  CREATE_NEW_CONSOLE,
  CREATE_UNICODE_ENVIRONMENT,
  STARTF_USESHOWWINDOW,
  STARTUPINFOW_BYTES,
  SW_SHOWNORMAL,
  consoleWindowCall,
} from './consoleWindow';
import { environmentBlock } from './envBlock';

const SPEC = {
  executablePath: 'C:\\Users\\u\\.local\\bin\\claude.exe',
  args: ['--resume', '9b779de6-0000-4000-8000-000000000001', '--model', 'claude opus'],
  cwd: 'D:\\work\\Projekt Ärger',
  env: { SystemRoot: 'C:\\Windows', PARALLAX: '1' },
};

function text(buffer: Buffer): string {
  const value = buffer.toString('utf16le');
  expect(value.endsWith('\0')).toBe(true);
  return value.slice(0, -1);
}

/** The real start runs only live (it opens a window); here the arguments it gets. */
describe('consoleWindowCall (ADR-326)', () => {
  it('absolute program, quoted command line, folder and the exact environment as NUL-terminated UTF-16', () => {
    const call = consoleWindowCall(SPEC);
    expect(text(call.applicationName)).toBe(SPEC.executablePath);
    expect(text(call.commandLine)).toBe(
      '"C:\\Users\\u\\.local\\bin\\claude.exe" --resume 9b779de6-0000-4000-8000-000000000001 --model "claude opus"',
    );
    expect(text(call.currentDirectory)).toBe(SPEC.cwd);
    expect(call.environment.equals(environmentBlock(SPEC.env))).toBe(true);
  });

  it('a new console, Unicode environment, no handle inheritance, no new process group', () => {
    const call = consoleWindowCall(SPEC);
    expect(call.creationFlags).toBe(CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT);
    // CREATE_NEW_PROCESS_GROUP (0x200) would make the program ignore Ctrl+C.
    expect(call.creationFlags & 0x200).toBe(0);
    // DETACHED_PROCESS (0x8) would leave it without any console.
    expect(call.creationFlags & 0x8).toBe(0);
    expect(call.inheritHandles).toBe(0);
  });

  it('STARTUPINFOW (x64): size 104, shown normally, no std handles', () => {
    const info = consoleWindowCall(SPEC).startupInfo;
    expect(info.length).toBe(STARTUPINFOW_BYTES);
    expect(info.readUInt32LE(0)).toBe(104);
    expect(info.readUInt32LE(60)).toBe(STARTF_USESHOWWINDOW);
    expect(info.readUInt16LE(64)).toBe(SW_SHOWNORMAL);
    for (const offset of [80, 88, 96]) expect(info.readBigUInt64LE(offset)).toBe(0n);
  });

  it('without arguments only the quoted program', () => {
    expect(text(consoleWindowCall({ ...SPEC, args: [] }).commandLine)).toBe(
      '"C:\\Users\\u\\.local\\bin\\claude.exe"',
    );
  });
});
