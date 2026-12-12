import type { LazyTranscriptKey } from '../i18n-lazy';

/**
 * fix/ablehnung-im-agenten: title of a tool call the CLI denied without asking, by who decided
 * (`decision_reason_type` as sent; `subcommandResults` = the rules of a compound command). Any other or no
 * reason type gets the plain "Blocked".
 */
const TITLE_KEYS: Readonly<Record<string, LazyTranscriptKey>> = {
  classifier: 'system.denied.classifier',
  rule: 'system.denied.rule',
  subcommandResults: 'system.denied.rule',
  mode: 'system.denied.mode',
  asyncAgent: 'system.denied.asyncAgent',
  hook: 'system.denied.hook',
  safetyCheck: 'system.denied.safetyCheck',
  workingDir: 'system.denied.workingDir',
};

export function deniedTitleKey(reasonType: string | null): LazyTranscriptKey {
  if (reasonType === null || !Object.hasOwn(TITLE_KEYS, reasonType)) return 'system.denied.unknown';
  return TITLE_KEYS[reasonType] ?? 'system.denied.unknown';
}
