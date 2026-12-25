import { useT } from '@web/i18n';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@web/ui/dialog';
import { KbdGroup } from '@web/ui/kbd';
import { shortcutKeyLabels, useShortcutList, type ShortcutDefinition } from './shortcuts';

type Section = 'everyday' | 'decisions' | 'window' | 'zoom';

/** WP-167: the everyday shortcuts in the order they are useful, not in the order they were registered. */
const EVERYDAY: readonly string[] = [
  'navigation.newSession',
  'navigation.messageField',
  'navigation.quickSwitcher',
  'shell.selectSession',
  'navigation.nextWaiting',
  'walkthrough.start',
  'search.open',
  'composer.cycleMode',
  'composer.backgroundAll',
];

const SECTIONS: readonly Section[] = ['everyday', 'decisions', 'window', 'zoom'];

/** The section of a shortcut by its id; an unknown one belongs to the window. */
function sectionOf(id: string): Section {
  if (EVERYDAY.includes(id) || id.startsWith('composer.')) return 'everyday';
  if (id.startsWith('decisions.')) return 'decisions';
  return id.startsWith('shell.zoom.') ? 'zoom' : 'window';
}

function everydayRank({ id }: ShortcutDefinition): number {
  const index = EVERYDAY.indexOf(id);
  return index < 0 ? EVERYDAY.length : index;
}

/** The list by section (empty ones left out); within a section the registration order, everyday by use. */
export function shortcutSections(
  list: readonly ShortcutDefinition[],
): { section: Section; items: ShortcutDefinition[] }[] {
  return SECTIONS.map((section) => {
    const items = list.filter((definition) => sectionOf(definition.id) === section);
    if (section === 'everyday') items.sort((a, b) => everydayRank(a) - everydayRank(b));
    return { section, items };
  }).filter(({ items }) => items.length > 0);
}

/**
 * The content of the `?` help (every registered shortcut; `allowInInputs` marked "also in text
 * fields"), by section: everyday first, zoom last (WP-167). A lazy chunk (WP-70, start-chunk budget): `ShortcutHelp` (start chunk) keeps the open
 * state, the `?` shortcut and the focus return and loads it on the first open.
 */
export function ShortcutHelpContent({ returnFocus }: { returnFocus: (event: Event) => void }) {
  const t = useT();
  const list = useShortcutList();
  return (
    <DialogContent className="sm:max-w-md" onCloseAutoFocus={returnFocus}>
      <DialogHeader>
        <DialogTitle>{t('shell.shortcuts.title')}</DialogTitle>
        <DialogDescription>{t('shell.shortcuts.description')}</DialogDescription>
      </DialogHeader>
      {list.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t('shell.shortcuts.empty')}</p>
      ) : (
        shortcutSections(list).map(({ section, items }) => (
          <section
            key={section}
            data-shortcut-section={section}
            aria-label={t(`shell.shortcuts.sections.${section}`)}
          >
            <h3 className="text-muted-foreground text-2xs font-medium">
              {t(`shell.shortcuts.sections.${section}`)}
            </h3>
            <dl className="divide-border grid divide-y text-xs">
              {items.map((definition) => {
                const combo =
                  definition.displayKeys ??
                  (typeof definition.keys === 'string' ? definition.keys : (definition.keys[0] ?? ''));
                return (
                  <div key={definition.id} className="flex items-center justify-between gap-4 py-1.5">
                    <dt className="grid gap-0.5">
                      <span>{t(definition.description)}</span>
                      {/* R2W-11: shortcuts that also fire while typing (Alt+1–9, Mod+Enter in the bar). */}
                      {definition.allowInInputs === true ? (
                        <span data-slot="shortcut-in-inputs" className="text-muted-foreground text-2xs">
                          {t('shell.shortcuts.inInputs')}
                        </span>
                      ) : null}
                    </dt>
                    <dd>
                      <KbdGroup keys={shortcutKeyLabels(combo, t)} />
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))
      )}
    </DialogContent>
  );
}
