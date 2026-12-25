# src/server/git – Git-Dienst (Ausbau 1)

Git-Befehle der Sessions und Worktrees (`docs/wp/WP-110.md` §3.1–3.5; ADR-250, ADR-252, ADR-253).
Angelegt als Gerüst in WP-110, gefüllt von WP-111 (`docs/wp/WP-111.md`).

| Datei | Inhalt | Owner |
| --- | --- | --- |
| `runner.ts` | `createGitRunner()` – der einzige Weg zu `git`: absoluter Pfad (`resolveExecutable` auf dem PATH der Session), `runFile` mit Argument-Array, gehärtete Lesezugriffe, Zeit- und Ausgabegrenzen, Fehler `GIT_NOT_FOUND`/`CWD_NOT_FOUND` (Ordner verschwunden)/`NOT_A_GIT_REPO`/`GIT_FAILED` | WP-111 |
| `parse.ts` | Reine Parser der `-z`-Ausgaben (Status v2, Raw/Numstat, Worktree-Liste, Patch, Push-Fehlergrund; WP-151 Branch-Liste von `for-each-ref`), Host-Schreibweise der Ordner | WP-111, WP-151 |
| `context.ts`, `status.ts`, `diff.ts`, `write.ts`, `worktrees.ts`, `worktreeInclude.ts` | WP-167, Teile von `repo.ts`: `GitContext` und Grundabfragen; Status und Branches lesen; Diffs; Commit, Branches, Push; Worktrees; `.worktreeinclude` | WP-111 |
| `repo.ts` | Sammelt die Exporte der Teile (WP-167): Operationen auf einem Repository: Status, Diffs (Bereiche, Untracked als hinzugefügt), Commit, Branches (WP-151: `listBranches`, neueste zuerst, höchstens `LIMITS.gitBranchesMax`, ausgecheckt in einem anderen Worktree; braucht git ≥ 2.23), Push, Worktrees, `info/exclude`, `.worktreeinclude` | WP-111, WP-151 |
| `commands.ts` | `createGitCommands(deps)` – Host-Befehle `git.status`, `git.diff`, `git.fileDiff`, `git.commit`, `git.branchCreate`, `git.branchSwitch`, `git.branches` (WP-151; WP-161 auch `{cwd}` ohne Session für das Plan-Formular – Pfadprüfung und Host-Umgebung wie `worktree.list`), `git.push`, `worktree.list`, `worktree.inspect`, `worktree.remove`; `sessionDiffBase` (ADR-253). Ohne `deps` (Gerüst in `compose.ts`) `NOT_IMPLEMENTED` | WP-110 (Gerüst), WP-111, WP-151, WP-161b |
| `testRepo.ts` | Nur Tests: echte Repositories unter dem Test-Home, git ohne globale/System-Konfiguration | WP-111 |

Regeln (ADR-252): `git` nur als absoluter Pfad, jeder Aufruf über `runFile` mit Argument-Array, Pfade nach `--`,
`GIT_TERMINAL_PROMPT=0`, `LANGUAGE=en`, ohne `GIT_DIR`/`GIT_WORK_TREE`/…; lesende Aufrufe mit
`-c core.fsmonitor=false` und `GIT_OPTIONAL_LOCKS=0`; Zeitgrenzen 10 s (lesen) bzw. 120 s (schreiben), Ausgabegrenzen
und `LIMITS` (`gitPatchBytes`, `gitFilesMax`). Ausgaben von git werden nie protokolliert, Meldungen in Fehlern ohne
Zugangsdaten.

Regeln (WP-167):
- **Commit mit `paths`** nimmt genau diese Dateien: Der Server liest vorher den Status (`planCommit`) – vollständig
  vorgemerkte Dateien (`git rm`, `git mv`) gehen nicht erneut durch `git add`, zu einer Umbenennung kommt der alte Pfad
  dazu. Pfade laufen über stdin (`--pathspec-from-file=-`, git ≥ 2.26). Einen offenen Merge schließt nur ein Commit aller
  geänderten Dateien ab (git lehnt einen Teil-Commit ab).
- **Ordner hinter einer Junction oder einem Link** sind als `cwd` erlaubt (`isFolder`, nie zu einem abgelehnten Pfad);
  nur vor dem Entfernen eines Worktrees zählt ein Link nicht als Ordner.

Verdrahtung: Die Session-Engine leitet die Befehle selbst hierher (`sessions/commands.ts` →
`sessions/worktrees.ts` `engineGitCommands`, mit Einträgen, Umgebung und Session-Dateien). Der Aufruf ohne `deps` in
`app/compose.ts` ist unerreichbar und entfällt in WP-117.
