import { CheckIcon, GitBranchIcon } from 'lucide-react';
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { LIMITS } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import { isValidGitRefName, type GitBranch } from '@shared/model';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { errorPayloadOf } from '@web/state/connection';
import { Button } from '@web/ui/button';
import { CommandInput, commandOptionId, handleCommandKey } from '@web/ui/command-list';
import { Label } from '@web/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { Spinner } from '@web/ui/spinner';
import { canSwitchTo, filterBranches } from '../lib/branches';
import { createBranch, fetchGitBranches, switchBranch } from '../state/git';
import { GitError } from './GitError';

type BranchList =
  | { state: 'loading' }
  | { state: 'done'; branches: readonly GitBranch[]; truncated: boolean }
  | { state: 'failed'; error: ErrorPayload };

const NO_BRANCHES: readonly GitBranch[] = Object.freeze([]);

/**
 * Branch menu of the git bar (WP-113, F4). WP-151: opening it loads the local branches (`git.branches`,
 * newest commit first); the name field filters them (combobox: arrows, Enter or a click switches –
 * `git.branchSwitch`). The current branch is marked, a branch checked out in another worktree is disabled
 * (its path in the tooltip). A name no branch has goes to "Create and switch", "Create only" or "Switch
 * to it" (`git.branchCreate {switch}` / `git.branchSwitch` – e.g. a remote branch); the name is checked
 * like the server does (`isValidGitRefName`). Errors (the list, BRANCH_EXISTS, a switch with conflicts)
 * stay in the menu; without a list the free name still works.
 */
