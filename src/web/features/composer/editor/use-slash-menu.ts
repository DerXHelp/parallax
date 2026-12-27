import { useCallback, useMemo, useState, type KeyboardEvent } from 'react';
import type { SlashCommandInfo } from '@shared/model';
import { useT } from '@web/i18n';
import { useSessionSelector } from '@web/state/hooks';
import { handleCommandKey } from '@web/ui/command-list';
import {
  buildMenuEntries,
  menuMatches,
  slashQuery,
  takesArgument,
  terminalCommands,
  terminalEntries,
  type MenuEntry,
  type NativeCommand,
  type SlashCatalog,
} from '../lib/slash';

const EMPTY_NAMES: readonly string[] = Object.freeze([]);

/** The slash menu (WP-37, ADR-108): the catalog of the session, the matches of the typed word, the keys. */
export function useSlashMenu({
  sessionKey,
  text,
  caret,
  enabled,
}: {
  sessionKey: string;
  text: string;
  caret: number;
  /** Not while the text is an answer or a side question. */
  enabled: boolean;
}) {
  const t = useT();
  const commands = useSessionSelector<readonly SlashCommandInfo[] | null>(
    sessionKey,
    (v) => v.detail.commands,
    null,
  );
  const slashCommands = useSessionSelector(
    sessionKey,
    (v) => v.detail.init?.slashCommands ?? EMPTY_NAMES,
    EMPTY_NAMES,
  );
  const terminalSlashCommands = useSessionSelector(
    sessionKey,
    (v) => v.detail.init?.terminalSlashCommands ?? EMPTY_NAMES,
    EMPTY_NAMES,
  );
  const [menuQuery, setMenuQuery] = useState<string | null>(null);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const describeNative = useCallback(
    (command: NativeCommand) => ({
      description: t(`composer.slash.native.${command}`),
      argumentHint: takesArgument(command) ? t(`composer.slash.nativeArguments.${command}`) : '',
    }),
    [t],
  );
  const entries = useMemo(() => {
    const catalog: SlashCatalog = { commands, slashCommands, terminalSlashCommands };
    return buildMenuEntries(catalog, describeNative);
  }, [commands, slashCommands, terminalSlashCommands, describeNative]);
  const terminal = useMemo(
    () => terminalCommands(terminalSlashCommands, commands),
    [terminalSlashCommands, commands],
  );
  /** WP-169: the menu also lists what needs the console (last); the help dialog has its own line. */
  const menuEntries = useMemo(
    () => [
      ...entries,
      ...terminalEntries(
        terminal,
        [...terminalSlashCommands, ...(commands ?? []).map((info) => info.name)],
        t('composer.slash.terminalEntry'),
      ),
    ],
    [entries, terminal, terminalSlashCommands, commands, t],
  );
  const query = enabled ? slashQuery(text, caret) : null;
  if (query !== menuQuery) {
    // A new command word: the menu opens again with its first match active.
    setMenuQuery(query);
    setActiveIndex(0);
    setMenuDismissed(false);
  }
  // A fully typed terminal-only command closes the menu: Enter shows its hint (V3-02).
  const matches = useMemo(
    () => (query === null ? [] : menuMatches(menuEntries, query, terminal)),
    [menuEntries, query, terminal],
  );
  const menuOpen = query !== null && !menuDismissed && matches.length > 0;
  const menuIndex = Math.min(activeIndex, matches.length - 1);
  const activeEntry = menuOpen ? (matches[menuIndex] ?? null) : null;

  /** True = the open menu took the key; Tab/Enter hand the active entry to `onPick`. */
  const onMenuKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    onPick: (entry: MenuEntry) => void,
  ): boolean => {
    if (!menuOpen) return false;
    if (event.key === 'Escape') {
      // Closes only the menu (the Stop shortcut sees the handled event).
      event.preventDefault();
      setMenuDismissed(true);
      return true;
    }
    const modified = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
    if ((event.key === 'Tab' || event.key === 'Enter') && !modified && activeEntry !== null) {
      event.preventDefault();
      onPick(activeEntry);
      return true;
    }
    if (event.key === 'Enter') return false;
    return handleCommandKey(event, {
      count: matches.length,
      activeIndex,
      onActiveIndexChange: setActiveIndex,
      onSelectActive: () => undefined,
    });
  };

  return {
    hasCatalog: commands !== null,
    entries,
    terminal,
    query,
    matches,
    menuOpen,
    menuIndex,
    setActiveIndex,
    setMenuDismissed,
    onMenuKeyDown,
  };
}
