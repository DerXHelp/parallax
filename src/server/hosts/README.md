# src/server/hosts – Rechnerliste und Vermittler des steuernden Rechners (Mehrere Rechner)

Normativ: `docs/wp/WP-76.md` §B.6–B.9 und §B.15 (WP-122), Plan `docs/wp/WP-75.md` §4.3. Der Browser spricht nur mit diesem Server; der
Vermittler reicht Fenster-Verbindungen und Inhalte über gepinnte mTLS-Verbindungen an die anderen Rechner weiter.

| Datei | Inhalt | Owner |
| --- | --- | --- |
| `ports.ts` | `HostsService`, `HostForwarder`, `RelayEvents`, `HostForwarderError` | Koordinator (eingefroren) |
| `service.ts` | `createHostsService(options) → Hosts` (Port + `prepare`, `close`, `windowCount`), `HOSTS_COMMANDS` | WP-79 |
| `link.ts` | `HostLink` je Rechner (Wächter, Fenster, Anfragen, `DELETE peer/self`), `upstreamRequest`, `HOSTS_TIMING`, `HOST_LIMITS` | WP-79 |
| `store.ts` | `createHostsStore` – `hosts.json` (strikt, atomar, Quarantäne, Sperre bei neuerer Version) | WP-79 |
| `securityStore.ts` | `createHostsSecurityStore` – `hosts-security.json` (strikt, dauerhaft, ohne `.bak`): je Kopplung (eigener Pin) die eigenen Kennungen und der Hinweis; offene Entfernungen | WP-122 |
| `instances.ts` | die Kennung dieses Prozesses je Kopplung: `s` nur im Speicher, `c = SHA-384(s)` | WP-122 |
| `removals.ts` | `PendingRemovals` – Entfernen nachholen und Kopien melden: nur `DELETE peer/self`, mit Backoff | WP-122 |
| `naming.ts` | `slugify`, `uniqueHostId`, `pickColor` | WP-79 |
| `failures.ts` | `connectionFailure` – `PinnedConnectionError` → `HOST_UNREACHABLE {reason}` bzw. abgelehnter Schlüssel | WP-79 |
| `windows.ts` | Schließcodes weitergeleiteter Fenster (`markWindowClosed`, `browserCloseCode`, `forwarderErrorCloseCode`) | WP-79 |
| `relayToasts.ts` | `createRelayToasts(options) → { close, idle }` – nativer Toast des Wächters (`onRelay`) mit Sprache und Filtern dieses Rechners, `relayToastTag`, `RELAY_TOAST_BODY`; WP-164: während des Präsentationsmodus neutral (Titel mit dem Rechnernamen, ohne Session-Titel und Text) | WP-81, WP-164 |
| `testKit.ts` | **nur Tests:** `startSharing` (echter freigebender Rechner mit Hub), `startControl`, `hostCommand`, `rejection` | WP-79 |
| `*.test.ts` | Namen/Fehler, `hosts.json`, Dienst gegen einen echten freigebenden Rechner | WP-79 |

Ablauf, Entscheidungen und Verdrahtung: `docs/wp/WP-79.md`. Die Vermittler-Routen liegen in
`src/server/http/hostRoutes.ts` und `hostSocket.ts` (Option `hosts` von `createApp`). Den Wächter-Toast zeigt
`relayToasts.ts` (WP-81, ADR-211, `docs/wp/WP-81.md`): Texte in der Sprache dieses Rechners, seine Filter („Nicht stören“,
Toast und Ton je Ereignis), Klick über `parallax://session/<hostId>/<entryId>` nur mit `openOnClick` und registriertem
Protokoll-Handler; `notify.clear` entfernt den Toast, ein entfernter Rechner bzw. die verlassene Rolle alle seine Toasts.

- **Rolle `control`:** `activate` lädt die Schlüssel nacheinander im Hintergrund und startet je Rechner einen Wächter;
  `deactivate` beendet alles, die Kopplungen bleiben. `hosts.*` nur bei aktiver Rolle (sonst `REMOTE_ROLE_CONFLICT`).
- **Geheimnisse:** Code, kAuth und private Schlüssel nie in Log, Fehlern, `HostState` oder Ergebnissen; kAuth liegt als
  DPAPI-Chiffrat (`auth:<hostId>`) in `hosts.json`, der Kopplungsschlüssel als Schlüsseldatei `coupling:<hostId>`.
- **Kennung (§B.15.5):** Vor der ersten Verbindung eines Prozesses ist `c` dauerhaft gespeichert, sonst gibt es keine. `health`
  nennt die Kennungen, die B kennt; eine fremde beendet die Verbindungen und wird als `misuse` gemeldet, bis B es bestätigt.
  Fehlt die Datei, gilt einmalig der Stand von B (Warnung, nie Missbrauch); ist sie neuer oder unlesbar, wird nicht verbunden.
- **Entfernen (§B.15.4):** Bestätigt der andere Rechner nicht, steht es als offenes Entfernen **vor** dem Streichen in
  `hosts-security.json`; Ende durch Bestätigung, 3 Abweisungen über 24 h, 90 Tage oder `hosts.dropPending`.
- **Verbindungen (WP-167):** Jede HTTP-Anfrage nimmt einen Platz des `PinnedAgent` (`requestSlot`, höchstens
  `httpSockets` je Rechner, der Rest wartet und ist abbrechbar). `health` und das Entkoppeln laufen über den Agenten der
  WebSockets und warten nie hinter Downloads.
- **`seal()`** beendet jede Verbindung synchron und für immer; die Komposition ruft es unmittelbar vor dem Freigeben der
  Home-Sperre. Ein neuer Prozess dieses Homes kann so nie wie eine Kopie aussehen.
- **Status:** `connecting` → `connected` (Wächter-`hello` mit gleicher Version) bzw. `unreachable` (Backoff),
  `incompatible` und `revoked` warten auf `hosts.reconnect` bzw. neue Kopplung (`hosts.add` mit `replaceHostId`).
