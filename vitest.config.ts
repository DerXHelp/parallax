import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';
import {
  TEST_MAX_WORKERS,
  lowerProcessPriority,
  repoAliases,
  watchIgnores,
  worktreeGlobs,
} from './repo.config.ts';

// ADR-154: a test run must never stall the desktop – below-normal priority for this process and
// every worker it starts (inherited on Windows), at most TEST_MAX_WORKERS workers.
lowerProcessPriority();

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
/** Root-relative globs (tinyglobby with cwd = root), so `.worktrees/**` never hides this checkout. */
const exclude = [...configDefaults.exclude, ...worktreeGlobs, 'dist/**', '.tsbuild/**', 'coverage/**'];

/**
 * Tests live next to the code as *.test.ts(x). Two projects:
 *  - node: src/server, src/shared, scripts, test, root configs (Node environment)
 *  - web:  src/web (happy-dom + React Testing Library)
 * Every run gets PARALLAX_HOME=<tmp> and PARALLAX_PORT=0 unless already set (test/setup).
 */
export default defineConfig({
  root: repoRoot,
  resolve: {
    alias: repoAliases(repoRoot),
  },
  server: {
    // `vitest --watch` (pnpm test:watch): anchored at this checkout, also inside .worktrees/<wp> (R1W-01).
    watch: { ignored: watchIgnores(repoRoot) },
  },
  test: {
    // Off: the persistent module cache keeps an unchanged test file's expanded `import.meta.glob`,
    // so new or removed source files go unseen (stale "every key is used" guards, Phase 3 WP-58).
    fsModuleCache: false,
    maxWorkers: TEST_MAX_WORKERS,
    globalSetup: ['test/setup/global.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'src/server/**/*.test.ts',
            'src/shared/**/*.test.ts',
            'scripts/**/*.test.ts',
            'test/**/*.test.ts',
            '*.config.test.ts',
          ],
          exclude,
          setupFiles: ['test/setup/env.ts'],
          // Real processes (spawn, taskkill, PowerShell), real servers/sockets, worker_threads and
          // fs: 5 s / 10 s were too tight when several `pnpm check` run at once (docs/wp/FLAKES.md).
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'web',
          environment: 'happy-dom',
          include: ['src/web/**/*.test.{ts,tsx}'],
          exclude,
          setupFiles: ['test/setup/env.ts', 'test/setup/web.ts'],
          // WP-152: whole-shell renders and lazy chunks took up to 14 s under load; the 5 s default
          // forced a limit per file (docs/wp/FLAKES.md). Slower files keep their own, larger limits.
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
