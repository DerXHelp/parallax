# src/server/sessions/planReview – Gegenprüfung eines Plans (WP-141)

Ein frisches, nur lesendes `claude` prüft einen offenen Plan und liefert ein Urteil mit höchstens zwölf
Befunden (ADR-294, Auftrag und Ergebnis: `docs/wp/WP-141.md`). Der Lauf ist kein Ereignis der Session:
kein Item, kein Status, nur `decision.upsert` mit `review`. Der Broker bleibt der einzige Besitzer der
Entscheidung (`checkPlanReview`, `beginPlanReview`, `finishPlanReview`, `resolvePlanFinding`).

- `prompt.ts` – Anweisung an den Prüfer (wörtlich aus WP-141 §1, Sprache des Fensters), Prompt mit dem
  Plan, JSON-Schema der Antwort und die Grenzen (2,00 USD, 40 Turns, 10 Minuten).
- `evaluate.ts` – rein: Antwort des Prüfers tolerant parsen (zod, Befunde gekappt und gezählt), daraus den
  fertigen `PlanReview` (`done`, `failed`, `cancelled`) bauen.
- `run.ts` – Ablauf je Entscheidung: Start (Profil, Ordner der Session ohne `PARALLAX_ENTRY_ID`),
  Uhr der Engine für das Zeitlimit, Abbruch per Befehl, beim Antworten oder Schließen der Entscheidung,
  beim Ende der Session und beim Herunterfahren. Ein alter Lauf überschreibt nie einen neueren; ins
  Protokoll kommen nur Metadaten, nie Plan oder Befundtext.
- Tests: `prompt.test.ts`, `evaluate.test.ts`, Ablauf mit dem FakeBackend in
  `../planReview.integration.test.ts`.
