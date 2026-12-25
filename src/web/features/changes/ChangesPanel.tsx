import { useMemo, useRef, useState } from 'react';
import type { ErrorPayload } from '@shared/errors';
import { liveWorktree, type ReviewComment } from '@shared/model';
import { useI18n } from '@web/i18n';
import { useSummarySelector } from '@web/state/hooks';
import { useSessionFeature } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Spinner } from '@web/ui/spinner';
import { BranchLine, ScopeBar } from './components/ChangesHeader';
import { CommentEditor } from './components/CommentEditor';
import { CommentNote } from './components/CommentNote';
import { FileList } from './components/FileList';
import { CommitBox, GitActions } from './components/GitBar';
import { GitError } from './components/GitError';
import { SendBar } from './components/SendBar';
import { commitOffer, NO_OFFER } from './lib/commit';
import { commentLocation } from './lib/feedback';
import { openReviewDraft, useReviewDraft, type ReviewDraft } from './state/draft';
import { useChangesData } from './state/git';
import { useReviewComments } from './state/review';
import { setChangesScope, setOnlySessionFiles, useChangesView } from './state/view';

/**
 * Slot `ChangesPanel` (WP-113; WP-110 §3.4/§3.5, ADR-252…254): the side panel tab "Changes" of a
 * session – branch line, git actions (branch menu, push), compared scope and filter at the top; the
 * changed files with their diffs and review comments in the middle; "Send to Claude (n)" and the
 * commit field at the bottom. Data from the host of the session (another computer's too); only for a
 * host with `HostState.features.git` (the shell hides the tab otherwise).
 */

interface Outcome {
  kind: 'done' | 'error';
  message: string;
  error?: ErrorPayload;
}

/**
 * Comments on files the list does not show (another scope, the filter, or a file without changes now),
 * and the open editor when its place is gone (`orphan`, WP-167).
 */
function OtherComments({
  sessionKey,
  comments,
  draft,
  orphan,
  onClosed,
}: {
  sessionKey: string;
  comments: readonly ReviewComment[];
  draft: ReviewDraft | null;
  orphan: ReviewDraft | null;
  onClosed: () => void;
}) {
  const { t } = useI18n();
  if (comments.length === 0 && orphan === null) return null;
  return (
    <section data-slot="changes-other-comments" aria-label={t('changes.comments.others')} className="py-2">
      <h3 className="text-muted-foreground px-3 text-2xs font-medium">{t('changes.comments.others')}</h3>
      {comments.map((comment) =>
        draft?.target.kind === 'edit' && draft.target.commentId === comment.id ? (
          <CommentEditor
            key={comment.id}
            sessionKey={sessionKey}
            draft={draft}
            comment={comment}
            location={commentLocation(comment)}
            onClosed={onClosed}
          />
        ) : (
          <CommentNote
            key={comment.id}
            sessionKey={sessionKey}
            comment={comment}
            state={comment.state}
            location={commentLocation(comment)}
            showQuote
            onEdit={() => {
              openReviewDraft(
                sessionKey,
                { kind: 'edit', path: comment.path, commentId: comment.id },
                comment.text,
              );
            }}
          />
        ),
      )}
      {orphan === null ? null : (
        <CommentEditor
          key="orphan"
          sessionKey={sessionKey}
          draft={orphan}
          comment={null}
          location={
            orphan.target.kind === 'new'
              ? commentLocation({ path: orphan.target.path, ...orphan.target.anchor })
              : orphan.target.path
          }
          onClosed={onClosed}
        />
      )}
    </section>
  );
}

/** Uncommitted files the list leaves out, with the way to them (WP-167). */
function HiddenChanges({
  count,
  filtered,
  onShowAll,
}: {
  count: number;
  /** The filter "only files of this session" hides them (else the compared scope does). */
  filtered: boolean;
  /** null = this view already shows everything it can. */
  onShowAll: (() => void) | null;
}) {
  const { t } = useI18n();
  return (
    <div
      className="text-muted-foreground flex flex-wrap items-center gap-x-2 px-3 py-1.5 text-xs"
      data-slot="changes-hidden"
    >
      <span>{t(filtered ? 'changes.files.hiddenFilter' : 'changes.files.hiddenView', { count })}</span>
      {onShowAll === null ? null : (
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0"
          data-action="changes-show-all"
          onClick={onShowAll}
        >
          {t('changes.files.showAll')}
        </Button>
      )}
    </div>
  );
}

