# src/web/shell/favorites – Favoriten und Ordner-Icons (WP-119, ADR-258; WP-128, ADR-269)

Verzeichnisse mit Icon und Schnellstart: Leiste in der Seitenleiste, Icon an allen Stellen, an denen ein Ordner
vorkommt, Dialog zum Anlegen und Ändern. Reine Logik in `@web/lib/{favorites,favorite-list,quick-start}`, Zugriff auf den
Store in `@web/state/{favorites,favorite-changes}`. Auftrag und Ergebnis: `docs/wp/WP-119.md`.

WP-128 (`docs/wp/WP-128.md`): Ein **Ordner-Icon** ist ein Aussehen ohne Kachel (`settings.folderIcons`) – es zeigt
sich überall wie das eines Favoriten, startet aber nichts. Der Index (`HostFavorite.pinned`) enthält beide, die Leiste
nur Favoriten. Beide können ein eigenes Bild haben (Blob auf dem Rechner des Ordners).

| Datei | Chunk | Inhalt |
|---|---|---|
| `FavoriteIcon.tsx` | Start | `FavoriteIcon({favorite, hostId, size, imageSrc})` – eigenes Bild (`hostBlobPath`, eingepasst; lädt es nicht, gilt der Rest), sonst Buchstaben, sonst Symbol, in der Farbe des Favoriten; `sm` (14 px, in Textzeilen), `tile` (28 px, füllt die Kachel), `corner` (12 px, Ecke eines anderen Icons). Rein dekorativ (`aria-hidden`): Der Name steht immer daneben oder im Namen des Knopfs. `data-image`, `data-symbol`, `data-letters`, `data-color` |
| `favorite-colors.ts` | Start | Klassen je Farbe (`FAVORITE_TEXT`, `FAVORITE_TINT`; Tokens `--favorite-*` in `index.css`), statische Strings für Tailwind |
| `symbol-loader.ts` | Start | lädt die Symbole beim ersten Favoriten mit Symbol (`useFavoriteSymbols`); bis dahin, bei unbekanntem Slug und bei Ladefehler steht das Ordnersymbol; `symbolKey` (nur eigene Schlüssel) |
| `favorite-symbols.ts` | lazy | die Symbole (`FAVORITE_SYMBOLS`, Slug wie in `favorite.symbol`, `isFavoriteSymbol`) |
| `FavoritesBar.tsx` | Start | `FavoritesBar({variant, onChoose})` – nichts ohne Favoriten; sonst die interaktive Leiste als Lazy-Chunk, bis dahin (und bei Ladefehler) dieselben Kacheln als Bild. `bar` = Zeile unter der Titelzeile, `rail` = Spalte der eingeklappten Seitenleiste |
| `FavoritesToolbar.tsx` | lazy | die Leiste: `role="toolbar"` mit einem Tabstopp (Pfeile, Pos1, Ende), Kachel = Sofortstart, Kontextmenü (Start, mit Optionen, WP-160 „Regelmäßig ausführen…“ – nur, wo der Rechner Pläne hat und dieses Fenster einen anlegen darf –, Bearbeiten, Verschieben, Entfernen – nur mit Recht), „+“; `favoritesTabStop()` (Fokus-Rückgabe) |
| `favorite-requests.ts` | Start | was die übrige Shell aufruft: `startFavorite`, `startFavoriteWithOptions` (laden `quick-start.ts`), `editFavorite` (Anfrage `favorite.edit`, Schalter an), `editFolderIcon` (Schalter aus), WP-160 `scheduleFavorite` (Anfrage `schedules` mit `draft {cwd, profileId}` – auch aus dem Menü der Favoriten-Gruppe in `navigation/sidebar-groups.tsx`) |
| `quick-start.ts` | lazy | der Sofortstart: Entscheidung aus `@web/lib/quick-start`, dann Session zeigen, `session.create` oder `openNewSession`; welches Projekt gilt, sagt git (`worktree.list`, nur wenn ein Projekt den Worktree-Standard hat); Sperre gegen Doppelklick, Ablehnung als Hinweis; wer inzwischen eine andere Session gewählt hat (`from`), bekommt einen Hinweis statt der Auswahl |
| `favorite-actions.ts` | lazy | `moveFavorite`, `removeFavorite` (Hinweis mit „Rückgängig“, zurück an dieselbe Stelle) |
| `favorite-keys.ts` | Start | `FAVORITE_KEYS` (Alt+Umschalt+1…9), `favoriteKeys(index)`; registriert in `Sidebar.tsx`, durchgereicht in `features/terminal/lib/keys.ts` (nur, soweit es den Favoriten gibt) |
| `FavoriteDialog.tsx`, `favorite-swatches.ts` | lazy | Dialog der Anfrage `favorite.edit` (eingehängt von `NavigationLayer`, nur für Rechner, deren Favoriten sich ändern lassen): Ordner, Name, Symbol oder Buchstaben oder Bild, Farbe, Schalter „In der Favoritenleiste“ (nur mit `features.folderIcons`), Profil (nur Favorit), Vorschau, Entfernen; Bild auch per Ziehen und Einfügen; Ablehnungen im Dialog |
| `FavoriteImagePicker.tsx` | lazy | Knopf „Bild wählen…“ mit verstecktem Datei-Feld, Hinweis und Fehlermeldung |
| `favorite-image.ts` | lazy | `prepareImage` (über `@web/lib/folder-image`), `uploadFolderImage` (zum Rechner des Ordners, `@web/lib/upload`), `setFolderImageDecoder` (Tests) |
| `i18n/` | Start | Namensraum `favorites` (Leiste, Menüs, Einträge an anderen Stellen) |
| `i18n-lazy/` | lazy | Texte des Dialogs samt Namen der Symbole und Farben (`useFavoriteT`, in `LAZY_NAMESPACES`) |
| `testing.tsx` | – | nur Tests: Szenario `navigation` mit drei Favoriten |

Regeln: Ein Favorit gehört dem Rechner, auf dem der Ordner liegt; verglichen wird mit dessen Pfadregeln und nur der
Ordner selbst. Welcher Ordner zählt, sagt `sessionProjectPath` (Worktree → Haupt-Repo). Ändern nur über
`changeFavorites` bzw. `changeFolderLists` (beide Listen in einem `settings.update`), Sichtbarkeit der Einträge über
`selectCanEditFavorites` bzw. `selectCanEditFolderIcons`.
