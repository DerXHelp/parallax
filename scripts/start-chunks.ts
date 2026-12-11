/**
 * Start-chunk guard of the web build (ADR-317; replaces the growth budget of FIX-R5-F6, ADR-314). Reads
 * only `dist/web` and `src/web` – run `pnpm build` first; it never builds, writes or starts anything.
 *
 * Start chunks = the entry script plus every `<link rel="modulepreload">` of `dist/web/index.html`
 * (what the browser loads before the first render). Their modules come from the source maps.
 * Growth is shown, never limited – features may add to the start; accidents may not. Fails (exit
 * code 1) when a start chunk holds
 * - a module the web code loads lazily: every `import('…')` with a string literal in `src/web`
 *   (without tests and the playground), resolved to its file – a static import elsewhere silently
 *   pulls it into the start (Vite only warns);
 * - a package that belongs in lazy chunks (`HEAVY_PACKAGES`: Shiki, xterm, the Markdown stack, diff …)
 *   or one the web code imports lazily by name;
 * - a non-English dictionary: a `dictionary.*` chunk (ADR-153), `i18n/de.ts`, `errors.de.ts`,
 *   `dictionary.de.ts` or the lazy dialog texts (`i18n-lazy/**`).
 * Exit code 2: no build, an unreadable index.html, a start chunk without its source map, or an
 * `import('…')` that resolves to no file.
 *
 *   pnpm exec tsx --tsconfig tsconfig.tools.json scripts/start-chunks.ts           # table + checks
 *   pnpm exec tsx --tsconfig tsconfig.tools.json scripts/start-chunks.ts --lazy    # + largest lazy chunks
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = path.join(repoRoot, 'dist', 'web');
const webSource = path.join(repoRoot, 'src', 'web');

/**
 * Packages that never belong in the start: highlighting, terminal, Markdown rendering, diffs, image
 * decoders. An entry ending in `-` or `/` is a prefix (`remark-`, `@shikijs/`), else the exact name.
 */
const HEAVY_PACKAGES = [
  'shiki',
  '@shikijs/',
  'xterm',
  '@xterm/',
  'streamdown',
  'react-markdown',
  'remark-',
  'rehype-',
  'micromark',
  'micromark-',
  'mdast-util-',
  'hast-util-',
  'unified',
  'diff',
  'mermaid',
  'katex',
  '@jsquash/',
  '@resvg/',
] as const;

/** Non-English texts (repo-relative, `/`): loaded only for their language or with their dialog. */
const DICTIONARY_SOURCE =
  /^src\/web\/(?:.+\/)?(?:i18n\/(?:de|errors\.de)\.ts|dictionary\.de\.ts|i18n-lazy\/.+)$/;

/** Generated helpers without a source map of their own. */
const UNMAPPED_START = /^assets\/(?:rolldown-runtime|preload-helper)-[\w-]+\.js$/;

/** Lazy chunks listed with `--lazy`. */
const LAZY_LISTED = 20;

const sourceMapSchema = z.object({
  sources: z.array(z.string()),
  sourceRoot: z.string().optional(),
});

interface Chunk {
  file: string;
  raw: number;
  gzip: number;
}

const out = (line = ''): void => {
  process.stdout.write(`${line}\n`);
};

const bytes = (value: number): string => value.toLocaleString('en-US');

const toPosix = (value: string): string => value.split(path.sep).join('/');

async function measure(file: string): Promise<Chunk> {
  const content = await readFile(path.join(webRoot, file));
  return { file, raw: content.length, gzip: gzipSync(content, { level: 9 }).length };
}

/** Entry script and modulepreloads of index.html, as paths below dist/web (`assets/…`). */
function startFiles(html: string): string[] {
  const files: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/([^"]+\.js)"/g)) {
    if (match[1] !== undefined) files.push(match[1]);
  }
  for (const match of html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="\/([^"]+\.js)"/g)) {
    if (match[1] !== undefined && !files.includes(match[1])) files.push(match[1]);
  }
  return files;
}

function line(name: string, raw: string, gzip: string): string {
  return `${name.padEnd(36)} ${raw.padStart(10)} ${gzip.padStart(10)}`;
}

function row(name: string, raw: number, gzip: number): string {
  return line(name, bytes(raw), bytes(gzip));
}

/** The modules of a chunk (repo-relative paths with `/`), or null without a source map. */
async function chunkSources(file: string): Promise<string[] | null> {
  const mapFile = path.join(webRoot, `${file}.map`);
  let text: string;
  try {
    text = await readFile(mapFile, 'utf8');
  } catch {
    return null;
  }
  const map = sourceMapSchema.parse(JSON.parse(text));
  const base = path.resolve(path.dirname(mapFile), map.sourceRoot ?? '');
  return map.sources.map((source) => toPosix(path.relative(repoRoot, path.resolve(base, source))));
}

/** The package of a module below `node_modules` (pnpm layout included), else null. */
export function packageOf(source: string): string | null {
  const parts = source.split('/');
  const at = parts.lastIndexOf('node_modules');
  if (at < 0) return null;
  const first = parts[at + 1];
  if (first === undefined) return null;
  if (!first.startsWith('@')) return first;
  const second = parts[at + 2];
  return second === undefined ? first : `${first}/${second}`;
}

/** Is `name` one of the packages in `list` (exact, or by prefix for entries ending in `-`/`/`)? */
export function matchesPackage(name: string, list: readonly string[]): boolean {
  return list.some((entry) =>
    entry.endsWith('-') || entry.endsWith('/') ? name.startsWith(entry) : name === entry,
  );
}

