/**
 * Markdown blocks for memoized rendering (`splitMarkdownBlocks`, stable while a text streams) and
 * code fences (`openingFence`/`closesFence`). Moved to `@shared/markdown` (WP-159: the detection
 * of questions in text sees the same blocks as the transcript); re-exported here so callers stay
 * unchanged.
 */
export {
  closesFence,
  openingFence,
  splitMarkdownBlocks,
  type Fence,
  type MarkdownBlock,
} from '@shared/markdown';
