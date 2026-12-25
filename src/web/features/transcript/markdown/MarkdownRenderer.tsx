import { CheckIcon, ImageIcon } from 'lucide-react';
import {
  createContext,
  memo,
  useContext,
  useMemo,
  type ComponentProps,
  type JSX,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components, type ExtraProps, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { effectiveCwd, type SessionSummary } from '@shared/model';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { onExternalLinkClick } from '@web/lib/external-link';
import { WINDOWS_FILE_REF_SCOPE, parseFileTarget } from '@web/lib/file-refs';
import { resolveLanguage } from '@web/lib/languages';
import { useFeatureSlots } from '@web/shell/slots';
import { useSessionPaths } from '@web/state/host-platform';
import { useSummarySelector } from '@web/state/hooks';
import { CodeBlock } from '../components/CodeBlock';
import { splitMarkdownBlocks } from '@web/lib/markdown-blocks';
import {
  rehypeTextQuestionMarks,
  textQuestionMarkOf,
  type TextQuestionMark,
} from '@web/lib/text-question-marks';
import { markdownUrlTransform, safeHttpUrl } from '../lib/safe-url';
import { preserveWindowsPaths } from '../lib/windows-paths';
import { FileRefContext, FileReference, linkedPath, LinkedText, type FileRefBase } from './FileReference';
import { fileRefOf, rehypeFileRefs } from './rehype-file-refs';

/**
 * The heavy part of the Markdown renderer (lazy chunk). Security (Review C.10, CLAUDE.md):
 * react-markdown without rehype-raw and with `skipHtml` – raw HTML is dropped, never rendered;
 * `urlTransform` + the link/image renderers only allow absolute http(s) URLs; images never load
 * (CSP `img-src 'self'` blocks remote images anyway) but become links. Performance: the text is
 * split into blocks, each block is a memoized `ReactMarkdown` – while streaming only the last
 * block is parsed again (B "Speicher und Performance"). File references (WP-55): paths in text and
 * inline code and local link targets become the `FileLink` slot (`verify`, FileReference.tsx) –
 * not in code blocks, and not in the block that is still streaming (half a path would be checked).
 * WP-104: references are found and resolved with the path rules of the session's host.
 * WP-159 (ADR-312): the "questions in text" of an item (`textQuestions`) are marked in its finished
 * text (`rehypeTextQuestionMarks`, after the file references): a `mark` in the Parallax teal and a
 * number button whose digit comes from CSS (`::after`), never part of the text.
 */

const REMARK_PLUGINS = [remarkGfm];
type RehypePlugins = NonNullable<Options['rehypePlugins']>;
const NO_REHYPE_PLUGINS: RehypePlugins = [];
/** Windows hosts: the scope does not depend on the cwd – one list for every block. */
const WINDOWS_FILE_REF_PLUGINS: RehypePlugins = [[rehypeFileRefs, WINDOWS_FILE_REF_SCOPE]];

function fileRefPlugins(fileRefs: FileRefBase | null): RehypePlugins {
  if (fileRefs === null) return NO_REHYPE_PLUGINS;
  if (fileRefs.rules.flavor === 'win32') return WINDOWS_FILE_REF_PLUGINS;
  return [[rehypeFileRefs, { rules: fileRefs.rules, cwd: fileRefs.cwd }]];
}

const NO_MARKS: readonly TextQuestionMark[] = Object.freeze([]);

/** WP-159: the marks run after the file references (a mark then holds a whole reference). */
function blockPlugins(fileRefs: FileRefBase | null, marks: readonly TextQuestionMark[]): RehypePlugins {
  const plugins = fileRefPlugins(fileRefs);
  return marks.length === 0 ? plugins : [...plugins, [rehypeTextQuestionMarks, marks]];
}

/** WP-130 (ADR-275): relative references resolve in the CLI's worktree while it works there. */
const selectCwd = (summary: SessionSummary): string | null => effectiveCwd(summary);

/** The current block ends in an unclosed fence (no highlighting until it closes). */
const OpenFenceContext = createContext(false);
/** `code` inside `pre` is a code block, otherwise inline code. */
const InPreContext = createContext(false);
/** Inside a link (web, file or blocked): no file link in it. */
const InLinkContext = createContext(false);

function textOf(children: ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map((child: ReactNode) => textOf(child)).join('');
  return '';
}

type Props<K extends keyof JSX.IntrinsicElements> = ComponentProps<K> & ExtraProps;

function Code({ className, children }: Props<'code'>) {
  const inPre = useContext(InPreContext);
  const inLink = useContext(InLinkContext);
  const openFence = useContext(OpenFenceContext);
  if (!inPre) {
    return (
      <code className="bg-muted rounded-sm px-1 py-px font-mono text-[0.85em]">
        {typeof children === 'string' && !inLink ? <LinkedText text={children} /> : children}
      </code>
    );
  }
  const info = /(?:^|\s)language-(\S+)/.exec(className ?? '')?.[1] ?? null;
  const code = textOf(children).replace(/\n$/, '');
  return (
    <CodeBlock
      code={code}
      language={resolveLanguage(info)}
      label={info}
      highlight={!openFence}
      className="my-2"
    />
  );
}

function Pre({ children }: Props<'pre'>) {
  return <InPreContext value={true}>{children}</InPreContext>;
}

function Link({ href, children }: Props<'a'>) {
  const t = useT();
  const fileRefs = useContext(FileRefContext);
  const { FileLink } = useFeatureSlots();
  const url = safeHttpUrl(href);
  if (url === null) {
    // A local target (drive, relative, file:///C:/…): a file link, never an <a href> (WP-55).
    const target = typeof href === 'string' && href !== '' ? parseFileTarget(href, fileRefs?.rules) : null;
    const path = target === null ? null : linkedPath(target, fileRefs);
    if (target !== null && path !== null && fileRefs !== null) {
      return (
        <InLinkContext value={true}>
          <FileLink sessionKey={fileRefs.sessionKey} path={path} line={target.line} col={target.col} verify>
            {children}
          </FileLink>
        </InLinkContext>
      );
    }
    return (
      <span
        data-blocked-link=""
        title={t('transcript.markdown.blockedLink')}
        className="decoration-muted-foreground underline decoration-dotted underline-offset-2"
      >
        <InLinkContext value={true}>{children}</InLinkContext>
      </span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={t('transcript.markdown.externalLink', { url })}
      className="text-brand underline-offset-2 hover:underline"
      onClick={(event) => {
        onExternalLinkClick(event, url);
      }}
    >
      <InLinkContext value={true}>{children}</InLinkContext>
    </a>
  );
}

/** Spans come only from `rehypeFileRefs` (raw HTML is dropped): file references. */
function Span({ node, children }: Props<'span'>) {
  const target = fileRefOf(node);
  if (target === null) return <span>{children}</span>;
  return <FileReference target={target}>{children}</FileReference>;
}

/** Images never load; a safe source becomes a link, otherwise only the alt text remains. */
function Image({ src, alt }: Props<'img'>) {
  const t = useT();
  const url = safeHttpUrl(typeof src === 'string' ? src : null);
  const label =
    alt === undefined || alt === ''
      ? t('transcript.markdown.imageNoAlt')
      : t('transcript.markdown.image', { alt });
  const content = (
    <>
      <ImageIcon aria-hidden className="size-3.5" />
      {label}
    </>
  );
  if (url === null) {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1 align-middle">{content}</span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={t('transcript.markdown.externalLink', { url })}
      className="text-brand inline-flex items-center gap-1 align-middle underline-offset-2 hover:underline"
      onClick={(event) => {
        onExternalLinkClick(event, url);
      }}
    >
      {content}
    </a>
  );
}

/** WP-159: a question in text (`rehypeTextQuestionMarks`); marks come only from there (`skipHtml`). */
function Mark({ node, children }: Props<'mark'>) {
  const t = useT();
  const mark = textQuestionMarkOf(node);
  if (mark === null) return <mark>{children}</mark>;
  return (
    <mark
      data-text-question-id={mark.id}
      data-answered={mark.answered ? 'true' : undefined}
      title={
        mark.source === 'passage'
          ? t('transcript.textQuestions.marked')
          : t('transcript.textQuestions.detected')
      }
      className={cn(
        'text-inherit decoration-text-questions scroll-my-16 rounded-[2px] underline decoration-dotted underline-offset-[3px]',
        mark.answered ? 'bg-transparent' : 'bg-text-questions-mark',
        // WP-166: outlined for a moment when the card goes to it (state/show-question.ts).
        'outline-2 outline-offset-1 outline-transparent transition-[outline-color] duration-300 data-shown:outline-text-questions',
      )}
    >
      {children}
    </mark>
  );
}

/**
 * WP-159: the number after a mark – no text of its own, the digit comes from `::after` (never in
 * `textContent`, copied text or a selection's text). A click focuses the answer field in the card
 * (event delegation in TranscriptView: `data-text-question-id`).
 */
function TextQuestionNumber({ node }: Props<'button'>) {
  const t = useT();
  const mark = textQuestionMarkOf(node);
  if (mark === null) return null;
  const passage = mark.source === 'passage';
  const label = mark.answered
    ? t(passage ? 'transcript.textQuestions.answeredPassage' : 'transcript.textQuestions.answered', {
        number: mark.number,
      })
    : t(passage ? 'transcript.textQuestions.answerPassage' : 'transcript.textQuestions.answer', {
        number: mark.number,
      });
  return (
    <button
      type="button"
      data-text-question-id={mark.id}
      data-number={mark.number}
      data-answered={mark.answered ? 'true' : undefined}
      aria-label={label}
      title={passage ? t('transcript.textQuestions.marked') : t('transcript.textQuestions.detected')}
      className={cn(
        'bg-text-questions text-background mr-0.5 ml-1 inline-flex h-3.5 min-w-3.5 cursor-pointer items-center justify-center gap-px rounded-full px-1 align-[0.1em]',
        'text-[0.625rem] leading-none font-semibold select-none after:content-[attr(data-number)] hover:opacity-85',
        'focus-visible:ring-ring/60 outline-none focus-visible:ring-2 focus-visible:ring-offset-1',
      )}
    >
      {mark.answered ? <CheckIcon aria-hidden className="size-2.5" strokeWidth={3} /> : null}
    </button>
  );
}

function Input({ type, checked }: Props<'input'>) {
  if (type !== 'checkbox') return null;
  return (
    <input type="checkbox" checked={checked === true} readOnly disabled className="mr-1.5 align-middle" />
  );
}

const heading = 'mt-3 mb-1.5 font-semibold first:mt-0';

const COMPONENTS: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  a: Link,
  span: Span,
  mark: Mark,
  button: TextQuestionNumber,
  img: Image,
  code: Code,
  pre: Pre,
  input: Input,
  h1: ({ children }) => <h1 className={cn(heading, 'text-base')}>{children}</h1>,
  h2: ({ children }) => <h2 className={cn(heading, 'text-[0.95rem]')}>{children}</h2>,
  h3: ({ children }) => <h3 className={cn(heading, 'text-sm')}>{children}</h3>,
  h4: ({ children }) => <h4 className={cn(heading, 'text-ui')}>{children}</h4>,
  h5: ({ children }) => <h5 className={cn(heading, 'text-ui')}>{children}</h5>,
  h6: ({ children }) => <h6 className={cn(heading, 'text-muted-foreground text-ui')}>{children}</h6>,
  ul: ({ children, className }) => (
    <ul
      className={cn(
        'my-2 pl-5 first:mt-0 last:mb-0',
        className?.includes('contains-task-list') === true ? 'list-none pl-1' : 'list-disc',
      )}
    >
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    <ol start={start} className="my-2 list-decimal pl-5 first:mt-0 last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="my-0.5 pl-0.5">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="text-muted-foreground my-2 border-l-2 pl-3">{children}</blockquote>
  ),
  hr: () => <hr className="my-3" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-max max-w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th style={style} className="bg-muted/50 border px-2 py-1 text-left font-semibold">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={style} className="border px-2 py-1 align-top">
      {children}
    </td>
  ),
};

