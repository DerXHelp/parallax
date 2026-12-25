# scripts/linux – Linux-Testumgebung (WP-100 E8, WP-101)

Docker-Image mit Ubuntu, offiziellem Node 26, pnpm, git und Google Chrome, um die Linux-Pfade von Parallax unter
Windows zu prüfen. Nie Teil eines Releases. Owner: Koordinator.

| Datei | Inhalt |
| --- | --- |
| `run.sh` | Führt einen Befehl gegen den Arbeitsstand (versionierte und neue, nicht ignorierte Dateien) im Image aus: kopiert den Baum in den Container, `pnpm install --frozen-lockfile` mit dem Store im Volume `parallax-pnpm-store`, dann der Befehl. Grenzen `--cpus 2 --memory 6g` (änderbar). Läufe warten aufeinander (Sperrordner `parallax-linux-run.lock` im Temp-Ordner, gemeinsam für alle Worktrees und Agenten; ADR-154) |
| `image.sh` | Baut das Image mit der pnpm-Version aus `packageManager` in `package.json` (einzige Quelle, WP-167); alle Argumente gehen an `docker build`. Direkt mit `docker build` bricht der Bau ohne `PNPM_VERSION` ab |
| `Dockerfile` | Stufe `common` (Ubuntu `UBUNTU`, Node `NODE_VERSION` mit SHA-256-Prüfung, pnpm `PNPM_VERSION`, Chrome per `CHROME=1`, Benutzer `ubuntu`), Stufe `systemd` (systemd als PID 1, für Spikes und den CI-Job `systemd-creds`), Standard-Stufe `base` (als `ubuntu`) |
| `creds-check.ts` | WP-157: Schlüsselspeicher des Server-Modus gegen das echte `systemd-creds --user` (verfügbar, Hin- und Rückweg je Zweck, Bindung an den Zweck, Auswahl `systemd_creds` im Modus `auto`, Identität schreiben und neu laden). Läuft im CI-Job `systemd-creds` (26.04, systemd als PID 1, Benutzer `ubuntu`); lokal nicht, Docker Desktop hat kein cgroup v2 |

## Bauen (Git Bash)
```bash
bash scripts/linux/image.sh -t parallax-linux:24.04 --build-arg UBUNTU=24.04
bash scripts/linux/image.sh -t parallax-linux:26.04 --build-arg UBUNTU=26.04
bash scripts/linux/image.sh -t parallax-linux:24.04-systemd --target systemd --build-arg UBUNTU=24.04
```
Ohne Chrome (schneller, für Spikes): `--build-arg CHROME=0`.

## Laufen lassen (Ressourcenregel ADR-154)
- Jeder Container mit Grenzen: `--cpus=4 --memory=8g` für Spikes, für schwere Läufe (`pnpm check`, `e2e`) höchstens
  die Hälfte der CPUs. Ein schwerer Lauf zur Zeit – auch nicht parallel zu einem schweren Lauf unter Windows.
- Immer `--rm` und `--init` (sonst bleiben verwaiste Prozesse Zombies unter PID 1); Container nach dem Lauf beenden
  (`docker ps` leer).
- Die Windows-`node_modules` nie einbinden: Der Container braucht eigene mit Linux-Binaries (Volume).
- Das systemd-Image braucht `--privileged --cgroupns=host` und läuft im Hintergrund (`-d`); danach `docker rm -f`.

```powershell
docker run --rm -it --init --cpus=4 --memory=8g parallax-linux:24.04 bash
```

Gezielte Tests aus Git Bash (Repo-Wurzel oder Worktree; ~30 s mit gefülltem Store):
```bash
bash scripts/linux/run.sh -- pnpm exec vitest run src/server/lib
bash scripts/linux/run.sh --cpus 4 --memory 8g -- pnpm exec vitest run   # voller Lauf: nur einer zur Zeit
```
