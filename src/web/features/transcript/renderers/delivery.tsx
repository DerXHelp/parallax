import {
  BellRingIcon,
  ExternalLinkIcon,
  ListTodoIcon,
  PanelsTopLeftIcon,
  SendIcon,
  UndoDotIcon,
} from 'lucide-react';
import { memo, useState } from 'react';
import { parseSessionKey } from '@shared/common';
import type { ToolCallItem } from '@shared/model';
import { pathFlavorOfShape, pathRules } from '@shared/paths';
import { onExternalLinkClick } from '@web/lib/external-link';
import { resolveFilePath } from '@web/lib/file-refs';
import { sessionFileUrl } from '@web/lib/host-urls';
import { shortPath } from '@web/lib/path-display';
import { requestShell } from '@web/shell/requests';
import { useFeatureSlots } from '@web/shell/slots';
import { useSessionPaths } from '@web/state/host-platform';
import { ToolStatus } from '../components/ToolStatus';
import { useLazyTranscriptT, type LazyTranscriptKey } from '../i18n-lazy';
import {
  isArtifactPublish,
  isArtifactSave,
  isImagePath,
  publishedPage,
  sentFiles,
  type SentFile,
} from '../lib/delivery';
import { firstLine, resultText, stripToolUseError } from '../lib/text';
import {
  readArtifactInput,
  readMessageInput,
  readSendUserFileInput,
  readTaskCreateInput,
  readTaskUpdateInput,
} from '../lib/tool-input';
import { Markdown } from '../markdown/Markdown';
import { useSessionCwd } from '../state/tasks';
import { GenericToolBody } from './generic';
import { ToolResultText } from './parts';
import type { ToolBodyProps, ToolRenderer, Translate } from './types';

/**
 * WP-129: tools that hand something to the user get a card of their own, always visible (never in a
 * step group): SendUserFile (files – chips that open the viewer, pictures as previews) and an Artifact
 * publish (the page and its published link); PushNotification as a quiet line. Smaller CLI tools get
 * a readable summary: SubagentHandback (the report as Markdown), TaskCreate/TaskUpdate.
 */

/** Where a delivery stands, by the tool status (a finished call with an error result failed). */
export type DeliveryState = 'sending' | 'sent' | 'failed' | 'stopped';

export function deliveryState(item: ToolCallItem): DeliveryState {
  switch (item.status) {
    case 'streaming_input':
    case 'pending':
    case 'awaiting_decision':
    case 'running':
    case 'background':
      return 'sending';
    case 'done':
      return item.result?.isError === true ? 'failed' : 'sent';
    case 'error':
      return 'failed';
    case 'denied':
    case 'interrupted':
      return 'stopped';
  }
}

/** The error text of a failed call (CLI wrapper removed); '' otherwise. */
export function failureText(item: ToolCallItem, state: DeliveryState): string {
  return state === 'failed' ? stripToolUseError(resultText(item).text).trim() : '';
}

export const CARD_CLASS = 'bg-card grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-md border px-3 py-2';

export function CardHeader({
  item,
  state,
  icon: Icon,
  title,
  meta = null,
}: {
  item: ToolCallItem;
  state: DeliveryState;
  icon: typeof SendIcon;
  title: string;
  /** WP-131: quiet text after the title (counts, level); null = none. */
  meta?: string | null;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs">
      {state === 'sent' ? null : <ToolStatus status={item.status} />}
      <Icon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      <span className="min-w-0 truncate font-medium">{title}</span>
      {meta === null ? null : (
        <span data-slot="card-meta" className="text-muted-foreground min-w-0 truncate">
          {meta}
        </span>
      )}
    </div>
  );
}

export function FailureText({ text }: { text: string }) {
  if (text === '') return null;
  return <p className="text-destructive text-xs break-words whitespace-pre-wrap">{text}</p>;
}

/** A delivered file as the FileLink chip (opens the viewer; Ctrl/middle click the editor). */
function FileChip({ sessionKey, file }: { sessionKey: string; file: SentFile }) {
  const { FileLink } = useFeatureSlots();
  if (file.path === null) {
    return <span className="text-muted-foreground font-mono text-xs break-all">{file.name}</span>;
  }
  return <FileLink sessionKey={sessionKey} path={file.path} verify={false} variant="chip" />;
}

/**
 * Preview of a delivered picture: GET /api/file of the session's computer (the file is in the
 * session's access list as `sent`, ADR-272). Fixed height so the virtualized row keeps its size
 * when it arrives; a click opens the viewer. A picture that does not load leaves no gap.
 */
function SentImage({ sessionKey, path }: { sessionKey: string; path: string }) {
  const lt = useLazyTranscriptT();
  const rules = useSessionPaths(sessionKey);
  const [failed, setFailed] = useState(false);
  const entryId = parseSessionKey(sessionKey)?.entryId;
  if (failed || entryId === undefined) return null;
  const name = rules.baseName(path);
  return (
    <button
      type="button"
      data-slot="sent-image"
      aria-label={lt('delivery.openImage', { name })}
      className="focus-visible:ring-ring flex max-w-full cursor-pointer rounded-md outline-none focus-visible:ring-2"
      onClick={() => {
        requestShell({ kind: 'openFile', sessionKey, path });
      }}
    >
      <img
        src={sessionFileUrl(sessionKey, entryId, path)}
        alt={name}
        decoding="async"
        className="bg-muted/30 h-40 w-auto max-w-full rounded-md border object-contain"
        onError={() => {
          setFailed(true);
        }}
      />
    </button>
  );
}

