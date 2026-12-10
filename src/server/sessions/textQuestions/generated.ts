import type { UserMessageItem } from '@shared/model';
import { FRESH_CONTEXT_PROMPT_HEADER } from '../summary';

/**
 * The text of Parallax' "continue" prompt (`CONTINUE_PROMPT` in `continuePlan.ts`; not imported –
 * continuePlan → runtime → entryState would close an import cycle; `generated.test.ts` keeps both equal).
 */
export const GENERATED_CONTINUE_TEXT = 'continue';

const IMPLEMENT_THIS_PLAN = 'Implement this plan:\n\n';
const IMPLEMENT_PLAN_IN = /^Implement the plan in \S[^\n]*$/u;

/**
 * Does a `user_message` look like one of Parallax' own prompts (WP-159 §4.1: continue, implement after
 * a restart, fresh context, `/rename`)? Only for items whose uuid the engine does not know any more –
 * the window scan of the log after a restart; live, `deliverPrompt` marks them by their uuid. A prompt
 * the user typed with exactly such a text counts as Parallax' own here (rare, and only for the scan).
 */
export function looksGeneratedPrompt(item: Pick<UserMessageItem, 'text' | 'slashCommand'>): boolean {
  const text = item.text.text;
  return (
    item.slashCommand === '/rename' ||
    text === GENERATED_CONTINUE_TEXT ||
    text === FRESH_CONTEXT_PROMPT_HEADER ||
    text.startsWith(`${FRESH_CONTEXT_PROMPT_HEADER}\n`) ||
    text.startsWith(IMPLEMENT_THIS_PLAN) ||
    IMPLEMENT_PLAN_IN.test(text)
  );
}
