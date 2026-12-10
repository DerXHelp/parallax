/**
 * Plain text from Markdown snippets (plan titles, summaries, WP-93 feedback names) – for showing a
 * name, never for rendering. Moved to `@shared/markdown` (WP-159: the server detects questions in
 * text with the same helpers); re-exported here so callers stay unchanged.
 */
export { clipText, plainInline } from '@shared/markdown';
