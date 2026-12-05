/**
 * WP-146 (ADR-300): a sans-serif system font for the text of an SVG picture (`lib/imageDecode.ts`) – the
 * WebAssembly build of resvg loads no fonts by itself. The first of a few common fonts that exists:
 * Windows Segoe UI or Arial (`%SystemRoot%\Fonts`), Linux DejaVu Sans, Liberation Sans, Noto Sans or
 * Ubuntu. None at all: the text stays out, the rest of the picture is drawn.
 */
import path from 'node:path';
import { readFileHead } from './fileRead';
import type { SvgFonts } from './imageDecode';

export interface FontCandidate {
  file: string;
  family: string;
}

/** A font file larger than this is no regular sans-serif font. */
const FONT_MAX_BYTES = 32 * 1024 * 1024;

export function svgFontCandidates(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): FontCandidate[] {
  if (platform === 'win32') {
    const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? 'C:\\Windows';
    return [
      { file: path.win32.join(root, 'Fonts', 'segoeui.ttf'), family: 'Segoe UI' },
      { file: path.win32.join(root, 'Fonts', 'arial.ttf'), family: 'Arial' },
    ];
  }
  return [
    { file: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', family: 'DejaVu Sans' },
    { file: '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', family: 'Liberation Sans' },
    { file: '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf', family: 'Noto Sans' },
    { file: '/usr/share/fonts/truetype/ubuntu/Ubuntu-R.ttf', family: 'Ubuntu' },
  ];
}

/** The first candidate that can be read; null when none can. */
export async function loadSvgFonts(
  candidates: readonly FontCandidate[] = svgFontCandidates(),
  read: (file: string, maxBytes: number) => Promise<Uint8Array> = readFileHead,
): Promise<SvgFonts | null> {
  for (const candidate of candidates) {
    try {
      const bytes = await read(candidate.file, FONT_MAX_BYTES + 1);
      if (bytes.length > 0 && bytes.length <= FONT_MAX_BYTES)
        return { buffers: [bytes], family: candidate.family };
    } catch {
      // Not there: the next one.
    }
  }
  return null;
}
