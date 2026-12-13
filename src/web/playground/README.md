# src/web/playground – Playground-Route (WP-14)

Entwicklungs-Spielwiese ohne Server: Shell und Feature-Komponenten laufen über
`createMemoryTransport` + `FakeHost` (`src/web/state/fake-host.ts`) mit Daten aus
`@shared/samples`. Nur im Vite-Dev-Server (`import.meta.env.DEV`), im Build nicht enthalten.

**Öffnen:** `pnpm dev:web` (oder `pnpm dev`) → `http://127.0.0.1:5173/#playground`; Deep-Link
für Screenshots: `#playground=<demo-id>`, z. B. `#playground=shell-overview`,
`#playground=shell-streaming`, `#playground=shell-decisions`, `#playground=ui-primitives`,
Feature-Demos `#playground=transcript/<id>`. Theme und Sprache oben rechts. Mit `&bare` (oder
`&bare=1`) erscheint nur die Demo, fensterfüllend, ohne Rahmen und Demo-Liste (WP-68, z. B.
`#playground=showcase-overview&bare`).

| Datei | Inhalt |
|---|---|
| `PlaygroundApp.tsx` | Route-UI; findet Feature-Demos per `import.meta.glob('../features/*/playground.tsx', { eager: true })` |
| `types.ts` | `PlaygroundDemo` (`{ id, title, description?, render() }`), `PlaygroundModule` (`{ demos?, slots? }`) |
| `scenarios.ts` | Szenarien `overview` (alle 14 Anzeige-Status), `streaming` (Text-Deltas), `decisions` (drei offene Entscheidungen), `empty`, `setup`, `offline`, `signed-out`, `navigation`, `navigation-external`, `navigation-archived` (WP-35), `navigation-running` (WP-71), `showcase` (WP-68); `PLAYGROUND_ENTRIES`, `PLAYGROUND_SESSION_KEYS`; `ScenarioData.onCommand` (eigene Befehlsbehandlung des FakeHost) |
| `navigation-scenario.ts` | Daten von WP-35: zwei Profile, mehrere Sessions je Projekt, Branches, Modelle, Context 12/72/91 %, angeheftet, archiviert, extern, Abo-Limits, frühere Unterhaltungen; `navigationCommands` (Konsolenbefehl, externe Konsole, Zurückholen, Unterhaltung wechseln, SESSION_BUSY bei laufendem Turn); WP-161: `navigationSchedules` (aktiver Plan, erledigter Einmal-Plan, Pläne mit verpasstem/übersprungenem/fehlgeschlagenem Lauf) und `setUpNavigationSchedules` (Features `schedules`/`schedulesV2`, Pläne, geplante und angehaltene Nachrichten, ein Lauf eines Plans) |
| `running-scenario.ts` | Daten von WP-71 („Was läuft wo“): Navigations-Sessions mit einer arbeitenden Session (2 Agenten + 1 Shell, Live-Zeile auf Bash, Hintergrundliste für den Aufgaben-Zähler im Kopf), einer Hintergrund-Session (nur eine Shell läuft) und ruhenden Sessions |
| `navigation-demos.tsx` | Demos `nav-sidebar-flat`, `nav-sidebar-grouped`, `nav-sidebar-archive`, `nav-quick-switcher`, `nav-header-menu`, `nav-conversations`, `nav-session-info`, `nav-external`, `nav-archived`; `nav-sidebar-running` (WP-71); WP-161: `nav-schedules-{missed,skipped,failed,mixed}` (Zeile „Geplant“ mit Problemen, ein erledigter Einmal-Plan zählt nicht), `nav-schedules-rail` / `nav-schedules-rail-quiet` (Uhr der Rail mit/ohne Punkt, Seitenleiste eingeklappt), `nav-later-prompts` (Abzeichen geplanter und angehaltener Nachrichten) – Aufbau über `setUpNavigationSchedules` auf dem Szenario `navigation`; Test `navigation-demos.test.tsx` |
| `PlaygroundScenario.tsx` | `<PlaygroundScenario scenario="…">` (für Demos), `startScenario()` (Tests) |
| `demos.tsx` | Demos von WP-14 (Shell-Szenarien, Status-Icons, Primitives); hängt die Navigations-Demos, die Phase-3-Shell-Demos (`src/web/shell/phase3-demos.tsx`, u. a. `shell-slot-quiet`; FIX-R5 F5, vorher über den Preferences-Playground) und die Showcase-Demos (WP-68) an |
| `route.ts` | `#playground`-Parameter und `&bare` (`isBareHash`; klein, auch im Build importiert) |
| `showcase/` | README-Screenshots (WP-68, WP-118): erfundener Arbeitstag, Szenario `showcase`, Demos `showcase-overview`, `showcase-plan`, `showcase-review`, `showcase-files`, `showcase-search`; Details `showcase/README.md` |

**Feature-Demos (WP-15/16):** `src/web/features/<f>/playground.tsx` exportiert
`demos: PlaygroundDemo[]` und optional `slots: Partial<FeatureSlots>` (dann zeigen die
Shell-Demos die echten Komponenten statt der Platzhalter). Titel sind englischer
Entwicklertext ohne `t()`. Beispiel:

```tsx
export const demos: PlaygroundDemo[] = [{
  id: 'streaming',
  title: 'Transcript – streaming text',
  render: () => (
    <PlaygroundScenario scenario="streaming">
      <TranscriptView sessionKey={PLAYGROUND_SESSION_KEYS.streaming} />
    </PlaygroundScenario>
  ),
}];
export const slots: Partial<FeatureSlots> = { Transcript: TranscriptView };
```

Mehrere Worktrees parallel: eigener Port per `PARALLAX_DEV_WEB_PORT` (z. B.
`$env:PARALLAX_DEV_WEB_PORT='5175'; pnpm dev:web`); HMR funktioniert auch in `.worktrees/<wp>`
(`watchIgnores` in `repo.config.ts`). Lokale Hinweise (`showNotice`) erscheinen nur, wo ein
`NotificationCenter` gemountet ist (Shell-Demos; eigene Demos binden ihn bei Bedarf ein).
