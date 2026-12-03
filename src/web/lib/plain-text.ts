/**
 * Plain text from Markdown snippets (plan titles, summaries, WP-93 feedback names) – for showing a
 * name, never for rendering. Emphasis only counts as emphasis where Markdown would read it so: an
 * underscore inside a word (`config_file`) or a lone `*` stays.
 */

/** Inline Markdown reduced to its text: links and images to their text, code ticks, emphasis. */
export function plainInline(text: string): string {
  // Code spans keep their text verbatim (`__file__` stays `__file__`): masked while emphasis is
  // removed, restored afterwards (WP-140 live check).
  const codes: string[] = [];
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(`+)([^`]+?)\1/g, (_match, _ticks: string, code: string) => {
      codes.push(code);
      return `\uE000${String(codes.length - 1)}\uE001`;
    })
    .replace(/(?<![\w*])(\*\*|\*)(?=\S)(.+?)(?<=\S)\1(?![\w*])/g, '$2')
    .replace(/(?<!\w)(__|_)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1')
    .replace(/\uE000(\d+)\uE001/g, (_match, index: string) => codes[Number(index)] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `text` cut to `max` characters, ending in "…" when cut. */
export function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
