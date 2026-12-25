/** Links Parallax opens (part of `@shared/model`; import from there). */
import { z } from 'zod';

/**
 * WP-65 (1.6b): an absolute `http:`/`https:` URL (with a host) – the only links Parallax opens in the
 * default browser (`link.open`). Checked again by the server before anything starts.
 */
export function isHttpUrl(value: string): boolean {
  return value.length <= HTTP_URL_CHARS && HTTP_URL.test(value);
}

const HTTP_URL_CHARS = 4000;
/** Scheme, a host (no user info, no backslash), then path/query/fragment – no whitespace anywhere. */
const HTTP_URL = /^https?:\/\/[^\s/\\?#@]+(?:[/?#]\S*)?$/i;

export const httpUrlSchema = z.string().refine(isHttpUrl, { error: 'not an http(s) link' });
