import { lazy } from 'react';

/*
 * R5W-01 (start-chunk budget): the @ list and the paste chips are chunks of their own; the composer
 * keeps the keys, the filtering and the paste handling, so nothing waits for them. The first focus
 * of a composer field preloads both, so the first `@` or paste finds them loaded. Each renders in
 * its own `SlotBoundary` + `Suspense`: a chunk that cannot be loaded shows the small error card
 * there instead of taking the composer (an eager slot without a boundary) down.
 */
const loadMentionMenu = () => import('../FileMentionMenu');
const loadPasteChips = () => import('../PasteChips');
export const FileMentionMenu = lazy(() =>
  loadMentionMenu().then((module) => ({ default: module.FileMentionMenu })),
);
export const PasteChips = lazy(() => loadPasteChips().then((module) => ({ default: module.PasteChips })));
/*
 * WP-65 (start-chunk budget): "Move all to background" (only while a Bash call or subagent runs;
 * preloaded with the parts above) and the `/help` dialog (opened by the user; mounted from its first
 * opening on so it closes with its animation and gives the focus back) are chunks of their own.
 */
const loadBackgroundAll = () => import('../BackgroundAll');
export const BackgroundAll = lazy(() =>
  loadBackgroundAll().then((module) => ({ default: module.BackgroundAll })),
);
export const HelpDialog = lazy(() =>
  import('../HelpDialog').then((module) => ({ default: module.HelpDialog })),
);
/*
 * WP-66 (start-chunk budget, makes room for side questions): the attachment chips (only with
 * attachments), the slash menu (only while it is open; preloaded with the parts above), the
 * rate-limit banner (only while a limit date is known) and the native slash commands (`lib/native`,
 * loaded on the first one – also the side-question command) are chunks of their own.
 */
const loadAttachmentChips = () => import('../AttachmentChips');
const loadSlashMenu = () => import('../SlashMenu');
export const AttachmentChips = lazy(() =>
  loadAttachmentChips().then((module) => ({ default: module.AttachmentChips })),
);
export const SlashMenu = lazy(() => loadSlashMenu().then((module) => ({ default: module.SlashMenu })));
export const RateLimitBanner = lazy(() =>
  import('../RateLimitBanner').then((module) => ({ default: module.RateLimitBanner })),
);
export const loadNative = () => import('../lib/native');
/*
 * WP-159 (start-chunk budget): the card "Questions in text" (only while the session has some) and the
 * content of the send guard (only while it asks) are chunks of their own, preloaded once a session
 * shows the card.
 */
export const loadTextQuestionsCard = () => import('../text-questions/TextQuestionsCard');
export const loadSendGuard = () => import('../text-questions/SendGuard');
export const TextQuestionsCard = lazy(() =>
  loadTextQuestionsCard().then((module) => ({ default: module.TextQuestionsCard })),
);
export const SendGuardContent = lazy(() =>
  loadSendGuard().then((module) => ({ default: module.SendGuardContent })),
);
/*
 * WP-161 (start chunks): the bar of the messages scheduled for later (only while the session has some)
 * and the content of "Send later" (only while it is open; preloaded when the send menu opens) are chunks
 * of their own.
 */
export const loadSendLater = () => import('../SendLater');
export const SendLaterContent = lazy(() =>
  loadSendLater().then((module) => ({ default: module.SendLaterContent })),
);
export const LaterPromptsBar = lazy(() =>
  import('../LaterPromptsBar').then((module) => ({ default: module.LaterPromptsBar })),
);

let partsPreloaded = false;

/** Preload only; a failure shows up when the part renders (`lazy` loads again). */
export function preloadComposerParts(): void {
  if (partsPreloaded) return;
  partsPreloaded = true;
  loadMentionMenu().catch(() => undefined);
  loadPasteChips().catch(() => undefined);
  loadBackgroundAll().catch(() => undefined);
  loadAttachmentChips().catch(() => undefined);
  loadSlashMenu().catch(() => undefined);
  loadNative().catch(() => undefined);
}