const SEND_TITLES: Readonly<Record<DeliveryState, LazyTranscriptKey>> = {
  sending: 'delivery.files.sending',
  sent: 'delivery.files.sent',
  failed: 'delivery.files.failed',
  stopped: 'delivery.files.stopped',
};

/** SendUserFile: title, caption, the files as chips, pictures as previews, the error of a failed call. */
const SendUserFileCard = memo(function SendUserFileCard({ item, sessionKey }: ToolBodyProps) {
  const lt = useLazyTranscriptT();
  const rules = useSessionPaths(sessionKey);
  const cwd = useSessionCwd(sessionKey);
  const input = readSendUserFileInput(item.input);
  const state = deliveryState(item);
  const files = sentFiles(item, cwd, rules);
  const caption = input?.caption?.trim() ?? '';
  const images =
    state === 'sent'
      ? files.flatMap((file) => (file.path !== null && isImagePath(file.path, rules) ? [file.path] : []))
      : [];
  return (
    <div
      data-item-kind="tool_call"
      data-tool={item.toolName}
      data-status={item.status}
      data-delivery={state}
      className={CARD_CLASS}
    >
      <CardHeader
        item={item}
        state={state}
        icon={SendIcon}
        title={lt(SEND_TITLES[state], { count: Math.max(1, files.length) })}
      />
      {caption === '' ? null : (
        <p data-slot="delivery-caption" className="text-sm break-words whitespace-pre-wrap">
          {caption}
        </p>
      )}
      {files.length === 0 ? null : (
        <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label={lt('delivery.filesLabel')}>
          {files.map((file) => (
            <li key={file.path ?? file.name} className="max-w-full min-w-0">
              {state === 'sent' ? (
                <FileChip sessionKey={sessionKey} file={file} />
              ) : (
                <span className="text-muted-foreground font-mono text-xs break-all">{file.name}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {images.length === 0 ? null : (
        <div data-slot="sent-images" className="flex min-w-0 flex-wrap gap-2">
          {images.map((path) => (
            <SentImage key={path} sessionKey={sessionKey} path={path} />
          ))}
        </div>
      )}
      <FailureText text={failureText(item, state)} />
    </div>
  );
});

function sendUserFileSummary(item: ToolCallItem): string | null {
  const input = readSendUserFileInput(item.input);
  if (input === null) return null;
  const caption = input.caption?.trim() ?? '';
  if (caption !== '') return firstLine(caption, 120);
  const names = input.files.filter((value): value is string => typeof value === 'string');
  // The file names only (the line is short); the spelling of each path decides its rules.
  const bases = names.map((name) => pathRules(pathFlavorOfShape(name)).baseName(name) || name);
  return bases.length === 0 ? null : bases.join(', ');
}

export const sendUserFileRenderer: ToolRenderer = {
  icon: SendIcon,
  summary: sendUserFileSummary,
  Row: SendUserFileCard,
};

// ---- Artifact: a published page (other actions stay ordinary tool lines) ----

const PUBLISH_TITLES: Readonly<Record<DeliveryState, LazyTranscriptKey>> = {
  sending: 'delivery.page.sending',
  sent: 'delivery.page.sent',
  failed: 'delivery.page.failed',
  stopped: 'delivery.page.stopped',
};

/** WP-169: a saved artifact is private at first – "published" would read as shared with others. */
const SAVE_TITLES: Readonly<Record<DeliveryState, LazyTranscriptKey>> = {
  sending: 'delivery.artifact.sending',
  sent: 'delivery.artifact.sent',
  failed: 'delivery.artifact.failed',
  stopped: 'delivery.artifact.stopped',
};

const ArtifactCard = memo(function ArtifactCard({ item, sessionKey }: ToolBodyProps) {
  const lt = useLazyTranscriptT();
  const rules = useSessionPaths(sessionKey);
  const cwd = useSessionCwd(sessionKey);
  const state = deliveryState(item);
  const page = publishedPage(item);
  const title = page?.title ?? null;
  const url = state === 'sent' ? (page?.url ?? null) : null;
  // A link only for a finished publish: only then is the file in the session index (`sent`, ADR-272).
  const files = (page?.filePaths ?? []).map((name): SentFile => ({
    name,
    path: state === 'sent' ? resolveFilePath(name, cwd, rules) : null,
  }));
  const saved = isArtifactSave(item);
  return (
    <div
      data-item-kind="tool_call"
      data-tool={item.toolName}
      data-status={item.status}
      data-delivery={state}
      className={CARD_CLASS}
    >
      <CardHeader
        item={item}
        state={state}
        icon={PanelsTopLeftIcon}
        title={lt((saved ? SAVE_TITLES : PUBLISH_TITLES)[state])}
      />
      {title === null ? null : <p className="text-sm break-words">{title}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {files.map((file) => (
          <FileChip key={file.name} sessionKey={sessionKey} file={file} />
        ))}
        {url === null ? null : (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            data-slot="published-link"
            className="text-link decoration-link/40 hover:decoration-link focus-visible:ring-ring inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm text-xs underline underline-offset-2 outline-none focus-visible:ring-2"
            onClick={(event) => {
              onExternalLinkClick(event, url);
            }}
          >
            <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{lt(saved ? 'delivery.artifact.open' : 'delivery.page.open')}</span>
          </a>
        )}
      </div>
      <FailureText text={failureText(item, state)} />
    </div>
  );
});

export const artifactRenderer: ToolRenderer = {
  icon: PanelsTopLeftIcon,
  summary: (item) => {
    const input = readArtifactInput(item.input);
    if (input === null) return null;
    if ((input.action ?? 'publish') !== 'publish') return input.action ?? null;
    return input.title ?? (input.file_path === undefined ? null : shortPath(input.file_path, 2));
  },
  Body: GenericToolBody,
  Row: ArtifactCard,
  rowFor: isArtifactPublish,
};

export const artifactSaveRenderer: ToolRenderer = {
  icon: PanelsTopLeftIcon,
  summary: (item) => publishedPage(item)?.title ?? null,
  Row: ArtifactCard,
};

// ---- PushNotification: what Claude sent to the user's phone, as a quiet line ----

const PushNotificationRow = memo(function PushNotificationRow({ item }: ToolBodyProps) {
  const lt = useLazyTranscriptT();
  const state = deliveryState(item);
  const message = readMessageInput(item.input)?.message.trim() ?? '';
  return (
    <div
      data-item-kind="tool_call"
      data-tool={item.toolName}
      data-status={item.status}
      data-delivery={state}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5"
    >
      <p className="flex min-w-0 items-start gap-1.5 text-xs">
        {state === 'sent' ? null : <ToolStatus status={item.status} className="mt-px" />}
        <BellRingIcon aria-hidden className="text-muted-foreground mt-px size-3.5 shrink-0" />
        <span className="text-muted-foreground shrink-0">{lt('delivery.push')}</span>
        <span className="min-w-0 break-words whitespace-pre-wrap">{message}</span>
      </p>
      <div className="ml-5">
        <FailureText text={failureText(item, state)} />
      </div>
    </div>
  );
});

export const pushNotificationRenderer: ToolRenderer = {
  icon: BellRingIcon,
  summary: (item) => {
    const message = readMessageInput(item.input)?.message ?? '';
    return message.trim() === '' ? null : firstLine(message, 120);
  },
  Row: PushNotificationRow,
};

// ---- SubagentHandback: the subagent's report to its caller, as Markdown ----

function HandbackBody({ item, sessionKey }: ToolBodyProps) {
  const input = readMessageInput(item.input);
  if (input === null) return <GenericToolBody item={item} sessionKey={sessionKey} />;
  return (
    <>
      <div className="min-w-0 text-sm">
        <Markdown text={input.message} sessionKey={sessionKey} />
      </div>
      {item.result?.isError === true ? <ToolResultText item={item} sessionKey={sessionKey} /> : null}
    </>
  );
}

export const subagentHandbackRenderer: ToolRenderer = {
  icon: UndoDotIcon,
  summary: (item) => {
    const message = readMessageInput(item.input)?.message ?? '';
    // A report usually starts with a Markdown heading: its text, not the hashes.
    return message.trim() === '' ? null : firstLine(message.trimStart().replace(/^#+\s*/, ''), 120);
  },
  Body: HandbackBody,
};

// ---- TaskCreate / TaskUpdate (the CLI's task list): subject and new state in the line ----

const TASK_STATUSES = ['pending', 'in_progress', 'completed'] as const;
type TaskStatus = (typeof TASK_STATUSES)[number];

function isTaskStatus(status: string): status is TaskStatus {
  return (TASK_STATUSES as readonly string[]).includes(status);
}

/** The known states in the words of the todo list; any other state (`deleted` …) as it is. */
function taskStatusLabel(status: string, t: Translate): string {
  return isTaskStatus(status) ? t(`transcript.todo.status.${status}`) : status;
}

export const taskCreateRenderer: ToolRenderer = {
  icon: ListTodoIcon,
  summary: (item) => {
    const subject = readTaskCreateInput(item.input)?.subject.trim() ?? '';
    return subject === '' ? null : firstLine(subject, 120);
  },
  Body: GenericToolBody,
};

export const taskUpdateRenderer: ToolRenderer = {
  icon: ListTodoIcon,
  summary: (item, t) => {
    const input = readTaskUpdateInput(item.input);
    if (input === null) return null;
    const parts = [`#${input.taskId}`];
    if (input.status !== undefined) parts.push(taskStatusLabel(input.status, t));
    const subject = input.subject?.trim() ?? '';
    if (subject !== '') parts.push(firstLine(subject, 100));
    return parts.join(' · ');
  },
  Body: GenericToolBody,
};