/** `import('…')` specifiers with a string literal in `code`. */
export function lazySpecifiers(code: string): string[] {
  const found: string[] = [];
  for (const match of code.matchAll(/\bimport\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
    if (match[2] !== undefined) found.push(match[2]);
  }
  return found;
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** The file a local specifier names (`./x`, `@web/x`, `@shared/x`; extensions as Vite resolves them). */
async function resolveLocal(specifier: string, importer: string): Promise<string | null> {
  let base: string;
  if (specifier.startsWith('.')) base = path.resolve(path.dirname(importer), specifier);
  else if (specifier.startsWith('@web/')) base = path.join(webSource, specifier.slice('@web/'.length));
  else if (specifier.startsWith('@shared/'))
    base = path.join(repoRoot, 'src', 'shared', specifier.slice('@shared/'.length));
  else return null;
  const stem = base.replace(/\.js$/, '');
  for (const candidate of [
    base,
    `${stem}.ts`,
    `${stem}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

/** Source files of the web build: no tests, no playground (dev only). */
async function webFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'playground' || entry.name === 'node_modules') continue;
      files.push(...(await webFiles(full)));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

interface LazyTargets {
  /** Repo-relative module → the file that imports it lazily (for the message). */
  modules: Map<string, string>;
  packages: Set<string>;
  unresolved: string[];
}

async function lazyTargets(): Promise<LazyTargets> {
  const modules = new Map<string, string>();
  const packages = new Set<string>();
  const unresolved: string[] = [];
  for (const file of await webFiles(webSource)) {
    const importer = toPosix(path.relative(repoRoot, file));
    for (const specifier of lazySpecifiers(await readFile(file, 'utf8'))) {
      const local = await resolveLocal(specifier, file);
      if (local !== null) {
        modules.set(toPosix(path.relative(repoRoot, local)), importer);
      } else if (
        specifier.startsWith('.') ||
        specifier.startsWith('@web/') ||
        specifier.startsWith('@shared/')
      ) {
        unresolved.push(`${importer}: import('${specifier}')`);
      } else {
        const name = packageOf(`node_modules/${specifier}`);
        if (name !== null) packages.add(name);
      }
    }
  }
  return { modules, packages, unresolved };
}

async function main(): Promise<number> {
  let html: string;
  try {
    html = await readFile(path.join(webRoot, 'index.html'), 'utf8');
  } catch {
    process.stderr.write(`[start-chunks] no build in ${webRoot} - run pnpm build first\n`);
    return 2;
  }
  const files = startFiles(html);
  const entry = files[0];
  if (entry === undefined || !/(^|\/)index-[\w-]+\.js$/.test(entry)) {
    process.stderr.write('[start-chunks] index.html names no index-*.js entry script\n');
    return 2;
  }
  const chunks = await Promise.all(files.map(measure));
  const startRaw = chunks.reduce((sum, chunk) => sum + chunk.raw, 0);
  const startGzip = chunks.reduce((sum, chunk) => sum + chunk.gzip, 0);

  out('Start chunks of dist/web (entry + modulepreload), bytes – shown, not limited');
  out(line('file', 'raw', 'gzip -9'));
  for (const chunk of chunks) out(row(chunk.file, chunk.raw, chunk.gzip));
  out(row(`sum (${String(chunks.length)} files)`, startRaw, startGzip));

  if (process.argv.includes('--lazy')) {
    const all = (await readdir(path.join(webRoot, 'assets'))).filter((file) => file.endsWith('.js'));
    const lazy = all.map((file) => `assets/${file}`).filter((file) => !files.includes(file));
    const measured = (await Promise.all(lazy.map(measure))).sort((a, b) => b.raw - a.raw);
    out();
    out(
      `Largest lazy chunks (${String(Math.min(LAZY_LISTED, measured.length))} of ${String(measured.length)})`,
    );
    for (const chunk of measured.slice(0, LAZY_LISTED)) out(row(chunk.file, chunk.raw, chunk.gzip));
  }

  const targets = await lazyTargets();
  if (targets.unresolved.length > 0) {
    for (const item of targets.unresolved)
      process.stderr.write(`[start-chunks] unresolved lazy import: ${item}\n`);
    return 2;
  }
  const failures: string[] = [];
  for (const file of files) {
    if (/(^|\/)dictionary\.[\w.-]+\.js$/.test(file)) failures.push(`${file}: a dictionary chunk (ADR-153)`);
    const sources = await chunkSources(file);
    if (sources === null) {
      if (UNMAPPED_START.test(file)) continue;
      process.stderr.write(`[start-chunks] ${file} has no source map (build.sourcemap)\n`);
      return 2;
    }
    for (const source of sources) {
      const lazyFrom = targets.modules.get(source);
      if (lazyFrom !== undefined) failures.push(`${file}: ${source} (loaded lazily by ${lazyFrom})`);
      if (DICTIONARY_SOURCE.test(source)) failures.push(`${file}: ${source} (non-English texts)`);
      const name = packageOf(source);
      if (name !== null && (matchesPackage(name, HEAVY_PACKAGES) || targets.packages.has(name))) {
        failures.push(`${file}: package ${name} (${source})`);
      }
    }
  }
  out();
  out(
    `checked: ${String(targets.modules.size)} lazily imported modules, ${String(HEAVY_PACKAGES.length + targets.packages.size)} lazy packages, the dictionaries`,
  );
  if (failures.length === 0) {
    out('[start-chunks] OK - nothing lazy in the start chunks');
    return 0;
  }
  for (const failure of [...new Set(failures)]) out(`[start-chunks] IN THE START: ${failure}`);
  return 1;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
