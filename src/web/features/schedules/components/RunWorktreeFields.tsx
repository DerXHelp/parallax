import { useId } from 'react';
import type { HostId } from '@shared/common';
import type { PathRules } from '@shared/paths';
import { useRepoWorktrees } from '@web/shell/new-session/use-repo-worktrees';
import { Checkbox } from '@web/ui/checkbox';
import { Label } from '@web/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@web/ui/select';
import { useScheduleT } from '../i18n-lazy';
import type { RhythmKind } from '../lib/form';
import { useBaseBranches } from '../lib/use-form-data';

/** Select value of "Current branch" (a colon is never part of a branch name). */
const CURRENT_BRANCH = ':current';

/**
 * "Every run in a new worktree" (WP-160 §4.2): only for a folder inside a git repository
 * (`worktree.list` on the plan's computer, with `HostState.features.git`) – or while it is switched on
 * (an edited plan whose folder is no repository any more can switch it off; the server refuses it
 * with NOT_A_GIT_REPO). The base branch: the current one (default) or one of the repository's
 * branches. Hints: local project rules do not reach the new worktree; worktrees are not removed
 * automatically (interval plans). WP-161: `byCwd` – the computer lists the repository's branches itself
 * (`git.branches {cwd}`, `features.schedulesV2`).
 */
export function RunWorktreeFields({
  hostId,
  cwd,
  enabled,
  rules,
  on,
  baseRef,
  kind,
  invalidBase,
  byCwd,
  disabled,
  onChange,
}: {
  hostId: HostId;
  /** The folder of the form, trimmed. */
  cwd: string;
  /** The computer has the git service, is online and the folder is a valid absolute path. */
  enabled: boolean;
  rules: PathRules;
  on: boolean;
  baseRef: string;
  kind: RhythmKind;
  invalidBase: boolean;
  /** WP-161: the computer has `features.schedulesV2` (`git.branches {cwd}`). */
  byCwd: boolean;
  disabled: boolean;
  onChange: (patch: { worktree?: boolean; baseRef?: string }) => void;
}) {
  const t = useScheduleT();
  const ids = { box: useId(), hint: useId(), base: useId(), baseHint: useId() };
  const lookup = useRepoWorktrees(hostId, cwd, enabled);
  const repo = lookup.status === 'repo' ? lookup : null;
  const branches = useBaseBranches(hostId, repo?.repoRoot ?? null, repo?.worktrees ?? [], rules, byCwd);
  if (repo === null && !on) return null;
  const current = repo?.worktrees.find((worktree) => worktree.main)?.branch ?? null;
  const base = baseRef.trim();
  const choices = base !== '' && !branches.includes(base) ? [...branches, base] : branches;
  return (
    <div data-slot="schedule-worktree" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex items-start gap-2">
        <Checkbox
          id={ids.box}
          checked={on}
          disabled={disabled}
          aria-describedby={ids.hint}
          onCheckedChange={(checked) => {
            onChange({ worktree: checked === true });
          }}
          className="mt-0.5"
        />
        <div className="grid min-w-0 gap-0.5">
          <Label htmlFor={ids.box} className="font-normal">
            {t('form.worktree')}
          </Label>
          <p id={ids.hint} className="text-muted-foreground text-2xs">
            {t('form.worktreeHint')}
          </p>
        </div>
      </div>
      {on ? (
        <div className="border-border ml-5 grid grid-cols-[minmax(0,1fr)] gap-1 border-l pl-3">
          <Label htmlFor={ids.base}>{t('form.base')}</Label>
          <Select
            value={base === '' ? CURRENT_BRANCH : base}
            disabled={disabled}
            onValueChange={(value) => {
              onChange({ baseRef: value === CURRENT_BRANCH ? '' : value });
            }}
          >
            <SelectTrigger
              id={ids.base}
              data-action="schedule-base"
              aria-invalid={invalidBase ? true : undefined}
              aria-describedby={invalidBase || kind === 'interval' ? ids.baseHint : undefined}
              className="w-full max-w-72 justify-between font-mono text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={CURRENT_BRANCH}>
                {current === null ? t('form.baseCurrent') : t('form.baseCurrentNamed', { branch: current })}
              </SelectItem>
              {choices.map((branch) => (
                <SelectItem key={branch} value={branch} className="font-mono text-xs">
                  {branch}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {invalidBase ? (
            <p id={ids.baseHint} role="alert" className="text-destructive text-2xs">
              {t('form.issues.base')}
            </p>
          ) : kind === 'interval' ? (
            <p
              id={ids.baseHint}
              data-slot="schedule-worktree-cleanup"
              className="text-muted-foreground text-2xs"
            >
              {t('form.worktreeCleanup')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
