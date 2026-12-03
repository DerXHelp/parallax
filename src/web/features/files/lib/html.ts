/**
 * WP-129 (ADR-271): does an HTML page name resources on the internet? The viewer's page loads
 * nothing from the network (FILE_HTML_CSP), so such resources stay missing – the viewer says so.
 * A heuristic over the source: a tag attribute that loads something (`src`, `href` of a stylesheet,
 * icon or preload, `srcset`, `data`, `poster`) with an `http(s)://` or protocol-relative `//` URL, or a CSS
 * `@import`/`url()` with one. Plain links (`<a href="https://…">`) do not count: they load nothing.
 */

const LOADING_TAG =
  /<(?:script|img|iframe|frame|source|video|audio|track|embed|object|input)\b[^>]*?\s(?:src|srcset|data|poster)\s*=\s*["']?\s*(?:https?:)?\/\//i;

/** A `<link>` tag; it loads only with one of the `rel` values below (not `canonical`, `alternate` …). */
const LINK_TAG = /<link\b[^>]*>/gi;
const LOADING_REL = /\srel\s*=\s*["']?[^"'>]*\b(?:stylesheet|icon|preload|modulepreload)\b/i;
const EXTERNAL_HREF = /\shref\s*=\s*["']?\s*(?:https?:)?\/\//i;

function hasLoadingLink(html: string): boolean {
  for (const [tag] of html.matchAll(LINK_TAG)) {
    if (LOADING_REL.test(tag) && EXTERNAL_HREF.test(tag)) return true;
  }
  return false;
}

const CSS_URL = /(?:@import\s+(?:url\(\s*)?|url\(\s*)["']?\s*(?:https?:)?\/\//i;

export function namesExternalResources(html: string): boolean {
  return LOADING_TAG.test(html) || hasLoadingLink(html) || CSS_URL.test(html);
}