export function BranchMenu({
  sessionKey,
  disabled,
  onDone,
}: {
  sessionKey: string;
  disabled: boolean;
  /** After a successful action: the message for the panel. */
  onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const inputId = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [list, setList] = useState<BranchList>({ state: 'loading' });
  /** Counts the loads: an answer of an older one is dropped. */
  const loads = useRef(0);
  const branch = name.trim();
  const branches = list.state === 'done' ? list.branches : NO_BRANCHES;
  const shown = useMemo(() => filterBranches(branches, branch), [branches, branch]);
  const exact = branches.find((candidate) => candidate.name === branch) ?? null;
  const valid = branch !== '' && isValidGitRefName(branch);
  const invalid = branch !== '' && !valid;
  // A listed name is switched to from the list; the buttons are for names no branch has.
  const isNew = valid && exact === null;
  const activeIndex = shown.length === 0 ? -1 : Math.min(active, shown.length - 1);

  /** From the user's actions only (opening the menu, "Try again"). */
  const load = () => {
    const token = ++loads.current;
    setList({ state: 'loading' });
    fetchGitBranches(sessionKey).then(
      (result) => {
        if (loads.current === token) {
          setList({ state: 'done', branches: result.branches, truncated: result.truncated });
        }
      },
      (failure: unknown) => {
        if (loads.current === token) setList({ state: 'failed', error: errorPayloadOf(failure) });
      },
    );
  };

  const run = (action: 'createSwitch' | 'create' | 'switch', target: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const request =
      action === 'switch'
        ? switchBranch(sessionKey, target)
        : createBranch(sessionKey, target, action === 'createSwitch');
    request.then(
      () => {
        setBusy(false);
        setOpen(false);
        setName('');
        setActive(-1);
        onDone(
          action === 'create'
            ? t('changes.branch.created', { branch: target })
            : t('changes.branch.switched', { branch: target }),
        );
      },
      (failure: unknown) => {
        setBusy(false);
        setError(errorPayloadOf(failure));
      },
    );
  };

  const choose = (candidate: GitBranch) => {
    if (canSwitchTo(candidate)) run('switch', candidate.name);
  };

  const submit = () => {
    if (exact !== null) choose(exact);
    else if (valid) run('createSwitch', branch);
  };

  let listState: ReactNode = null;
  if (list.state === 'loading') {
    listState = (
      <p role="status" className="text-muted-foreground flex items-center gap-2 px-2 py-1 text-xs">
        <Spinner label={t('changes.branch.loading')} className="size-3" />
        {t('changes.branch.loading')}
      </p>
    );
  } else if (list.state === 'failed') {
    listState = (
      <GitError
        sessionKey={sessionKey}
        title={t('changes.branch.listError')}
        error={list.error}
        actions={
          <Button variant="outline" size="sm" data-action="branch-list-retry" onClick={load}>
            {t('changes.panel.retry')}
          </Button>
        }
      />
    );
  } else if (shown.length === 0) {
    listState = (
      <p className="text-muted-foreground px-2 py-1 text-xs" data-slot="branch-list-empty">
        {branches.length === 0 ? t('changes.branch.empty') : t('changes.branch.noMatch')}
      </p>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) load();
        else {
          setError(null);
          setActive(-1);
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} data-action="branch-menu">
          <GitBranchIcon aria-hidden />
          {t('changes.branch.menu')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-80 gap-2" aria-label={t('changes.branch.title')}>
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Label htmlFor={inputId}>{t('changes.branch.name')}</Label>
          <CommandInput
            id={inputId}
            listId={listId}
            activeIndex={activeIndex}
            count={shown.length}
            autoFocus
            value={name}
            placeholder={t('changes.branch.placeholder')}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${inputId}-invalid` : undefined}
            className="font-mono"
            onChange={(event) => {
              setName(event.target.value);
              setActive(-1);
            }}
            onKeyDown={(event) => {
              const handled = handleCommandKey(event, {
                count: shown.length,
                activeIndex,
                onActiveIndexChange: setActive,
                onSelectActive: () => {
                  const candidate = shown[activeIndex];
                  if (candidate !== undefined) choose(candidate);
                },
              });
              // No active option: Enter switches to the exact name or creates it – also while "Create and
              // switch" (the form's default button) is disabled for a listed name.
              if (!handled && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          {invalid ? (
            <p id={`${inputId}-invalid`} className="text-destructive text-2xs">
              {t('changes.branch.invalid')}
            </p>
          ) : null}
          <div
            id={listId}
            role="listbox"
            aria-label={t('changes.branch.list')}
            aria-busy={list.state === 'loading' || undefined}
            data-slot="branch-list"
            className="grid max-h-56 grid-cols-[minmax(0,1fr)] gap-px overflow-y-auto empty:hidden"
          >
            {shown.map((candidate, index) => {
              const selected = index === activeIndex;
              const allowed = canSwitchTo(candidate);
              const elsewhere = candidate.worktreePath;
              return (
                <div
                  key={candidate.name}
                  id={commandOptionId(listId, index)}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={allowed ? undefined : true}
                  data-branch={candidate.name}
                  data-current={candidate.current ? '' : undefined}
                  data-active={selected ? '' : undefined}
                  title={
                    elsewhere === null ? undefined : t('changes.branch.inWorktreeTitle', { path: elsewhere })
                  }
                  // Keep the focus in the name field.
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onMouseMove={() => {
                    if (!selected) setActive(index);
                  }}
                  onClick={() => {
                    choose(candidate);
                  }}
                  className={cn(
                    'text-ui flex min-w-0 cursor-default items-center gap-2 rounded-sm px-2 py-1 select-none',
                    selected && 'bg-accent text-accent-foreground',
                    !allowed && 'text-muted-foreground',
                  )}
                >
                  {candidate.current ? (
                    <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                  ) : (
                    <span aria-hidden className="size-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono">{candidate.name}</span>
                  {candidate.current ? (
                    <span className="shrink-0 text-2xs">{t('changes.branch.current')}</span>
                  ) : elsewhere === null ? null : (
                    <span className="shrink-0 text-2xs">{t('changes.branch.inWorktree')}</span>
                  )}
                </div>
              );
            })}
          </div>
          {listState}
          {list.state === 'done' && list.truncated ? (
            <p className="text-muted-foreground text-2xs" data-slot="branch-list-truncated">
              {t('changes.branch.truncated', { max: LIMITS.gitBranchesMax })}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <Button type="submit" size="sm" disabled={!isNew || busy} data-action="branch-create-switch">
              {t('changes.branch.createSwitch')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!isNew || busy}
              data-action="branch-create"
              onClick={() => {
                run('create', branch);
              }}
            >
              {t('changes.branch.create')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!isNew || busy}
              data-action="branch-switch"
              onClick={() => {
                run('switch', branch);
              }}
            >
              {t('changes.branch.switch')}
            </Button>
          </div>
        </form>
        {error === null ? null : (
          <GitError sessionKey={sessionKey} title={t('changes.branch.error')} error={error} />
        )}
      </PopoverContent>
    </Popover>
  );
}
