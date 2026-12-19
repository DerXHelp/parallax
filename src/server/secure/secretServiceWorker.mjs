/**
 * The Secret Service worker of secretServiceKeyStore.ts (WP-107, docs/wp/WP-76.md §B.14): libsecret
 * through `node:ffi`, in its own thread so a keyring that waits for its password cannot block the
 * server. Plain JavaScript module, started as a file – `new Worker(new URL(...))` – never from a
 * string (ADR-326); scripts/build-server.ts copies it next to the bundle (dist/), so the same relative
 * URL works for src/ under tsx and for dist/server.js.
 *
 * Messages `{id, op, purpose, secret?}`; answers `{id, ok, value?, reason?}`. Libraries:
 * libsecret-1.so.0 (≥ 0.19 for the search), libglib-2.0.so.0 and libgobject-2.0.so.0 (`ffi.toString`
 * reads the returned C string). `exists` searches without SECRET_SEARCH_UNLOCK (flags 0: locked items
 * are listed, not unlocked) and answers `'1'`/`null`; the list is freed with
 * `g_list_free_full(list, g_object_unref)`. Layout of `SecretSchema` on x86_64: name @0, flags @8,
 * attributes[32] from @16 (16 bytes each: name pointer, type int), 592 bytes.
 */
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { parentPort, workerData } from 'node:worker_threads';

const original = process.emitWarning;
process.emitWarning = (warning, ...rest) => {
  const text = typeof warning === 'string' ? warning : String(warning && warning.message);
  if (/\bFFI\b/.test(text)) return;
  return Reflect.apply(original, process, [warning, ...rest]);
};
let ffi = null;
try { ffi = process.getBuiltinModule('node:ffi'); } catch { ffi = null; }
process.emitWarning = original;
// C strings handed to libsecret must stay alive until the call returned: one list per call.
let scratch = [];
const cstr = (text) => { const b = Buffer.from(text + '\0', 'utf8'); scratch.push(b); return b; };
function open(paths, defs) {
  for (const file of paths) {
    try { return ffi.dlopen(file, defs); } catch { /* next */ }
  }
  return null;
}
let api = null;
function load() {
  if (api !== null) return api;
  if (ffi === null || process.platform !== 'linux' || process.arch !== 'x64') throw new Error('unavailable');
  const glib = open(['libglib-2.0.so.0'], {
    g_hash_table_new: { return: 'pointer', arguments: ['pointer', 'pointer'] },
    g_hash_table_insert: { return: 'int32', arguments: ['pointer', 'buffer', 'buffer'] },
    g_hash_table_unref: { return: 'void', arguments: ['pointer'] },
    g_error_free: { return: 'void', arguments: ['pointer'] },
    g_list_free_full: { return: 'void', arguments: ['pointer', 'pointer'] },
  });
  const gobject = open(['libgobject-2.0.so.0'], {
    g_object_unref: { return: 'void', arguments: ['pointer'] },
  });
  const secret = open(['libsecret-1.so.0'], {
    secret_password_storev_sync: {
      return: 'int32',
      arguments: ['buffer', 'pointer', 'buffer', 'buffer', 'buffer', 'pointer', 'buffer'],
    },
    secret_password_lookupv_sync: { return: 'pointer', arguments: ['buffer', 'pointer', 'pointer', 'buffer'] },
    secret_password_searchv_sync: {
      return: 'pointer',
      arguments: ['buffer', 'pointer', 'int32', 'pointer', 'buffer'],
    },
    secret_password_free: { return: 'void', arguments: ['pointer'] },
  });
  if (glib === null || gobject === null || secret === null) throw new Error('unavailable');
  const strHash = ffi.dlsym(glib.lib, 'g_str_hash');
  const strEqual = ffi.dlsym(glib.lib, 'g_str_equal');
  const objectUnref = ffi.dlsym(gobject.lib, 'g_object_unref');
  if (!strHash || !strEqual || !objectUnref) throw new Error('unavailable');
  const schema = Buffer.alloc(592);
  const schemaName = Buffer.from(workerData.schemaName + '\0', 'utf8');
  const attributeName = Buffer.from('purpose\0', 'utf8');
  schema.writeBigUInt64LE(ffi.getRawPointer(schemaName), 0);
  schema.writeInt32LE(0, 8);
  schema.writeBigUInt64LE(ffi.getRawPointer(attributeName), 16);
  schema.writeInt32LE(0, 24);
  // Kept for the life of the worker (the schema points into them).
  api = {
    glib: glib.functions, secret: secret.functions, strHash, strEqual, objectUnref, schema,
    names: [schemaName, attributeName],
  };
  return api;
}
function attributes(a, purpose) {
  const table = a.glib.g_hash_table_new(a.strHash, a.strEqual);
  if (!table) throw new Error('failed');
  a.glib.g_hash_table_insert(table, cstr('purpose'), cstr(purpose));
  return table;
}
function takeError(a, slot) {
  const pointer = slot.readBigUInt64LE(0);
  if (pointer === 0n) return false;
  a.glib.g_error_free(pointer);
  return true;
}
function handle(message) {
  const a = load();
  scratch = [];
  const slot = Buffer.alloc(8);
  const purpose = message.op === 'probe' ? 'identity' : message.purpose;
  const table = attributes(a, purpose);
  try {
    if (message.op === 'store') {
      const value = Buffer.from(message.secret + '\0', 'utf8');
      try {
        const ok = a.secret.secret_password_storev_sync(
          a.schema, table, Buffer.from('default\0'), cstr('Parallax key (' + purpose + ')'), value, 0n, slot,
        );
        if (takeError(a, slot) || !ok) throw new Error('failed');
        return null;
      } finally {
        value.fill(0);
      }
    }
    if (message.op === 'exists') {
      const list = a.secret.secret_password_searchv_sync(a.schema, table, 0, 0n, slot);
      if (takeError(a, slot)) throw new Error('unavailable');
      if (!list) return null;
      a.glib.g_list_free_full(list, a.objectUnref);
      return '1';
    }
    const pointer = a.secret.secret_password_lookupv_sync(a.schema, table, 0n, slot);
    if (takeError(a, slot)) throw new Error('unavailable');
    if (!pointer) return null;
    try {
      return message.op === 'probe' ? null : ffi.toString(pointer);
    } finally {
      a.secret.secret_password_free(pointer);
    }
  } finally {
    a.glib.g_hash_table_unref(table);
    scratch = [];
  }
}
parentPort.on('message', (message) => {
  try {
    const value = handle(message);
    parentPort.postMessage({ id: message.id, ok: true, value });
  } catch (error) {
    const reason = error && error.message === 'failed' ? 'failed' : 'unavailable';
    parentPort.postMessage({ id: message.id, ok: false, reason });
  }
});
