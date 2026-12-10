# src/web/shell/walkthrough – Durchgehen (WP-159 §3.7, Paket 159d)

Eine Runde durch alle wartenden und ungelesenen Sessions: Leiste oben im Session-Bereich, Start, Weiter/Zurück/Beenden,
Ankommen mit Fokus, automatisch weiter nach eigener Aktion. Reine Logik in `@web/lib/walkthrough`, Zustand der Runde in
`@web/state/walkthrough`. Wörterbuch: Namensraum `walkthrough` (`i18n/`). Auftrag: `docs/wp/WP-159.md`, Ergebnis:
`docs/wp/WP-159d.md`.

| Datei | Inhalt |
|---|---|
| `driver.ts` | Steuerung der Runde: `useWalkthroughDriver(layout)` (in der `Sidebar`: Kandidaten aus dem ungefilterten Layout, Kurzbefehl Alt+Shift+N, eigene Aktionen über `useOwnActions`, Handauswahl einer Kandidatin wird aktuelle Station), `startWalkthrough`, `walkthroughNext` (aktuelle Session mit Signatur zurückstellen, nächste wie `useNextWaiting` öffnen: Archiv-Ansicht, Filter, Gruppen), `walkthroughBack`, `stopWalkthrough`, `walkthroughAfterExit` (`/exit`), `hasWalkthroughCandidates`. Ankommen: Entscheidung → `focusDecisionWhenReady`, Fragen im Text → `focusTextQuestionWhenReady`, ungelesen → Anfrage `transcript.revealSinceLastVisit` |
| `WalkthroughBar.tsx` | Leiste „Durchgehen · 2 von 5 · Zurück · Weiter (Alt+N) · ✕“ mit Menü „Ungelesene einbeziehen“, Hinweis „Weiter mit Alt+N“; am Ende „Alles erledigt“ (schließt nach `WALKTHROUGH_FINISHED_MS`). Nur für die gewählte Session, gemountet in `../navigation/PaneBanners.tsx` |
| `WalkthroughButton.tsx` | Knopf „Durchgehen“ (neben „Wartet“ im Filter und in der Rail von `../SidebarFrame.tsx`) |
| `walkthrough-demos.tsx` | Playground-Demo `shell-walkthrough` (Zustand `durchgehen`); Eintrag in `playground/demos.tsx` macht der Koordinator |
| `walkthrough.test.tsx` | UI-Tests gegen den Fake-Host (Start, Weiter/Zurück, Rückkehr nach Änderung, Filter/Archiv/Gruppen, automatisch weiter, Entwurf, `/exit`, Handauswahl, Alt+N außerhalb, Deutsch) |
