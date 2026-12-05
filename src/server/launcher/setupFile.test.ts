import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { POSIX_PATHS } from '@shared/paths';
import { decodePng, encodePng } from '../lib/png';
import { prepareFolderPicture } from '../setup/picture';
import { issuePath, loadSetupFile, readLimited, type ReadLimited } from './setupFile';

const temp = mkdtempSync(path.join(os.tmpdir(), 'parallax-setup-file-'));
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

/** A fake file system (POSIX paths): content per absolute path; a missing one is ENOENT. */
function files(entries: Record<string, string | Buffer>): { read: ReadLimited; asked: string[] } {
  const asked: string[] = [];
  const read: ReadLimited = (file, maxBytes) => {
    asked.push(file);
    const content = entries[file];
    if (content === undefined) return Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' }));
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    return Promise.resolve(bytes.length > maxBytes ? 'too_big' : bytes);
  };
  return { read, asked };
}

/** A real PNG of `width` x `height` in one colour. */
function png(width: number, height: number): Buffer {
  const data = new Uint8Array(width * height * 4).fill(200);
  return encodePng({ width, height, data });
}

/** Just the header of a PNG of that size (the decoder stops before the pixels). */
function pngHeaderOnly(width: number, height: number): Buffer {
  const header = Buffer.from(png(1, 1).subarray(0, 33));
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  // A fresh CRC over "IHDR" and its 13 bytes.
  header.writeUInt32BE(zlib.crc32(header.subarray(16, 29), zlib.crc32(header.subarray(12, 16))), 29);
  return header;
}

const prepared = async (bytes: Buffer): Promise<string> => {
  const result = await prepareFolderPicture(bytes);
  return result.kind === 'ok' ? result.png.toString('base64') : result.kind;
};

const load = (file: string, fs: ReturnType<typeof files>) =>
  loadSetupFile(file, { cwd: '/home/u', read: fs.read, rules: POSIX_PATHS });

