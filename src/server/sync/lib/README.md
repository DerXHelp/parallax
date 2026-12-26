# src/server/sync/lib – Helfer des Sync-Protokolls (WP-167)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `payload.ts` | `jsonBytes`, `exceedsBytes`, `newestWithin`, `rangeWithin` | Größen in UTF-8-Bytes: das WebSocket-Limit (`LIMITS.wsMaxPayloadBytes`) zählt Bytes, nicht Zeichen; Kürzen von Item-Listen auf ein Budget (Snapshot, `transcript.loadEarlier`, `transcript.loadAround`) |

Tests liegen daneben.
