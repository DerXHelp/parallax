# src/web/features/schedules – Geplante Sessions

Owner: **WP-160b**. Auftrag: `docs/wp/WP-160.md` §4.2–§4.9, §5.3; Entscheidungen ADR-315, ADR-316.

Feature importiert keine anderen Features; Querverbindungen über `src/web/shell/requests.ts` (Anfrage `schedules`).
Der Slot `Schedules` wird vom `SchedulesHost` (`shell/AppShell.tsx`) nur gerendert, solange der Dialog offen ist
(`SchedulesSlotProps {request, seq, onClose}`); die Verdrahtung in `App.tsx` macht der Koordinator (Paket 160i). Nur
Rechner mit `HostState.features.schedules`.

| Datei | Inhalt |
|---|---|
| `i18n/{en,de}.ts` | Namensraum `schedules` (registriert in `src/web/i18n/dictionaries.ts` und `dictionary.de.ts`) |

Paket 160b ergänzt die Tabelle um Dialog, Formular, Verlauf, Helfer und Playground.