describe('loadSetupFile (WP-146)', () => {
  it('reads the file (relative to the working folder) and its pictures (relative to the file), each once', async () => {
    const doc = {
      schemaVersion: 1,
      favorites: [
        { path: '/srv/app', image: 'icons/app.png' },
        { path: '/srv/b', image: '/opt/shared/logo.png' },
      ],
      folderIcons: [{ path: '/srv/c', image: 'icons/app.png' }],
    };
    const app = png(1024, 512);
    const logo = png(16, 16);
    const fs = files({
      '/etc/parallax/setup.json': `\uFEFF${JSON.stringify(doc)}`,
      '/etc/parallax/icons/app.png': app,
      '/opt/shared/logo.png': logo,
    });
    const result = await loadSetupFile('../../etc/parallax/setup.json', {
      cwd: '/home/u',
      read: fs.read,
      rules: POSIX_PATHS,
    });
    expect(result).toEqual({
      kind: 'ok',
      file: '/etc/parallax/setup.json',
      body: {
        document: expect.objectContaining({ schemaVersion: 1 }) as unknown,
        images: {
          'icons/app.png': await prepared(app),
          '/opt/shared/logo.png': await prepared(logo),
        },
      },
    });
    expect(fs.asked).toEqual([
      '/etc/parallax/setup.json',
      '/etc/parallax/icons/app.png',
      '/opt/shared/logo.png',
    ]);
    // Brought to the stored size: shrunk, or enlarged by a whole factor.
    const sizes = Object.values(result.kind === 'ok' ? result.body.images : {}).map((image) => {
      const decoded = decodePng(Buffer.from(image, 'base64'), { maxEdge: 4096 });
      return decoded.kind === 'ok' ? [decoded.image.width, decoded.image.height] : decoded.kind;
    });
    expect(sizes).toEqual([
      [256, 128],
      [256, 256],
    ]);
  });

  it('a missing file, a too large one, no JSON: one line each', async () => {
    expect(await load('nothing.json', files({}))).toEqual({
      kind: 'error',
      lines: ['The setup file /home/u/nothing.json is not there.'],
    });
    const huge = files({ '/home/u/big.json': Buffer.alloc(4 * 1024 * 1024 + 1, 32) });
    expect(await load('big.json', huge)).toEqual({
      kind: 'error',
      lines: ['The setup file /home/u/big.json is larger than 4 MB.'],
    });
    const broken = await load('x.json', files({ '/home/u/x.json': '{ "schemaVersion": 1, }' }));
    expect(broken.kind === 'error' ? broken.lines[0] : '').toMatch(
      /^The setup file \/home\/u\/x.json is no valid JSON: /,
    );
  });

  it('every finding of the format with its place', async () => {
    const doc = {
      schemaVersion: 1,
      favourites: [],
      favorites: [{ path: '/srv/a', profile: 7 }],
      projects: { '/srv/a': { setUp: 'x' } },
    };
    const result = await load('s.json', files({ '/home/u/s.json': JSON.stringify(doc) }));
    expect(result.kind).toBe('error');
    const lines = result.kind === 'error' ? result.lines : [];
    expect(lines[0]).toBe(
      'The setup file /home/u/s.json does not fit the format (README "Einrichtung per Datei"):',
    );
    expect(lines.slice(1).join('\n')).toMatch(/^ {2}\(top level\): Unrecognized key: "favourites"$/m);
    expect(lines.slice(1).join('\n')).toMatch(/^ {2}favorites\[0\]\.profile: /m);
    expect(lines.slice(1).join('\n')).toMatch(/^ {2}projects\["\/srv\/a"\]: Unrecognized key: "setUp"$/m);
  });

  it('pictures that are missing, too large, in no known format or outside the path rules are named together', async () => {
    const doc = {
      schemaVersion: 1,
      favorites: [
        { path: '/srv/a', image: 'gone.png' },
        { path: '/srv/b', image: 'big.png' },
        { path: '/srv/c', image: '/proc/self/environ' },
      ],
      folderIcons: [
        { path: '/srv/d', image: 'notes.txt' },
        { path: '/srv/e', image: 'wide.png' },
        { path: '/srv/f', image: 'cut.png' },
        { path: '/srv/g', image: 'logo.jpg' },
      ],
    };
    const fs = files({
      '/home/u/s.json': JSON.stringify(doc),
      '/home/u/big.png': Buffer.alloc(25 * 1024 * 1024 + 1, 1),
      '/home/u/notes.txt': 'just text',
      '/home/u/wide.png': pngHeaderOnly(20_000, 10),
      '/home/u/cut.png': png(8, 8).subarray(0, 40),
      '/home/u/logo.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]),
    });
    expect(await load('s.json', fs)).toEqual({
      kind: 'error',
      lines: [
        'The pictures of /home/u/s.json cannot be read:',
        '  favorites[0].image: the picture /home/u/gone.png is not there.',
        '  favorites[1].image: the picture /home/u/big.png is larger than 25 MB.',
        '  favorites[2].image: the picture path /proc/self/environ is not allowed (pseudo_fs).',
        '  folderIcons[0].image: the picture /home/u/notes.txt is in no format Parallax reads (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG).',
        '  folderIcons[1].image: the picture /home/u/wide.png has 20000 x 10 px - at most 16384 px per edge and 50 megapixels.',
        '  folderIcons[2].image: the picture /home/u/cut.png is damaged (truncated).',
        '  folderIcons[3].image: the picture /home/u/logo.jpg is damaged (header).',
      ],
    });
    expect(fs.asked).not.toContain('/proc/self/environ');
  });

  it('a CMYK JPEG is named with what to do', async () => {
    const doc = { schemaVersion: 1, folderIcons: [{ path: '/srv/a', image: 'print.jpg' }] };
    const fs = files({ '/home/u/s.json': JSON.stringify(doc), '/home/u/print.jpg': png(2, 2) });
    const result = await loadSetupFile('s.json', {
      cwd: '/home/u',
      read: fs.read,
      rules: POSIX_PATHS,
      prepare: () => Promise.resolve({ kind: 'unsupported', reason: 'cmyk_jpeg' }),
    });
    expect(result).toEqual({
      kind: 'error',
      lines: [
        'The pictures of /home/u/s.json cannot be read:',
        '  folderIcons[0].image: the picture /home/u/print.jpg is a CMYK JPEG, which Parallax cannot convert - save it in RGB or as PNG.',
      ],
    });
  });

  it('a decoder that fails to load is named for the picture, not thrown', async () => {
    const doc = { schemaVersion: 1, folderIcons: [{ path: '/srv/a', image: 'a.jpg' }] };
    const fs = files({ '/home/u/s.json': JSON.stringify(doc), '/home/u/a.jpg': png(2, 2) });
    const result = await loadSetupFile('s.json', {
      cwd: '/home/u',
      read: fs.read,
      rules: POSIX_PATHS,
      prepare: () => Promise.reject(new Error('wasm missing')),
    });
    expect(result).toEqual({
      kind: 'error',
      lines: [
        'The pictures of /home/u/s.json cannot be read:',
        '  folderIcons[0].image: the picture /home/u/a.jpg cannot be decoded here (wasm missing).',
      ],
    });
  });

  it('issuePath: names, indexes and keys that are no names', () => {
    expect(issuePath([])).toBe('(top level)');
    expect(issuePath(['favorites', 2, 'profile'])).toBe('favorites[2].profile');
    expect(issuePath(['projects', '/srv/a', 'setup'])).toBe('projects["/srv/a"].setup');
    expect(issuePath(['profiles', 0, 'env', 'HTTP-PROXY'])).toBe('profiles[0].env["HTTP-PROXY"]');
  });

  it('readLimited: a real file up to the limit, too_big above it', async () => {
    const file = path.join(temp, 'limited.json');
    writeFileSync(file, '0123456789');
    expect((await readLimited(file, 10)) as Buffer).toEqual(Buffer.from('0123456789'));
    expect(await readLimited(file, 9)).toBe('too_big');
    await expect(readLimited(path.join(temp, 'none.json'), 10)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
