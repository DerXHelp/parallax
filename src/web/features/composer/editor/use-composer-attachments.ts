import { useMemo, useState, type DragEvent, type RefObject } from 'react';
import { LIMITS } from '@shared/common';
import { transferFiles, type IncomingFiles } from '@web/lib/transfer-files';
import { useShellRequestHandler } from '@web/shell/requests';
import { showTextNotice } from '@web/state/notices';
import {
  addAttachmentFiles,
  attachmentsOverTotal,
  getAttachments,
  useAttachments,
} from '../state/attachments';
import type { FieldRef } from './types';

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

/** Images that keep a prompt from going out now (busy, failed, together too large – ADR-125). */
export function attachmentsHold(sessionKey: string): boolean {
  const current = getAttachments(sessionKey);
  return (
    current.length > LIMITS.attachmentsMax ||
    current.some((a) => a.status !== 'done') ||
    attachmentsOverTotal(current).size > 0
  );
}

/** The attachments of the draft (ADR-103/146): what they hold back, the one way files come in, the drop target. */
export function useComposerAttachments({
  sessionKey,
  canAttach,
  rootRef,
  inputRef,
}: {
  sessionKey: string;
  canAttach: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  inputRef: FieldRef;
}) {
  const attachments = useAttachments(sessionKey);
  const [dragging, setDragging] = useState(false);
  const busyUploads = attachments.some((a) => a.status === 'preparing' || a.status === 'uploading');
  const failedUploads = attachments.some((a) => a.status === 'error');
  const readyUploads = attachments.filter((a) => a.status === 'done').length;
  // ADR-125: together over `LIMITS.attachmentsTotalBytes` – the chips say which ones.
  const overTotal = useMemo(() => attachmentsOverTotal(attachments), [attachments]);
  // Only after a failed send came back next to new ones.
  const tooManyAttachments = attachments.length > LIMITS.attachmentsMax;
  const attachmentsBlocked = busyUploads || failedUploads || tooManyAttachments || overTotal.size > 0;

  const addFiles = (files: readonly File[], folders: number) => {
    if (folders > 0) {
      showTextNotice('composer.attachments.folders', undefined, {
        sessionKey,
        tone: 'warning',
        id: `composer.attach-folders.${sessionKey}`,
      });
    }
    if (files.length === 0) return;
    const result = addAttachmentFiles(sessionKey, files);
    if (result.overLimit > 0) {
      showTextNotice(
        'composer.attachments.tooMany',
        { max: LIMITS.attachmentsMax },
        { sessionKey, tone: 'warning', id: `composer.attach-limit.${sessionKey}` },
      );
    }
  };

  /**
   * Files of a drop, a paste, the paper clip or the shell request `attachFiles` (all one way,
   * ADR-146). `probe`: untyped files may be folders a plain file list cannot tell (lib/folders.ts,
   * a chunk of its own – R5W-01; the `DataTransfer` was read before, in the event). Without that
   * chunk the files go as they are: a folder then fails visibly as an upload chip.
   */
  const attachFiles = (incoming: IncomingFiles, probe: boolean) => {
    if (!canAttach) return;
    if (!probe || incoming.files.every((file) => file.type !== '')) {
      addFiles(incoming.files, incoming.folders);
      return;
    }
    import('../lib/folders')
      .then(({ withoutFolders }) => withoutFolders(incoming.files))
      .then(
        (checked) => {
          addFiles(checked.files, incoming.folders + checked.folders);
        },
        () => {
          addFiles(incoming.files, incoming.folders);
        },
      );
  };

  // WP-58: files dropped on the session pane (or picked in a menu) come as a shell request; folders
  // the drop zone left out come as a count (CR3-01) and get the same hint. Nothing at all, a remote
  // host or another session is not taken (archived/external panes have no field).
  useShellRequestHandler('attachFiles', (request) => {
    const folders = request.folders ?? 0;
    if (request.sessionKey !== sessionKey || !canAttach) return false;
    if (request.files.length === 0 && folders === 0) return false;
    attachFiles({ files: [...request.files], folders }, true);
    inputRef.current?.focus();
    return true;
  });

  const dropHandlers = {
    onDragEnter: (event: DragEvent<HTMLDivElement>) => {
      if (!canAttach || !hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (!canAttach || !hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      const related = event.relatedTarget;
      if (related instanceof Node && rootRef.current?.contains(related) === true) return;
      setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      if (!canAttach || !hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      attachFiles(transferFiles(event.dataTransfer), true);
    },
  };

  return {
    attachments,
    busyUploads,
    failedUploads,
    readyUploads,
    overTotal,
    tooManyAttachments,
    attachmentsBlocked,
    dragging,
    dropHandlers,
    attachFiles,
  };
}
