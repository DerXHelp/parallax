# src/web/notifications – Benachrichtigungen (WP-20b, Töne WP-38)

Der Server wählt je Ereignis genau ein Fenster und den Kanal (`notify{delivery: 'in_app' | 'system'}`,
`src/server/sessions/notifier.ts`) und wendet dabei die Einstellungen an (ADR-109: „Nicht stören“,
Toast je Ereignis, Fokus-Regel `focusedElsewhere`, Fertig-Schwelle). Dieses Fenster zeigt die
Benachrichtigung genau einmal – als In-App-Hinweis über die Notices-API (`state/notices.ts`, Region
des `NotificationCenter`) oder als Web Notification (unter Windows als Chromes eigenes Popup – der Launcher
startet das Profil mit `--disable-features=SystemNotifications`, weil der Klick auf Chromes Windows-Toast im normalen
Profil ohne Anmeldung landete, ADR-297; unter Linux über den Desktop) –
und spielt den Ton. Präsenz (Fokus, Sichtbarkeit, angezeigte Session, Tippen und ob dieses Fenster
Web Notifications zeigen darf – `systemNotifications`) meldet `state/presence.ts` +
`state/connection.ts`.

| Datei | Inhalt |
|---|---|
| `channel.ts` | `chooseDeliveryChannel({ delivery, focused, visible, permission, focusedElsewhere, osAllowed })` (rein): folgt dem Server und korrigiert nur veraltete Präsenz – `system` an ein Fenster im Blick → `in_app` (außer `focusedElsewhere: 'system'`), `in_app` an ein Fenster im Hintergrund → `system`, wenn OS-Benachrichtigungen erlaubt sind (nie gegen „Nicht stören“); ohne Berechtigung oder ohne `osAllowed` (Filter dieses Rechners, WP-81) `in_app` |
| `system.ts` | `SystemNotifier` (`permission`, `requestPermission`, `show({ title, body, tag, silent?, onClick, onClose? })`), `browserNotifier`, `getSystemNotifier`/`setSystemNotifier` (Tests) |
| `sounds.ts` | Töne (ADR-109): `SOUNDS` (fünf synthetisierte Klänge, Oszillator + Hüllkurve, ≤ 600 ms), `playSound(id, volume)` → `'played' \| 'locked' \| 'unsupported'`, `unlockAudio()`, `installAudioUnlock(window)` (erstes `pointerdown`/`keydown`), `audioState()`, `subscribeAudioUnlock`, `primeAudio()` (dieselbe Frage wie der erste Ton, ohne zu spielen; WP-145), `SoundPlayer` (`state`, `play`, `onUnlock`, optional `prime`, `unlock`)/`webAudioPlayer`, `resetAudio()` (Tests) |
| `delivery.ts` | `startNotificationDelivery({ store?, notifier?, focusWindow?, sounds?, now? })` → Stop-Funktion; `IN_APP_NOTIFICATION_MS` (10 s), `noticeIdOf(id)`, `SOUNDS_LOCKED_NOTICE_ID`; WP-145: `KIND_RANK`, `SOUND_GATHER_MS`, `SOUND_QUIET_MS`, `POPUP_SLOTS`, `POPUP_LIFETIME_MS` |
| `schedule-texts.ts` | WP-160 (ADR-316): Text einer Meldung `notify.schedule` – `scheduleNoticeContent(notice, now)` (verpasst für einen bzw. mehrere Pläne, ausgelassen mit Grund und Zeit, gescheitert), `scheduleNoticeTime` (heute nur die Uhrzeit, sonst Datum und Uhrzeit, Zone des Fensters). `delivery.ts` zeigt jede Meldung aus `ClientState.scheduleNotices` einmal: Ton, Toast-Schalter und Rang der Art `error`, Hinweis mit Aktion „Pläne öffnen“ (Anfrage `schedules`), Web Notification mit Tag `schedule:<hostId>:<id>`; nie zurückgenommen |
| `permission.ts` | `useNotificationPermission`, `requestNotificationPermission` (nur aus einem Klick; meldet das Ergebnis sofort als Präsenz), `useNotificationHintDismissed`, `dismissNotificationHint` (localStorage `parallax.notifications.permissionHint`) |
| `testing.ts` | nur Tests: `FakeAudioContext` (zeichnet den Web-Audio-Graphen auf; `initialState` `running`/`suspended`, `resumable`, `resumeCalls` – Browser mit und ohne Autoplay-Sperre) |

Regeln:
- Jede Server-Benachrichtigung wird einmal ausgeliefert (Notice-ID `notify:<id>`, Toast-`tag` =
  `sessionKey`); `notify.clear` zieht Hinweis und Toast zurück; das Anzeigen einer Session
  (Auswahl, „Session anzeigen“, Klick auf den Toast) erledigt ihre Benachrichtigungen.
- Ton bei jeder Benachrichtigung an dieses Fenster (`in_app` und `system`), wenn
  `events[kind].sound` und nicht „Nicht stören“, mit `soundId` und `volume` der Einstellungen
  **dieses Rechners**. Eigene Web Notifications sind dann `silent` (ebenso ohne Ton für das Ereignis); nur wenn
  der Ton gewünscht, aber gesperrt oder Web Audio nicht verfügbar ist, darf der Browser klingen.