function ChangesContent({ sessionKey }: { sessionKey: string }) {
  const { t, tError } = useI18n();
  const view = useChangesView(sessionKey);
  const worktree = useSummarySelector(
    sessionKey,
    (summary) => liveWorktree(summary.worktree) !== null,
    false,
  );
  const onlySessionFiles = !worktree && view.onlySessionFiles;
  const data = useChangesData(sessionKey, view.scope, onlySessionFiles);
  const comments = useReviewComments(sessionKey);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { status, diff, refresh } = data;

  const scroll = useRef<HTMLDivElement>(null);
  const focusList = () => {
    scroll.current?.focus({ preventScroll: true });
  };

  const offer = useMemo(
    () =>
      status?.isRepo === true && diff !== null
        ? commitOffer(status.files, diff.files, view.selected, {
            partial: status.truncated || diff.truncated,
            uncommitted: view.scope === 'uncommitted',
          })
        : NO_OFFER,
    [status, diff, view.selected, view.scope],
  );
  const committable = useMemo(() => new Set(offer.files.map((file) => file.path)), [offer.files]);
  const listed = useMemo(() => new Set(diff?.files.map((file) => file.path) ?? []), [diff]);
  const others = useMemo(
    () => (diff === null ? [] : comments.filter((comment) => !listed.has(comment.path))),
    [comments, diff, listed],
  );

  const draft = useReviewDraft(sessionKey);
  // The place of the open editor is gone: its file is not listed, or the edited comment was deleted.
  const orphaned =
    draft !== null &&
    (draft.target.kind === 'new'
      ? !listed.has(draft.target.path)
      : !comments.some((comment) => draft.target.kind === 'edit' && comment.id === draft.target.commentId));

  const showAll =
    onlySessionFiles || view.scope !== 'uncommitted'
      ? () => {
          setOnlySessionFiles(sessionKey, false);
          // Without the filter in the way, the scope hides them.
          if (!onlySessionFiles || view.scope === 'staged') setChangesScope(sessionKey, 'uncommitted');
          focusList();
        }
      : null;
  const hiddenChanges =
    offer.hidden === 0 ? null : (
      <HiddenChanges
        count={offer.hidden}
        filtered={onlySessionFiles && view.scope !== 'staged'}
        onShowAll={showAll}
      />
    );

  const result = {
    onDone: (message: string) => {
      setOutcome({ kind: 'done', message });
      refresh();
    },
    onError: (message: string, error: ErrorPayload) => {
      setOutcome({ kind: 'error', message, error });
      refresh();
    },
  };

  const notRepo = status !== null && !status.isRepo;
  const firstLoad = data.loading && status === null && data.error === null;

  return (
    <section
      data-slot="changes-panel"
      data-changes-panel={sessionKey}
      aria-label={t('changes.panel.label')}
      // Only the first load: a refresh after every turn must not silence the panel for screen readers.
      aria-busy={firstLoad}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="shrink-0 border-b">
        <BranchLine status={status} loading={data.loading} onRefresh={refresh} />
        {notRepo ? null : (
          <>
            <GitActions sessionKey={sessionKey} status={status} {...result} />
            <ScopeBar
              scope={view.scope}
              base={diff?.base ?? null}
              onScope={(scope) => {
                setChangesScope(sessionKey, scope);
              }}
              filter={
                worktree
                  ? null
                  : {
                      on: view.onlySessionFiles,
                      onChange: (on) => {
                        setOnlySessionFiles(sessionKey, on);
                      },
                    }
              }
            />
          </>
        )}
      </div>
      <div
        ref={scroll}
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-auto outline-none"
        data-slot="changes-scroll"
      >
        <div className="grid gap-2 px-3 pt-2 empty:hidden">
          {outcome?.kind === 'error' && outcome.error !== undefined ? (
            <GitError
              sessionKey={sessionKey}
              title={outcome.message}
              error={outcome.error}
              actions={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOutcome(null);
                  }}
                >
                  {t('changes.panel.dismiss')}
                </Button>
              }
            />
          ) : null}
          {outcome?.kind === 'done' ? (
            <p role="status" className="text-success text-xs" data-slot="changes-outcome">
              {outcome.message}
            </p>
          ) : null}
          {data.error === null ? null : data.error.code === 'GIT_FAILED' ||
            data.error.code === 'GIT_PUSH_FAILED' ? (
            <GitError
              sessionKey={sessionKey}
              title={t('changes.panel.loadError')}
              error={data.error}
              actions={
                <Button variant="outline" size="sm" onClick={refresh}>
                  {t('changes.panel.retry')}
                </Button>
              }
            />
          ) : (
            <Alert
              tone="error"
              title={t('changes.panel.loadError')}
              actions={
                <Button variant="outline" size="sm" onClick={refresh}>
                  {t('changes.panel.retry')}
                </Button>
              }
            >
              {tError(data.error)}
            </Alert>
          )}
        </div>
        {firstLoad ? (
          <p
            role="status"
            className="text-muted-foreground flex items-center gap-2 p-3 text-xs"
            data-slot="changes-loading"
          >
            <Spinner aria-hidden className="size-3.5" />
            {t('changes.panel.loading')}
          </p>
        ) : null}
        {notRepo ? (
          <p className="text-muted-foreground p-3 text-sm" data-slot="changes-not-repo">
            {t('changes.panel.notRepo')}
          </p>
        ) : null}
        {diff === null || notRepo ? null : (
          <>
            {diff.files.length === 0 ? (
              <div data-slot="changes-empty">
                {/* "Everything is committed" would be wrong while the filter hides changes. */}
                {hiddenChanges === null || view.scope === 'staged' ? (
                  <p className="text-muted-foreground p-3 text-sm">
                    {t(`changes.files.empty.${view.scope}`)}
                  </p>
                ) : null}
                {hiddenChanges}
              </div>
            ) : (
              <>
                <p className="text-muted-foreground px-3 pt-2 pb-1 text-2xs" data-slot="changes-count">
                  {t('changes.files.count', { count: diff.files.length })}
                </p>
                <FileList
                  sessionKey={sessionKey}
                  root={diff.root}
                  files={diff.files}
                  scope={view.scope}
                  generation={data.generation}
                  comments={comments}
                  committable={committable}
                />
                {hiddenChanges}
              </>
            )}
            {diff.truncated ? (
              <p className="text-muted-foreground px-3 py-1.5 text-2xs" data-slot="changes-truncated">
                {t('changes.files.truncated', { count: diff.files.length })}
              </p>
            ) : null}
            <OtherComments
              sessionKey={sessionKey}
              comments={others}
              draft={draft}
              orphan={orphaned ? draft : null}
              onClosed={focusList}
            />
          </>
        )}
      </div>
      {/* Nothing to send and nothing to commit: no empty controls (WP-167). */}
      {notRepo || status === null || (status.files.length === 0 && comments.length === 0) ? null : (
        <div className="shrink-0">
          <SendBar sessionKey={sessionKey} comments={comments} />
          <div className="border-t">
            <CommitBox sessionKey={sessionKey} status={status} offer={offer} {...result} />
          </div>
        </div>
      )}
    </section>
  );
}

export function ChangesPanel({ sessionKey }: { sessionKey: string }) {
  const { t } = useI18n();
  const available = useSessionFeature(sessionKey, 'git');
  if (!available) {
    return (
      <p className="text-muted-foreground p-4 text-sm" data-slot="changes-unavailable">
        {t('changes.panel.unavailable')}
      </p>
    );
  }
  return <ChangesContent key={sessionKey} sessionKey={sessionKey} />;
}

export default ChangesPanel;
