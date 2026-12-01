# src/web/shell/favorites – Favoriten (WP-119, ADR-258)

Verzeichnisse mit Icon und Schnellstart: Leiste in der Seitenleiste, Icon an allen Stellen, an denen ein Ordner
vorkommt, Dialog zum Anlegen und Ändern. Reine Logik in `@web/lib/{favorites,favorite-list,quick-start}`, Zugriff auf den
Store in `@web/state/{favorites,favorite-changes}`. Auftrag und Ergebnis: `docs/wp/WP-119.md`.

| Datei | Chunk | Inhalt |
|---|---|---|
| `FavoriteIcon.tsx` | Start | `FavoriteIcon({favorite, size})` – Buchstaben, sonst Symbol, in der Farbe des Favoriten; `sm` (14 px, in Textzeilen), `tile` (28 px, füllt die Kachel), `corner` (12 px, Ecke eines anderen Icons). Rein dekorativ (`aria-hidden`): Der Name steht immer daneben oder im Namen des Knopfs. `data-symbol`, `data-letters`, `data-color` |
| `favorite-colors.ts` | Start | Klassen je Farbe (`FAVORITE_TEXT`, `FAVORITE_TINT`; Tokens `--favorite-*` in `index.css`), statische Strings für Tailwind |
| `symbol-loader.ts` | Start | lädt die Symbole beim ersten Favoriten mit Symbol (`useFavoriteSymbols`); bis dahin, bei unbekanntem Slug und bei Ladefehler steht das Ordnersymbol; `symbolKey` (nur eigene Schlüssel) |
| `favorite-symbols.ts` | lazy | die Symbole (`FAVORITE_SYMBOLS`, Slug wie in `favorite.symbol`, `isFavoriteSymbol`) |
| `FavoritesBar.tsx` | Start | `FavoritesBar({variant, onChoose})` – nichts ohne Favoriten; sonst die interaktive Leiste als Lazy-Chunk, bis dahin (und bei Ladefehler) dieselben Kacheln als Bild. `bar` = Zeile unter der Titelzeile, `rail` = Spalte der eingeklappten Seitenleiste |
| `FavoritesToolbar.tsx` | lazy | die Leiste: `role="toolbar"` mit einem Tabstopp (Pfeile, Pos1, Ende), Kachel = Sofortstart, Kontextmenü (Start, mit Optionen, Bearbeiten, Verschieben, Entfernen – nur mit Recht), „+“; `favoritesTabStop()` (Fokus-Rückgabe) |
| `favorite-requests.ts` | Start | was die übrige Shell aufruft: `startFavorite`, `startFavoriteWithOptions` (laden `quick-start.ts`), `editFavorite` (Anfrage `favorite.edit`) |
| `quick-start.ts` | lazy | der Sofortstart: Entscheidung aus `@web/lib/quick-start`, dann Session zeigen, `session.create` oder `openNewSession`; welches Projekt gilt, sagt git (`worktree.list`, nur wenn ein Projekt den Worktree-Standard hat); Sperre gegen Doppelklick, Ablehnung als Hinweis; wer inzwischen eine andere Session gewählt hat (`from`), bekommt einen Hinweis statt der Auswahl |
| `favorite-actions.ts` | lazy | `moveFavorite`, `removeFavorite` (Hinweis mit „Rückgängig“, zurück an dieselbe Stelle) |
| `favorite-keys.ts` | Start | `FAVORITE_KEYS` (Alt+Umschalt+1…9), `favoriteKeys(index)`; registriert in `Sidebar.tsx`, durchgereicht in `features/terminal/lib/keys.ts` (nur, soweit es den Favoriten gibt) |
| `FavoriteDialog.tsx`, `favorite-swatches.ts` | lazy | Dialog der Anfrage `favorite.edit` (eingehängt von `NavigationLayer`, nur für Rechner, deren Favoriten sich ändern lassen): Ordner, Name, Symbol oder Buchstaben, Farbe, Profil, Vorschau, Entfernen; Ablehnungen im Dialog |
| `i18n/` | Start | Namensraum `favorites` (Leiste, Menüs, Einträge an anderen Stellen) |
| `i18n-lazy/` | lazy | Texte des Dialogs samt Namen der Symbole und Farben (`useFavoriteT`, in `LAZY_NAMESPACES`) |
| `testing.tsx` | – | nur Tests: Szenario `navigation` mit drei Favoriten |

Regeln: Ein Favorit gehört dem Rechner, auf dem der Ordner liegt; verglichen wird mit dessen Pfadregeln und nur der
Ordner selbst. Welcher Ordner zählt, sagt `sessionProjectPath` (Worktree → Haupt-Repo). Ändern nur über
`changeFavorites`, Sichtbarkeit der Einträge über `selectCanEditFavorites`.
