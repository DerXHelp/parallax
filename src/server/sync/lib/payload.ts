/**
 * Sizes of what goes over the WebSocket (WP-167). Its limit (`LIMITS.wsMaxPayloadBytes`, enforced by a
 * controlling computer) counts UTF-8 bytes, a JS string counts UTF-16 units – up to three bytes each.
 */
const bytesCache = new WeakMap<object, number>();

/** UTF-8 bytes of the JSON of `value`; cached per object (items are never changed in place). */
export function jsonBytes(value: object): number {
  let bytes = bytesCache.get(value);
  if (bytes === undefined) {
    bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    bytesCache.set(value, bytes);
  }
  return bytes;
}

/** True when `text` is longer than `maxBytes` in UTF-8 (counts only when it could be). */
export function exceedsBytes(text: string, maxBytes: number): boolean {
  return text.length * 3 > maxBytes && Buffer.byteLength(text, 'utf8') > maxBytes;
}

/** The last items whose JSON stays within `maxBytes` together – the last one always. */
export function newestWithin<T extends object>(items: readonly T[], maxBytes: number): T[] {
  let start = items.length;
  let total = 0;
  while (start > 0) {
    const item = items[start - 1];
    if (item === undefined) break;
    total += jsonBytes(item);
    if (total > maxBytes && start < items.length) break;
    start -= 1;
  }
  return items.slice(start);
}

/**
 * The items around `index` whose JSON stays within `maxBytes` together – the one at `index` always, then
 * by turns the next earlier and the next later one; `start`/`end` as for `slice`.
 */
export function rangeWithin(
  items: readonly object[],
  index: number,
  maxBytes: number,
): { start: number; end: number } {
  let start = index;
  let end = Math.min(items.length, index + 1);
  const center = items[index];
  let total = center === undefined ? 0 : jsonBytes(center);
  const take = (item: object | undefined): boolean => {
    if (item === undefined || total + jsonBytes(item) > maxBytes) return false;
    total += jsonBytes(item);
    return true;
  };
  let earlier = true;
  let later = true;
  while (earlier || later) {
    if (earlier) {
      earlier = take(items[start - 1]);
      if (earlier) start -= 1;
    }
    if (later) {
      later = take(items[end]);
      if (later) end += 1;
    }
  }
  return { start, end };
}
