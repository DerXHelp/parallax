/**
 * The texts of the favorites (WP-119): the namespace `favorites` and the lazy one of the dialog. German
 * mirrors English, every key is used, no literal text in the accessibility attributes.
 */
import { describe, expect, it } from 'vitest';
import { PROFILE_COLORS } from '@shared/model';
import { EN_DICTIONARY } from '@web/i18n';
import { deDictionary } from '@web/i18n/dictionary.de';
import { FAVORITE_SYMBOL_SLUGS } from '../favorite-symbols';
import { de as lazyDe } from '../i18n-lazy/de';
import { en as lazyEn } from '../i18n-lazy/en';
import { de } from './de';
import { en } from './en';

/** Leaf paths with their text. */
function leaves(node: object, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, raw] of Object.entries(node)) {
    const value: unknown = raw;
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof value === 'string') result.set(path, value);
    else if (typeof value === 'object' && value !== null) {
      for (const [child, text] of leaves(value, path)) result.set(child, text);
    }
  }
  return result;
}

function placeholders(text: string | undefined): string[] {
  return [...(text ?? '').matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
}

/** The modules of the favorites and of the places that show them. */
const SOURCES = import.meta.glob<string>(
  [
    '../*.{ts,tsx}',
    '!../*.test.{ts,tsx}',
    '!../testing.tsx',
    '../../*.tsx',
    '!../../*.test.tsx',
    '../../navigation/*.{ts,tsx}',
    '!../../navigation/*.test.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
);
const ALL = Object.values(SOURCES).join('\n');

describe.each([
  ['favorites', en, de],
  ['favorites (dialog, lazy)', lazyEn, lazyDe],
])('i18n namespace %s (WP-119)', (_name, english, german) => {
  it('de has exactly the keys of en, no empty texts, the same placeholders', () => {
    const texts = leaves(english);
    const translated = leaves(german);
    expect([...translated.keys()].sort()).toEqual([...texts.keys()].sort());
    for (const [path, text] of texts) {
      expect(text.trim(), path).not.toBe('');
      expect((translated.get(path) ?? '').trim(), path).not.toBe('');
      expect(placeholders(translated.get(path)), path).toEqual(placeholders(text));
    }
  });
});

describe('favorites texts', () => {
  it('are registered in both languages; the ones of the dialog are not', () => {
    expect(EN_DICTIONARY.favorites).toBe(en);
    expect(deDictionary.favorites).toBe(de);
    expect(Object.values(EN_DICTIONARY)).not.toContain(lazyEn);
  });

  it('every key is used (no dead texts)', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
    const unused = [...leaves(en).keys()].filter((path) => !ALL.includes(`favorites.${path}`));
    expect(unused).toEqual([]);
    const dynamic = /^(symbols|colors)\./;
    const unusedLazy = [...leaves(lazyEn).keys()].filter(
      (path) => !dynamic.test(path) && !ALL.includes(`'${path}'`),
    );
    expect(unusedLazy).toEqual([]);
  });

  it('name every symbol and every color', () => {
    expect(Object.keys(lazyEn.symbols).sort()).toEqual([...FAVORITE_SYMBOL_SLUGS].sort());
    expect(Object.keys(lazyEn.colors).sort()).toEqual([...PROFILE_COLORS].sort());
    for (const names of [lazyEn.symbols, lazyDe.symbols, lazyEn.colors, lazyDe.colors]) {
      // Two with the same name could not be told apart by a screen reader.
      expect(new Set(Object.values(names)).size).toBe(Object.keys(names).length);
    }
  });

  it('has no literal text in accessibility attributes of its components', () => {
    const own = Object.entries(SOURCES).filter(([file]) => /^\.\.\/[^/]+\.tsx$/.test(file));
    expect(own.length).toBeGreaterThan(2);
    for (const [file, source] of own) {
      expect(source, file).not.toMatch(/\b(?:aria-label|title|placeholder|alt)="[^"]*[A-Za-z]/);
    }
  });
});
