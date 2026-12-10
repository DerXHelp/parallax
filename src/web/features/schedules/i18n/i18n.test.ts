import { describe, expect, it } from 'vitest';
import { de as lazyDe } from '../i18n-lazy/de';
import { en as lazyEn } from '../i18n-lazy/en';
import { de } from './de';
import { en } from './en';

/**
 * Namespace `schedules` (start chunk, title only) and the lazy texts of the dialog (WP-160b): German
 * mirrors English (keys, plural forms, placeholders), no empty texts, and the components of the
 * feature have no literal text in accessibility attributes (CLAUDE.md "Kein UI-String ohne t()" –
 * react/jsx-no-literals does not check these).
 */

/** Leaf paths with their kind; plural forms (`{ one, other }`) count as one leaf. */
function leaves(node: unknown, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  if (typeof node !== 'object' || node === null) return result;
  for (const [key, raw] of Object.entries(node)) {
    const value: unknown = raw;
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof value === 'string') result.set(path, 'string');
    else if (typeof value === 'object' && value !== null && typeof Reflect.get(value, 'other') === 'string') {
      result.set(path, `plural:${Object.keys(value).sort().join(',')}`);
    } else {
      for (const [child, kind] of leaves(value, path)) result.set(child, kind);
    }
  }
  return result;
}

function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (typeof node !== 'object' || node === null) return [];
  return Object.values(node).flatMap(texts);
}

function at(dictionary: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (node, part) => (typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined),
      dictionary,
    );
}

function placeholders(value: unknown): string[] {
  return [
    ...texts(value)
      .join(' ')
      .matchAll(/\{(\w+)\}/g),
  ]
    .map((match) => match[1] ?? '')
    .sort();
}

function expectMirror(english: unknown, german: unknown): void {
  expect([...leaves(german)].sort()).toEqual([...leaves(english)].sort());
  for (const text of [...texts(english), ...texts(german)]) expect(text.trim()).not.toBe('');
  for (const path of leaves(english).keys()) {
    expect(placeholders(at(german, path)), path).toEqual(placeholders(at(english, path)));
  }
}

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('i18n of features/schedules (WP-160b)', () => {
  it('the registered namespace: de mirrors en, only the title (start chunk)', () => {
    expectMirror(en, de);
    expect(Object.keys(en)).toEqual(['title']);
  });

  it('the lazy texts: de has exactly the keys, plural forms and placeholders of en, no empty texts', () => {
    expectMirror(lazyEn, lazyDe);
  });

  it('has no literal text in accessibility attributes of its components', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(8);
    for (const [file, source] of Object.entries(SOURCES)) {
      expect(source, file).not.toMatch(/\b(?:aria-label|title|placeholder|alt)="[^"]*[A-Za-z]/);
    }
  });
});
