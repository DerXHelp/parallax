import { ArrowUpIcon, GitCommitHorizontalIcon } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { LIMITS } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { GitStatus } from '@shared/model';
import { useI18n } from '@web/i18n';
import { errorPayloadOf } from '@web/state/connection';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { Label } from '@web/ui/label';
import { Textarea } from '@web/ui/textarea';
import { commitPaths, type CommitOffer } from '../lib/commit';
import { commitChanges, pushBranch } from '../state/git';
import {
  clearSelection,
  commitMessageDone,
  setCommitMessage,
  setSelection,
  useChangesView,
} from '../state/view';
import { BranchMenu } from './BranchMenu';
import { shortSha } from './ChangesHeader';

/**
 * Git bar of the tab "Changes" (WP-113, F4): branch menu and "Push" with the number of commits ahead
 * (`GitActions`), the commit field with "Commit all" or "Commit selected" (`CommitBox`; WP-167: always the
 * listed or picked files, locked while a picked file is gone from the list). Results and
 * errors go to the panel (`onDone`/`onError`), which refreshes after every action.
 */

export interface GitActionResult {
  onDone: (message: string) => void;
  onError: (title: string, error: ErrorPayload) => void;
}

export function GitActions({
  sessionKey,
  status,
  onDone,
  onError,
}: { sessionKey: string; status: GitStatus | null } & GitActionResult) {
  const { t } = useI18n();
  const [pushing, setPushing] = useState(false);
  const repo = status?.isRepo === true;
  const onBranch = repo && status.branch !== null;
  const ahead = status?.ahead ?? 0;
  // Without an upstream, Push sets it on `pushRemote` (`-u <remote> <branch>`) – impossible without a
  // remote; with an upstream, only when there is something to push.
  const canPush = onBranch && !pushing && (status.upstream === null ? status.pushRemote !== null : ahead > 0);
  const title = !onBranch
    ? t('changes.push.detached')
    : status.upstream !== null
      ? t('changes.push.title', { upstream: status.upstream })
      : status.pushRemote === null
        ? t('changes.push.noRemote')
        : t('changes.push.titleNew', { remote: status.pushRemote });
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2" data-slot="changes-git-actions">
      <BranchMenu sessionKey={sessionKey} disabled={!repo} onDone={onDone} />
      <Button
        variant="outline"
        size="sm"
        data-action="git-push"
        title={title}
        disabled={!canPush}
        onClick={() => {
          setPushing(true);
          pushBranch(sessionKey).then(
            () => {
              setPushing(false);
              onDone(t('changes.push.done'));
            },
            (failure: unknown) => {
              setPushing(false);
              onError(t('changes.push.error'), errorPayloadOf(failure));
            },
          );
        }}
      >
        <ArrowUpIcon aria-hidden />
        {t('changes.push.button')}
        {ahead > 0 ? (
          <Badge variant="secondary" className="px-1 tabular-nums" data-slot="push-ahead">
            <span aria-hidden>{ahead}</span>
            <span className="sr-only">{t('changes.push.ahead', { count: ahead })}</span>
          </Badge>
        ) : null}
      </Button>
    </div>
  );
}

export function CommitBox({
  sessionKey,
  status,
  offer,
  onDone,
  onError,
}: {
  sessionKey: string;
  status: GitStatus;
  /** The listed and picked files (`lib/commit.ts`). */
  offer: CommitOffer;
} & GitActionResult) {
  const { t } = useI18n();
  const id = useId();
  const { message } = useChangesView(sessionKey);
  const field = useRef<HTMLTextAreaElement>(null);
  const [committing, setCommitting] = useState(false);
  const listed = offer.files.length;
  const picked = offer.selected.length;
  const nothing = listed === 0;
  // A picked file is gone: never fall back to "all" or commit less than picked without a word.
  const locked = offer.lost > 0;
  const canCommit = message.trim() !== '' && !committing && !nothing && !locked;
  const label = nothing
    ? t('changes.commit.nothing')
    : picked > 0
      ? t('changes.commit.selected', { count: picked })
      : t(offer.hidden > 0 || offer.partial ? 'changes.commit.shown' : 'changes.commit.all', {
          count: listed,
        });

  const commit = () => {
    if (!canCommit) return;
    setCommitting(true);
    const paths = commitPaths(picked > 0 ? offer.selected : offer.files, status.files);
    commitChanges(sessionKey, message.trim(), paths).then(
      (sha) => {
        setCommitting(false);
        commitMessageDone(sessionKey, message);
        clearSelection(sessionKey);
        onDone(t('changes.commit.done', { sha: shortSha(sha) }));
      },
      (failure: unknown) => {
        setCommitting(false);
        onError(t('changes.commit.error'), errorPayloadOf(failure));
      },
    );
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commit();
    }
  };

  const choose = (selected: readonly string[]) => {
    setSelection(sessionKey, selected);
    field.current?.focus();
  };

  return (
    <div className="grid gap-1.5 px-3 py-2" data-slot="changes-commit">
      <Label htmlFor={id} className="sr-only">
        {t('changes.commit.label')}
      </Label>
      <Textarea
        ref={field}
        id={id}
        value={message}
        maxLength={LIMITS.gitCommitMessageChars}
        placeholder={t('changes.commit.placeholder')}
        disabled={!status.isRepo}
        className="max-h-32 min-h-8 font-mono text-xs"
        onChange={(event) => {
          setCommitMessage(sessionKey, event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      {locked ? (
        <div role="alert" data-slot="changes-selection-lost" className="grid gap-1.5 text-xs">
          <p className="text-warning">{t('changes.commit.lost', { count: offer.lost })}</p>
          <div className="flex flex-wrap justify-end gap-1.5">
            {picked > 0 ? (
              <Button
                variant="outline"
                size="sm"
                data-action="keep-selection"
                onClick={() => {
                  choose(offer.selected.map((file) => file.path));
                }}
              >
                {t('changes.commit.keepRest', { count: picked })}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              data-action="take-all"
              onClick={() => {
                choose([]);
              }}
            >
              {nothing ? t('changes.commit.clearSelection') : t('changes.commit.takeAll', { count: listed })}
            </Button>
          </div>
        </div>
      ) : null}
      {offer.partial && picked === 0 && !nothing && !locked ? (
        <p data-slot="changes-commit-partial" className="text-warning text-xs">
          {t('changes.commit.partial')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {picked > 0 && !locked ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              choose([]);
            }}
          >
            {t('changes.commit.clearSelection')}
          </Button>
        ) : null}
        <Button size="sm" data-action="git-commit" disabled={!canCommit} onClick={commit}>
          <GitCommitHorizontalIcon aria-hidden />
          {label}
        </Button>
      </div>
    </div>
  );
}