const MarkdownBlockView = memo(function MarkdownBlockView({
  text,
  openFence,
  fileRefs,
  marks,
}: {
  text: string;
  openFence: boolean;
  fileRefs: FileRefBase | null;
  marks: readonly TextQuestionMark[];
}) {
  const rehypePlugins = useMemo(() => blockPlugins(fileRefs, marks), [fileRefs, marks]);
  return (
    <OpenFenceContext value={openFence}>
      <FileRefContext value={fileRefs}>
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={rehypePlugins}
          skipHtml
          urlTransform={markdownUrlTransform}
          components={COMPONENTS}
        >
          {text}
        </ReactMarkdown>
      </FileRefContext>
    </OpenFenceContext>
  );
});

export function MarkdownRenderer({
  text,
  streaming,
  sessionKey,
  baseDir,
  textQuestions = NO_MARKS,
}: {
  text: string;
  streaming: boolean;
  sessionKey?: string | undefined;
  baseDir?: string | undefined;
  /** WP-159: questions in text to mark (only in a finished text). */
  textQuestions?: readonly TextQuestionMark[] | undefined;
}) {
  // V2-12: backslashes of Windows paths in running text stay visible (`\.` is no escape there).
  const blocks = useMemo(() => splitMarkdownBlocks(preserveWindowsPaths(text)), [text]);
  const cwd = useSummarySelector(sessionKey ?? null, selectCwd, null);
  const rules = useSessionPaths(sessionKey ?? null);
  const base = baseDir ?? cwd;
  const fileRefs = useMemo<FileRefBase | null>(
    () => (sessionKey === undefined ? null : { sessionKey, base, cwd, rules }),
    [sessionKey, base, cwd, rules],
  );
  return blocks.map((block, index) => (
    <MarkdownBlockView
      key={index}
      text={block.text}
      openFence={streaming && block.openFence}
      fileRefs={streaming && index === blocks.length - 1 ? null : fileRefs}
      marks={streaming ? NO_MARKS : textQuestions}
    />
  ));
}
