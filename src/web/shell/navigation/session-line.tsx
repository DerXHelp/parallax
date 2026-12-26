import { HandIcon, TextSearchIcon } from 'lucide-react';
import { useI18n, useT } from '@web/i18n';
import { parseMcpName, type SessionLine } from '@web/lib/activity';
import { cn } from '@web/lib/cn';

/**
 * WP-65 §1.1: the words of a session's second line (`@web/lib/activity` decides which line):
 * CLI texts as sent (English), Parallax's live line through `navigation.activity.*`.
 */
export function useSessionLineText(line: SessionLine | null): string | null {
  const { t, tError } = useI18n();
  if (line === null) return null;
  switch (line.kind) {
    case 'claude':
    case 'summary':
      return line.text;
    case 'error':
      return tError(line.error);
    case 'decision':
      return line.target === null
        ? t(`navigation.activity.decisionOnly.${line.what}`)
        : t(`navigation.activity.decision.${line.what}`, { target: line.target });
    case 'thinking':
      return t('navigation.activity.thinking');
    case 'text-questions':
      return line.preview === null
        ? t('navigation.activity.textQuestionsOnly', { count: line.count })
        : t('navigation.activity.textQuestions', { count: line.count, question: line.preview });
    case 'tool': {
      const mcp = parseMcpName(line.tool);
      // The transcript's wording of an MCP tool ("search · github").
      const tool =
        mcp === null ? line.tool : t('transcript.tool.mcp', { tool: mcp.tool, server: mcp.server });
      if (line.target === null) return t('navigation.activity.toolOnly', { tool });
      return line.verb === 'tool'
        ? t('navigation.activity.tool', { tool, target: line.target })
        : t(`navigation.activity.${line.verb}`, { target: line.target });
    }
  }
}

/**
 * The line itself: quiet (muted) while working or done; "needs you" (open decision, error, the
 * CLI's `needs_action`) in the waiting color with a hand symbol and a screen-reader prefix – never
 * color alone. WP-159 (ADR-312): "questions in text" in their own calm tone with the status's text
 * search symbol, never the waiting color of Claude's own questions.
 */
export function SessionLineText({ line, className }: { line: SessionLine; className?: string }) {
  const t = useT();
  const text = useSessionLineText(line);
  const textQuestions = line.kind === 'text-questions';
  const Icon = textQuestions ? TextSearchIcon : HandIcon;
  let tone = 'text-muted-foreground';
  if (textQuestions) tone = 'text-status-text-questions';
  else if (line.attention) tone = 'text-status-waiting';
  return (
    <span
      data-slot="session-line"
      data-line={line.kind}
      data-attention={line.attention ? 'true' : undefined}
      className={cn('min-w-0 truncate', tone, className)}
    >
      {line.attention ? (
        <>
          <Icon aria-hidden className="mr-1 inline size-3 align-[-2px]" />
          <span className="sr-only">{t('navigation.row.needsYou')}</span>
        </>
      ) : null}
      {text}
    </span>
  );
}
