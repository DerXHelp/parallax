/**
 * WP-146 (ADR-300): the WebAssembly codecs of `lib/imageDecode.ts`. JPEG, WebP and AVIF: the decoders of
 * `@jsquash/{jpeg,webp,avif}` (mozjpeg, libwebp, libavif with libaom), called through their Emscripten
 * factories; SVG: `@resvg/resvg-wasm`.
 *
 * A module is compiled once, on its first picture, from the file of its package – nothing loads when the
 * launcher starts. Every JPEG, WebP or AVIF gets a fresh instance: the C libraries end a damaged file with
 * `exit()`, which leaves an instance with a broken stack and heap behind (reused, it fails valid files and
 * finally hangs). A codec that does not start rejects with its error; a picture it cannot read with
 * `CodecDecodeError`.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type * as resvgWasm from '@resvg/resvg-wasm';
import { z } from 'zod';
import type { RgbaImage } from './png';

const requireFromHere = createRequire(import.meta.url);
const isFunction = (value: unknown): boolean => typeof value === 'function';

/** Node's `WebAssembly` global (the server's type libraries describe no value for it). */
const wasmGlobalSchema = z.object({
  compile: z.custom<(bytes: Uint8Array) => Promise<WebAssembly.Module>>(isFunction),
  Instance: z.custom<new (module: WebAssembly.Module, imports: object) => object>(isFunction),
});
const wasmGlobal = () => wasmGlobalSchema.parse(Reflect.get(globalThis, 'WebAssembly'));

/** Compiles the `.wasm` file `specifier` resolves to (a package path). */
export async function compileWasm(specifier: string): Promise<WebAssembly.Module> {
  return wasmGlobal().compile(await readFile(requireFromHere.resolve(specifier)));
}

export type WasmFormat = 'jpeg' | 'webp' | 'avif';

const CODECS = {
  // `decode(buffer, preserveOrientation)`: false – lib/imageDecode.ts turns by EXIF itself.
  jpeg: { wasm: '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm', args: [false] },
  webp: { wasm: '@jsquash/webp/codec/dec/webp_dec.wasm', args: [] },
  // `decode(buffer, bitDepth)`: 8 bits per channel.
  avif: { wasm: '@jsquash/avif/codec/dec/avif_dec.wasm', args: [8] },
} as const satisfies Record<WasmFormat, { wasm: string; args: readonly unknown[] }>;

// Fixed specifiers, so the release check sees the packages (scripts/release/imports.ts).
const FACTORIES: Record<WasmFormat, () => Promise<unknown>> = {
  jpeg: () => import('@jsquash/jpeg/codec/dec/mozjpeg_dec.js'),
  webp: () => import('@jsquash/webp/codec/dec/webp_dec.js'),
  avif: () => import('@jsquash/avif/codec/dec/avif_dec.js'),
};

const RESVG_WASM = '@resvg/resvg-wasm/index_bg.wasm';

/** The WebAssembly files read at runtime – the release checks they are in the package. */
export const WASM_RUNTIME_FILES: readonly string[] = [
  ...Object.values(CODECS).map((codec) => codec.wasm),
  RESVG_WASM,
];

type Factory = (options: Record<string, unknown>) => Promise<unknown>;
const factoryModuleSchema = z.object({ default: z.custom<Factory>(isFunction) });
const instanceSchema = z.looseObject({ decode: z.custom<(...args: unknown[]) => unknown>(isFunction) });
const decodedSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  data: z.instanceof(Uint8ClampedArray),
});

/** A picture the codec cannot read (not a codec that does not start). */
export class CodecDecodeError extends Error {}

interface Prepared {
  factory: Factory;
  module: WebAssembly.Module;
}

const prepared = new Map<WasmFormat, Promise<Prepared>>();

function prepare(format: WasmFormat): Promise<Prepared> {
  let ready = prepared.get(format);
  if (ready === undefined) {
    ready = (async () => {
      const { default: factory } = factoryModuleSchema.parse(await FACTORIES[format]());
      return { factory, module: await compileWasm(CODECS[format].wasm) };
    })();
    // A failed start may be tried again.
    ready.catch(() => prepared.delete(format));
    prepared.set(format, ready);
  }
  return ready;
}

const quiet = (): undefined => undefined;

/** Decodes one picture in a fresh instance of its codec. */
export async function decodeWithCodec(format: WasmFormat, bytes: Uint8Array): Promise<RgbaImage> {
  const { factory, module } = await prepare(format);
  const { Instance } = wasmGlobal();
  const instance = await factory({
    noInitialRun: true,
    instantiateWasm: (imports: object, done: (instance: object) => void) => {
      const created = new Instance(module, imports);
      done(created);
      const exports: unknown = Reflect.get(created, 'exports');
      return exports;
    },
    // The C libraries print warnings of damaged files; the result already says it.
    print: quiet,
    printErr: quiet,
  });
  const codec = instanceSchema.parse(instance);
  let result: unknown;
  try {
    result = Reflect.apply(codec.decode, instance, [new Uint8Array(bytes).buffer, ...CODECS[format].args]);
  } catch (error) {
    throw new CodecDecodeError(error instanceof Error ? error.message : String(error));
  }
  const decoded = decodedSchema.safeParse(result);
  if (!decoded.success || decoded.data.data.length !== decoded.data.width * decoded.data.height * 4)
    throw new CodecDecodeError('no picture');
  const { width, height, data } = decoded.data;
  return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
}

export type ResvgModule = typeof resvgWasm;
let resvgReady: Promise<ResvgModule> | null = null;

/** resvg, started once (its `initWasm` works only once per process). */
export function loadResvg(): Promise<ResvgModule> {
  if (resvgReady === null) {
    const ready = (async () => {
      const module = await import('@resvg/resvg-wasm');
      await module.initWasm(await compileWasm(RESVG_WASM));
      return module;
    })();
    // A failed start may be tried again.
    ready.catch(() => {
      resvgReady = null;
    });
    resvgReady = ready;
  }
  return resvgReady;
}
