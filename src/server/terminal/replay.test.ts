import { describe, expect, it } from 'vitest';
import { replayOf } from './replay';

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));
const text = (data: Uint8Array) => Buffer.from(data).toString('utf8');

describe('replayOf (WP-167)', () => {
  it('drops the queries a terminal answers', () => {
    for (const query of [
      '\x1b[c',
      '\x1b[0c',
      '\x1b[>c',
      '\x1b[=c',
      '\x1bZ',
      '\x1b[5n',
      '\x1b[6n',
      '\x1b[?6n',
      '\x1b[?996n',
      '\x1b[?2026$p',
      '\x1b[4$p',
      '\x1b[>0q',
      '\x1b[?u',
      '\x1b[18t',
      '\x1b]11;?\x07',
      '\x1b]10;?\x1b\\',
      '\x1b]4;1;?\x07',
      '\x1bP$qm\x1b\\',
      '\x1bP+q544e\x1b\\',
    ]) {
      expect(text(replayOf(bytes(`a${query}b`), 0)), JSON.stringify(query)).toBe('ab');
    }
  });

  it('keeps everything that draws or sets something, also UTF-8 text', () => {
    const output =
      'grün ✓ \x1b[31mrot\x1b[0m\x1b[2J\x1b[1;1H\x1b[?25l\x1b[?1004h\x1b[2 q\x1b[>1u\x1b[22;0t\x1b]0;Titel\x07\x1b]11;#000000\x07\r\n';
    const data = bytes(output);
    expect(replayOf(data, 0)).toBe(data);
  });

  it('keeps the queries no window has seen yet', () => {
    const seen = 'x\x1b[6n';
    const unseen = 'y\x1b[c';
    expect(text(replayOf(bytes(seen + unseen), unseen.length))).toBe(`x${unseen}`);
    expect(text(replayOf(bytes(unseen), 10_000))).toBe(unseen);
  });
});
