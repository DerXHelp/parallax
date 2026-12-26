# src/web/features/profiles – Profil-Editor (Phase 2)

Owner: **WP-36**, Hinweis auf Zeitpläne **WP-161c**. Auftrag und Ergebnis: `docs/wp/WP-36.md`, `docs/wp/WP-161c.md`.

Profilliste und Editor (Name, Farbe, executable, `configDir`, Env mit Maskierung, Args mit
Befunden je Zeile, `contextWindow`, Vorgaben), „Als Standard“, „Profil testen“, Löschschutz – über
die Host-Befehle `profile.*` (ADR-101, ADR-102). Die Einstellungsseite (WP-38) rendert ihn über den
Slot `ProfilesSettings` (`src/web/shell/slots.tsx`); WP-40 setzt den Slot in `App.tsx`.

| Pfad | Inhalt |
| --- | --- |
| `index.ts` | exportiert `ProfilesSettings` (Slot) |
| `ProfilesSettings.tsx` | Bereich „Profile“: Liste links, Editor rechts (schmal: untereinander), Rückfrage bei ungespeicherten Änderungen (Fokus auf „Weiter bearbeiten“), meldet sie der Einstellungsseite (`onDirtyChange`, R4W-01), Hinweise nach Speichern/Löschen/Standard (Fokus auf den Hinweis bzw. die gewählte Zeile, V3-14); WP-149: `hostId` (dieser Rechner oder ein gekoppelter mit Stufe `manage`) – dessen `HostState.profiles`, ein anderer Rechner montiert den Bereich neu |
| `state/profile-host.ts` | WP-149: `ProfileHostContext` (Rechner der Profile), `useProfileHostId`, `useProfileHostPaths` (Pfadregeln für Beispiele, Vergleiche, Befund-Details), `useProfileHostName` (Name in Texten, null = dieser Rechner) |
| `components/ProfileList.tsx` | Liste (Farbe, Name, Standard/Eingebaut, Claude-Code-Zustand, Sessions, Befunde), „Neues Profil“ |
| `components/ProfileEditor.tsx` | `SavedProfileEditor` (lädt per `profile.get`), `NewProfileEditor`; Live-Prüfung `profile.validate` (400 ms), Speichern, Standard, Testen (Ergebnis in Sicht gescrollt), Löschen mit Rückfrage (Fokus auf „Abbrechen“; WP-161: nennt Zeitpläne mit diesem Profil und dass ihre Läufe dann scheitern); „ungespeichert“ = Entwurf weicht vom Start ab (ein unberührtes neues Profil nicht); WP-167: Speichern mit `expectedUpdatedAt`; `PROFILE_CHANGED` (anderswo geändert) zeigt „Neu laden“ und „Trotzdem speichern“, der Entwurf bleibt; eine laufende Prüfung gilt nur für den Entwurf, für den sie begann; WP-149: alle Befehle per `sendHostCommand` an den Rechner der Profile, Ordner-Browser dort |
| `components/ProfileSchedules.tsx` | WP-161: Zeitpläne des Profils aus `HostState.schedules` seines Rechners (`useProfileSchedules`), Satz „Genutzt von 2 Zeitplänen: …“, Hinweis mit „Zeitpläne öffnen“ (Anfrage `schedules`, bei einem Plan mit dessen Verlauf) |
| `components/{ColorPicker,EnvTable,ArgList,OptionMenu,FieldNotes,TestResult}.tsx` | Bausteine des Editors; `EnvTable` maskiert nach `isSecretEnvKey` aus `@shared/secrets` (ADR-124); WP-70: `TestResult` zeigt bei „nicht angemeldet“ eines gespeicherten Profils „Anmelden“ (`@web/shell/login/LoginButton`) |
| `lib/draft.ts` | Arbeitskopie (`ProfileDraft`) ↔ `ProfileInput` (`buildInput`, zod an der Grenze), Grenzen und Env-Namensregel aus `profileInputSchema` (`numberRange`, `env.keyType`), `placeIssues` (Befunde an Feld/Zeile), `draftKey`, `configDirChanged` |
| `lib/demo-host.ts` | nur Tests/Playground: `FakeProfileServer` (`profile.*`, Option `rules` für einen Linux-Rechner), Demo-Profile, `startProfilesDemo` |
| `playground.tsx` | Demos: Dialog (mit/ohne Vorbelegung), Ordner-Browser, Editor (auch ein Profil, das Zeitpläne nutzen), Einstellungsseite über den Slot `SettingsPage` (R4W-01); Slot `ProfilesSettings` für die Einstellungsseite des Playgrounds (Test: `playground.test.tsx`) |
| `i18n/{en,de}.ts` | Namensraum `profiles` (registriert in `src/web/i18n/dictionaries.ts` bzw. `dictionary.de.ts`, ADR-153) |

Hinweis `configDir` (WP41-06, Live-Abnahme WP-41): Claude Code richtet einen Konfigurationsordner
selbst ein – schon „Profil testen“ (`claude --version`/`auth status` mit `CLAUDE_CONFIG_DIR`) legt in
einem leeren Ordner `.claude.json` und `backups\` an; „nur lesend“ (WP-30 §10) gilt also nicht für
den Ordner. Der Editor sagt das unter dem Feld (`profiles.fields.configDirWrites`, nur solange ein
Ordner eingetragen ist – leer = Standardordner von Claude Code). Kein Verhaltenswechsel.

Importgrenzen: kein Import aus anderen Features (ESLint), Store nur über `@web/state/hooks` und `@web/state/hosts`;
Shell-Bausteine (`FolderBrowser`, `profile-status`, `profile-issues`) aus `src/web/shell/new-session`
(Feature → Shell erlaubt, ADR-126), die Secret-Regel aus `@shared/secrets`.