- **Viele auf einmal (WP-145, ADR-298):** Tonwünsche innerhalb von 120 ms ergeben einen Ton, den wichtigsten
  (`KIND_RANK`: Freigabe/Frage/Plan vor Fehler/Limit vor Fertig/Nachricht); danach spielt 1,5 s lang nur ein
  wichtigerer. Vor dem `silent`-Wert des Popups fragt `SoundPlayer.prime` den Browser (der Ton kommt erst nach dem
  Sammeln). Chrome zeigt höchstens drei Popups (die übrigen warten nach Alter); sind drei offen (kein `close`, jünger
  als 25 s), schließt das Fenster vor einem neuen die unwichtigsten darunter, die ältesten zuerst – nie gleich- oder
  höherrangige. Die Benachrichtigung selbst bleibt.
- **Sessions anderer Rechner (WP-81, ADR-211):** Es gelten immer die Einstellungen dieses Rechners
  (`selectSettings(state, LOCAL_HOST_ID)`, nicht die des Rechners der Session): Ton, Lautstärke, „Nicht stören“, Toast je
  Ereignis, `focusedElsewhere`. „Nicht stören“ hier macht aus einer `system`-Meldung eines anderen Rechners
  den In-App-Hinweis ohne Ton. Klick und Auswahl laufen über den `sessionKey` (`<hostId>:<entryId>`). Den
  nativen Toast für freigegebene Sessions zeigt der steuernde Server (`src/server/hosts/relayToasts.ts`).
- Autoplay: Töne sind bis zur ersten Interaktion im Fenster gesperrt – außer der Browser erlaubt
  Audio ohne Geste (WP41-01): Der erste Ton davor fragt den Browser **einmal** je Fensterlauf –
  `navigator.getAutoplayPolicy('audiocontext')`, wo vorhanden (ohne Kontext, auch schon in
  `installAudioUnlock`), sonst über einen neuen `AudioContext` (`running` sofort – so meldet ihn
  Chromium im Launcher-Fenster mit `--autoplay-policy=no-user-gesture-required`, ADR-120 – oder nach
  `resume()` mit 500-ms-Timeout). Erlaubt → entsperrt (Unlock-Listener benachrichtigt, noch vor dem
  ersten `await`, damit der `silent`-Wert der eigenen Web Notification stimmt) und der Ton spielt;
  sonst `locked`, der suspendierte Kontext bleibt für die Töne nach der ersten Interaktion. In
  normalen Browsern kann diese Probe eine Konsolen-**Warnung** „AudioContext was not allowed to
  start“ erzeugen (kein Fehler; nur wenn vor der ersten Interaktion ein Ton fällig wird). Der
  `AudioContext` entsteht erst beim ersten Ton und wird in Pausen suspendiert. Ein gesperrter Ton zeigt einmal je
  Fensterlauf den Hinweis „Töne aktivieren“ (`preferences.sounds.locked`, bleibt bis zur
  Interaktion, die ihn auch schließt) mit gleichnamigem Knopf (`ClientNotice.action`,
  `navigation.notices.enableSounds`, ruft `SoundPlayer.unlock` – ADR-126, R4W-05). Seit ADR-120 nur
  noch Rückfall für Fenster, die nicht der Launcher geöffnet hat. Vorhören (Einstellungsseite) ruft
  `unlockAudio()` im Klick.
- Toast-Klick: `window.focus()`, Session wählen (`#session=…`), Toast schließen.
- Berechtigung nur auf Klick: Hinweis-Banner „Benachrichtigungen aktivieren“ (`ShellBanners`) bzw.
  Eintrag im Einstellungsmenü, solange sie `default` ist. Ohne Berechtigung bleibt alles in-app.
- WP22-03/-15 (ADR-082): Im Chrome-App-Fenster kann Chrome die Berechtigungsanfrage nicht anzeigen
  (Chip in der fehlenden Adressleiste) – der Launcher erlaubt den eigenen Origin deshalb vorab im
  eigenen Profil. Darf ein Fenster trotzdem keine Web Notifications zeigen oder ist gar kein
  Fenster offen, zeigt der **Server** einen nativen Windows-Toast (Absender „Parallax“,
  `src/server/lib/toast.ts`, stumm ohne Ton für das Ereignis und – ADR-122 – auch dann, wenn ein
  Fenster dieselbe Meldung bekommt und den Ton selbst spielt); das Fenster behält seinen
  In-App-Hinweis. Solange der Server native Toasts kann (`HostState.nativeNotifications`), entfällt
  das Banner. Ein Klick auf den nativen Toast öffnet die Session nur mit
  `settings.notifications.openOnClick` (Protokoll-Handler `parallax:`, ADR-109).
- Gestartet von `bootApp()` (App) bzw. in `main.tsx` für den Playground; Texte
  `shell.notifications.*` (`src/web/i18n`) und `preferences.sounds.*`.
