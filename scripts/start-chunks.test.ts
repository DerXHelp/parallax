import { describe, expect, it } from 'vitest';
import { lazySpecifiers, matchesPackage, packageOf } from './start-chunks';

describe('start-chunks (ADR-317)', () => {
  it('packageOf: the package of a module below node_modules, pnpm layout and scopes included', () => {
    expect(packageOf('node_modules/.pnpm/shiki@3.0.0/node_modules/shiki/dist/index.mjs')).toBe('shiki');
    expect(packageOf('node_modules/.pnpm/@shikijs+core@3.0.0/node_modules/@shikijs/core/dist/x.mjs')).toBe(
      '@shikijs/core',
    );
    expect(packageOf('node_modules/react/index.js')).toBe('react');
    expect(packageOf('src/web/App.tsx')).toBeNull();
  });

  it('matchesPackage: exact names, prefixes only for entries ending in "-" or "/"', () => {
    const list = ['diff', 'remark-', '@shikijs/'];
    expect(matchesPackage('diff', list)).toBe(true);
    expect(matchesPackage('diff-sequences', list)).toBe(false);
    expect(matchesPackage('remark-gfm', list)).toBe(true);
    expect(matchesPackage('@shikijs/core', list)).toBe(true);
    expect(matchesPackage('react', list)).toBe(false);
  });

  it('lazySpecifiers: import() with a string literal only', () => {
    const code = [
      "const Dialog = lazy(() => import('./SchedulesDialog'));",
      'const mod = await import("shiki");',
      'const dynamic = import(name);',
      "import { x } from './static';",
    ].join('\n');
    expect(lazySpecifiers(code)).toEqual(['./SchedulesDialog', 'shiki']);
  });
});
