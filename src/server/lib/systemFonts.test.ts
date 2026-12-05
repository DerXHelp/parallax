import { describe, expect, it } from 'vitest';
import { loadSvgFonts, svgFontCandidates } from './systemFonts';

describe('svgFontCandidates / loadSvgFonts (WP-146)', () => {
  it('Windows: the fonts folder of %SystemRoot%; Linux: the usual sans-serif fonts', () => {
    expect(svgFontCandidates({ SystemRoot: 'D:\\Win' }, 'win32')).toEqual([
      { file: 'D:\\Win\\Fonts\\segoeui.ttf', family: 'Segoe UI' },
      { file: 'D:\\Win\\Fonts\\arial.ttf', family: 'Arial' },
    ]);
    expect(svgFontCandidates({}, 'win32')[0]?.file).toBe('C:\\Windows\\Fonts\\segoeui.ttf');
    const linux = svgFontCandidates({}, 'linux');
    expect(linux.map((candidate) => candidate.family)).toEqual([
      'DejaVu Sans',
      'Liberation Sans',
      'Noto Sans',
      'Ubuntu',
    ]);
    expect(linux.every((candidate) => candidate.file.startsWith('/usr/share/fonts/'))).toBe(true);
  });

  it('takes the first font that can be read, skips empty and oversized files, null without any', async () => {
    const candidates = [
      { file: '/a.ttf', family: 'Gone' },
      { file: '/b.ttf', family: 'Empty' },
      { file: '/c.ttf', family: 'Huge' },
      { file: '/d.ttf', family: 'Good' },
      { file: '/e.ttf', family: 'Later' },
    ];
    const asked: string[] = [];
    const read = (file: string, maxBytes: number): Promise<Uint8Array> => {
      asked.push(file);
      if (file === '/a.ttf') return Promise.reject(new Error('ENOENT'));
      if (file === '/b.ttf') return Promise.resolve(new Uint8Array(0));
      if (file === '/c.ttf') return Promise.resolve(new Uint8Array(maxBytes));
      return Promise.resolve(Uint8Array.from([1, 2, 3]));
    };
    expect(await loadSvgFonts(candidates, read)).toEqual({
      buffers: [Uint8Array.from([1, 2, 3])],
      family: 'Good',
    });
    expect(asked).toEqual(['/a.ttf', '/b.ttf', '/c.ttf', '/d.ttf']);
    expect(await loadSvgFonts([{ file: '/a.ttf', family: 'Gone' }], read)).toBeNull();
  });
});
