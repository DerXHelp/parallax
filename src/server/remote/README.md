# src/server/remote – Fernzugang des freigebenden Rechners (Mehrere Rechner)

Normativ: `docs/wp/WP-76.md` §B (Listener, Kopplung, Verbindungsbeweis, Aufheben; Ablauf, Klon-Erkennung und Missbrauch
§B.15, WP-121), Plan `docs/wp/WP-75.md` §4.2;
Umsetzung, Abweichungen und Verdrahtung `docs/wp/WP-78a.md`. Der Listener ist die einzige Stelle, die nicht nur auf
`127.0.0.1` lauscht (ADR-205); ab Werk zu.

| Datei | Inhalt | Owner |
| --- | --- | --- |
| `ports.ts` | `RemoteAccessService`, `RemoteHubAttach`, `PeerStore`, `RemoteEventLog`, `ConnectionOrigin` | Koordinator (eingefroren) |
| `service.ts` | `createRemoteAccessService` – Prüfungen, Listener, Kopplungsfenster, Kopplung, `remoteAccess.*`, `state()`, Generation | WP-78a |
| `listener.ts` | `net.Server` (Grenzen vor TLS) → `tls.Server` ohne Port; Klassifizierung in `secureConnection`, Verbindungsbeweis, Socket-Listen | WP-78a |
| `peerHttp.ts` | Fastify ohne `listen` für den gekoppelten Rechner: Allowlist, Health, `DELETE peer/self`, WebSocket → Hub, `registerContent` | WP-78a |
| `pairingHttp.ts` | `http.Server` ohne Port nur für `POST /remote/v1/pair` (Header/Body 4 KiB, 15 s, eine Anfrage je Socket) | WP-78a |
| `pairing.ts` | Prüfung einer Kopplung (§B.7 Schritte 6–7) | WP-78a |
| `pairingWindow.ts` | Kopplungsfenster: Code (16 Byte), 10 min, 3 Fehlversuche, einmalig | WP-78a |
| `peerStore.ts` | `remote/peer.json`: die eine Kopplung, aufgehobene Pins (strikt, ohne `.bak`) | WP-78a |
| `eventLog.ts` | `remote/events.json`: Verbindungsprotokoll (zusammengefasst je Adresse+Art und Minute, Ringpuffer) | WP-78a |
| `securityStore.ts` | `remote/security.json` (strikt, dauerhaft, ohne `.bak`): Sicherheitsereignisse (500, 180 Tage), Kennungen der Kopplung und aufgehobener Kopplungen, Adressen, Hinweise | WP-121 |
| `instances.ts` | Aufnahme einer Kennung: Ablösung, Plätze, „erst gespeichert, dann wirksam“ | WP-121 |
| `checks.ts` | Prüfungen `port`, `keys`, `keystore`, `tls`, `addresses` – ohne Firewall und ohne Kindprozess (ADR-228) | WP-78a |
| `preflight.ts` | Teil „Several computers“ von `pnpm preflight`: Rolle nur lesen, TLS, DPAPI, bei „Freigeben“ Port/Adressen, Firewall nur als Hinweis | Koordinator (WP-82) |
| `hubSocket.ts` | `GuardedHubSocket`: WebSocket für den Hub, verwirft alles nach einem Generationswechsel | WP-78a |
| `headers.ts`, `addresses.ts`, `limits.ts` | Browser-/Versions-Header, Adressen und Namen, Grenzen (§B.10) und Zähler | WP-78a |
| `testKit.ts` | Test-Helfer (Dienst auf `127.0.0.1:0`, Fake-Hub, Kopplung und Agent) – nur für Tests | WP-78a |
| `peerTerminal.ts` | Terminal für den gekoppelten Rechner (E3, §B.13): privates Fastify mit `registerTerminalRoute` hinter `REMOTE_PATHS.terminalWs` | WP-107 |
| `src/server/http/content.ts` | Blob/Datei/Anhänge über `registerContent` | WP-78b |

Reihenfolge der Aufnahme in `peerHttp.ts` (§B.15.5): aktuell → Browser-Header → `DELETE peer/self` → Version → Kennung →
Kontakt → Wirkung. Aufheben wirkt synchron im Speicher (§B.15.0 Nr. 3); nur die Dateiarbeit läuft danach. Missbrauch hebt auf und
ruft `stopWork` (Not-Aus der Engine); anonyme Versuche löschen nie etwas.

Regeln: Code und Fenster nie in `HostState`, Ops oder Logs; vor jeder Wirkung `isCurrentConnection()` (Generation);
Tests binden nur `127.0.0.1` mit Port 0.
