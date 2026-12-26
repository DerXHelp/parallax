# src/shared/model
Teile von `@shared/model`, nach Bereichen (WP-167). Importiert wird immer aus `@shared/model`; die Teile importieren
einander direkt, nur in dieser Reihenfolge (spätere aus früheren, sonst fehlen zod-Schemas beim Laden):
`url` → `profiles` → `settings` → `computers` → `host` → `entries` → `items` → `decisions` → `session` → `files` →
`session-info` → `git`. Regeln und Abschnittsnummern (5.x): `docs/wp/WP-02.md`.
