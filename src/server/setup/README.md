# src/server/setup – Einrichtung per Datei (WP-146)

`parallax setup <datei>` richtet einen Datenordner aus einer JSON-Datei ein: Profile, Projekte, Favoriten,
Ordner-Icons (auch mit eigenem PNG-Bild), die Server-Einstellungen (`idleSleep`, `promptSuggestions`, `remoteControl`,
`updates`, `console.defaultShell`) und „Freigeben“. Format: `@shared/setup` (`setupDocumentSchema`), Ablauf und
Entscheidungen: `docs/wp/WP-146.md`, ADR-299.

| Datei | Inhalt |
|---|---|
| `apply.ts` | `runSetup(request, deps)` – erst alles prüfen (Pfadregeln des Rechners, `profile.validate`, Profilverweise, Bilder, Shells, Grenzen, Rolle), bei einem Fehler nichts ändern (`rejected`); dann Bilder in den Blob-Speicher, `profile.save`, `profile.setDefault`, ein `settings.update`, `multiHost.configure`, Marker. Ohne `force` einmal je Datenordner (`already`), Listen werden ergänzt; mit `force` ersetzen die Listen der Datei die vorhandenen. `setupDocumentHash` |
| `marker.ts` | `PARALLAX_HOME/setup.json` lesen/schreiben (`setupMarkerFileSchema`); beschädigt = nicht eingerichtet |
| `picture.ts` | `prepareFolderPicture(bytes)` – im Launcher: PNG bis 2048 px dekodieren, auf `folderImageSize` bringen (Lanczos aus `lib/imageResize.ts` bzw. ganzzahlig vergrößern), neu kodieren; `SETUP_PICTURE_INPUT_MAX_*` |

Die Route `POST /api/launcher/setup` liegt in `http/launcherSetup.ts`, das Lesen der Datei und der Bilder im Launcher
(`launcher/setupFile.ts`).
