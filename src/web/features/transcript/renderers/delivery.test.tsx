import { render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { ToolCallItem, ToolResult } from '@shared/model';
import { WIN32_PATHS } from '@shared/paths';
import { SAMPLE_IDS, sampleItems, sampleSummary, sampleTime } from '@shared/samples';
import { t } from '@web/i18n';
import { FeatureSlotsProvider, type FeatureSlots, type FileLinkSlotProps } from '@web/shell/slots';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { ToolCallRow } from '../items/ToolCallRow';
import { deliveredPaths, isArtifactPublish, publishedPage, sentFiles } from '../lib/delivery';
import { classifyItem } from '../lib/grouping';
import { resetExpansion } from '../state/expansion';
import { getToolRenderer } from '.';

/** WP-129: SendUserFile, Artifact publish, PushNotification and the smaller CLI tools. */

const ENTRY = SAMPLE_IDS.entry;
const KEY = makeSessionKey(LOCAL_HOST_ID, ENTRY);
const CWD = 'D:\\work\\sample';
const ARROW = '\u2192';

/** FileLink stand-in: shows the props it got. */
function ProbeFileLink({ path, verify, variant }: FileLinkSlotProps) {
  return (
    <span data-testid="file-link" data-path={path} data-verify={String(verify)} data-variant={variant}>
      {path}
    </span>
  );
}
const SLOTS: Partial<FeatureSlots> = { FileLink: ProbeFileLink };

function renderRow(item: ToolCallItem): ReturnType<typeof render> {
  const element: ReactElement = <ToolCallRow item={item} sessionKey={KEY} />;
  return render(
    <TooltipProvider>
      <FeatureSlotsProvider slots={SLOTS}>{element}</FeatureSlotsProvider>
    </TooltipProvider>,
  );
}

function links(): { path: string | undefined; variant: string | undefined }[] {
  return screen
    .queryAllByTestId('file-link')
    .map((link) => ({ path: link.dataset.path, variant: link.dataset.variant }));
}

function result(text: string, patch: Partial<ToolResult> = {}): ToolResult {
  return {
    isError: false,
    content: [{ type: 'text', text: { text, truncated: null } }],
    structured: null,
    structuredTruncated: null,
    at: sampleTime(5),
    ...patch,
  };
}

function tool(patch: Partial<ToolCallItem> & Pick<ToolCallItem, 'toolName' | 'input'>): ToolCallItem {
  return sampleItems.toolCall({ id: `msg_d:${patch.toolName}`, result: result(''), ...patch });
}

function delivered(...paths: string[]): ToolResult {
  const lines = paths.map(
    (path, index) => `  ${path} ${ARROW} file_uuid: 00000000-0000-4000-8000-00000000000${String(index)}`,
  );
  return result([`${String(paths.length)} files delivered to user.`, ...lines].join('\n'));
}

beforeEach(() => {
  updateHost(clientStore, LOCAL_HOST_ID, () => ({
    summaries: { [ENTRY]: sampleSummary({ entryId: ENTRY, cwd: CWD }) },
  }));
});

afterEach(() => {
  resetExpansion();
  resetClientStore();
});

describe('SendUserFile card', () => {
  it('a sent HTML report and a picture: title, caption, chips with the delivered paths, a preview', () => {
    const item = tool({
      toolName: 'SendUserFile',
      input: {
        files: ['reports\\report.html', 'C:\\shots\\a.png'],
        caption: 'The report\nwith a picture',
        status: 'normal',
      },
      result: delivered(`${CWD}\\reports\\report.html`, 'C:\\shots\\a.png'),
    });
    const { container } = renderRow(item);
    const card = container.querySelector('[data-tool="SendUserFile"]');
    expect(card?.getAttribute('data-delivery')).toBe('sent');
    expect(screen.getByText('2 files sent to you')).toBeTruthy();
    expect(container.querySelector('[data-slot="delivery-caption"]')?.textContent).toBe(
      'The report\nwith a picture',
    );
    expect(links()).toEqual([
      { path: `${CWD}\\reports\\report.html`, variant: 'chip' },
      { path: 'C:\\shots\\a.png', variant: 'chip' },
    ]);
    const images = container.querySelector<HTMLElement>('[data-slot="sent-images"]');
    if (images === null) throw new Error('previews missing');
    const image = within(images).getByRole('img');
    const src = image.getAttribute('src') ?? '';
    expect(src.startsWith('/api/file?')).toBe(true);
    expect(new URLSearchParams(src.slice(src.indexOf('?') + 1)).get('path')).toBe('C:\\shots\\a.png');
    expect(screen.getByRole('button', { name: 'Open a.png in the viewer' })).toBeTruthy();
  });

  it('without paths in the result the input is resolved against the cwd; one file → singular', () => {
    renderRow(tool({ toolName: 'SendUserFile', input: { files: ['out/chart.svg'], status: 'proactive' } }));
    expect(screen.getByText('File sent to you')).toBeTruthy();
    expect(links()).toEqual([{ path: `${CWD}\\out\\chart.svg`, variant: 'chip' }]);
  });

  it('while sending: the names as text, no chips, no previews', () => {
    const { container } = renderRow(
      tool({
        toolName: 'SendUserFile',
        input: { files: ['a.png'], status: 'normal' },
        status: 'running',
        result: null,
      }),
    );
    expect(screen.getByText('Sending you a file…')).toBeTruthy();
    expect(screen.getByText('a.png')).toBeTruthy();
    expect(links()).toEqual([]);
    expect(container.querySelector('[data-slot="sent-images"]')).toBeNull();
  });

  it('a failed call shows the error of the CLI', () => {
    renderRow(
      tool({
        toolName: 'SendUserFile',
        input: { files: ['missing.html'], status: 'normal' },
        result: result('<tool_use_error>File does not exist: missing.html</tool_use_error>', {
          isError: true,
        }),
      }),
    );
    expect(screen.getByText('The file could not be sent')).toBeTruthy();
    expect(screen.getByText('File does not exist: missing.html')).toBeTruthy();
    expect(links()).toEqual([]);
  });
});

describe('Artifact', () => {
  it('a publish is a card with the page, its title and the published link', () => {
    const { container } = renderRow(
      tool({
        toolName: 'Artifact',
        input: { file_path: 'D:\\work\\sample\\page.html', title: 'Weekly numbers', icon: 'chart' },
        result: result('Published D:\\work\\sample\\page.html to https://claude.ai/artifact/abc-123.'),
      }),
    );
    expect(container.querySelector('[data-tool="Artifact"]')?.getAttribute('data-delivery')).toBe('sent');
    expect(screen.getByText('Page published')).toBeTruthy();
    expect(screen.getByText('Weekly numbers')).toBeTruthy();
    expect(links()).toEqual([{ path: 'D:\\work\\sample\\page.html', variant: 'chip' }]);
    const link = screen.getByRole('link', { name: 'Open the published page' });
    expect(link.getAttribute('href')).toBe('https://claude.ai/artifact/abc-123');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('a failed or running publish names the file as text: no chip (the index has it only once published)', () => {
    renderRow(
      tool({
        toolName: 'Artifact',
        input: { file_path: 'C:\\Users\\u\\AppData\\Local\\Temp\\page.html' },
        result: result('<tool_use_error>Publishing failed</tool_use_error>', { isError: true }),
      }),
    );
    expect(screen.getByText('C:\\Users\\u\\AppData\\Local\\Temp\\page.html')).toBeTruthy();
    expect(links()).toEqual([]);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('other actions stay ordinary tool lines (action as the summary)', () => {
    const { container } = renderRow(tool({ toolName: 'Artifact', input: { action: 'list', limit: 5 } }));
    const row = container.querySelector('[data-tool="Artifact"]');
    expect(row?.getAttribute('data-delivery')).toBeNull();
    expect(row?.textContent).toContain('list');
  });
});

describe('claude-artifacts server (WP-169)', () => {
  const PUBLISH = 'mcp__claude-artifacts__publish_files';
  const input = { title: 'Castle', files: [{ as: 'index.html', path: 'D:\\work\\sample\\index.html' }] };

  it('a save is a card with files, title and link from the JSON answer; never "published"', () => {
    const answer = JSON.stringify({
      title: 'Castle 3D',
      url: 'https://claude.ai/artifact/xyz',
      read: 'owner',
    });
    const { container } = renderRow(tool({ toolName: PUBLISH, input, result: result(answer) }));
    expect(container.querySelector(`[data-tool="${PUBLISH}"]`)?.getAttribute('data-delivery')).toBe('sent');
    expect(screen.getByText('Artifact saved')).toBeTruthy();
    expect(screen.getByText('Castle 3D')).toBeTruthy();
    expect(links()).toEqual([{ path: 'D:\\work\\sample\\index.html', variant: 'chip' }]);
    expect(screen.getByRole('link', { name: 'Open the artifact' }).getAttribute('href')).toBe(
      'https://claude.ai/artifact/xyz',
    );
  });

  it('a failed save shows the reason, no link', () => {
    renderRow(
      tool({
        toolName: PUBLISH,
        input,
        result: result('publish_files failed, see https://claude.ai/help', { isError: true }),
      }),
    );
    expect(screen.getByText('The artifact could not be saved')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(links()).toEqual([]);
  });

  it('only the saving tools are visible; reads and the guide stay steps', () => {
    expect(classifyItem(tool({ toolName: PUBLISH, input: {}, status: 'streaming_input' }))).toBe('v');
    expect(classifyItem(tool({ toolName: 'mcp__claude-artifacts__edit_version', input: {} }))).toBe('v');
    expect(classifyItem(tool({ toolName: 'mcp__claude-artifacts__guide', input: {} }))).toBe('s');
  });
});

describe('PushNotification and smaller CLI tools', () => {
  it('PushNotification: the message as a quiet line', () => {
    const { container } = renderRow(
      tool({ toolName: 'PushNotification', input: { message: 'Build is green', status: 'proactive' } }),
    );
    expect(container.querySelector('[data-tool="PushNotification"]')?.textContent).toBe(
      'Notification to you:Build is green',
    );
  });

  it('summaries: TaskCreate subject, TaskUpdate id · state · subject, SubagentHandback first line', () => {
    const summary = (toolName: string, input: ToolCallItem['input']) =>
      getToolRenderer(toolName).summary?.(tool({ toolName, input }), t) ?? null;
    expect(summary('TaskCreate', { subject: 'Write the tests', description: 'x' })).toBe('Write the tests');
    expect(summary('TaskUpdate', { taskId: '3', status: 'completed' })).toBe('#3 · Done');
    expect(summary('TaskUpdate', { taskId: '4', status: 'deleted', subject: 'Old' })).toBe(
      '#4 · deleted · Old',
    );
    expect(summary('SubagentHandback', { message: '## Report\n\nAll good' })).toBe('Report');
    expect(summary('SendUserFile', { files: ['D:\\w\\a.html'], status: 'normal' })).toBe('a.html');
    expect(summary('PushNotification', { message: 'Done\nmore' })).toBe('Done');
  });
});

describe('roles (compact view)', () => {
  it('what Claude hands to the user is visible, never a step of a group', () => {
    expect(classifyItem(tool({ toolName: 'SendUserFile', input: { files: [], status: 'normal' } }))).toBe(
      'v',
    );
    expect(classifyItem(tool({ toolName: 'PushNotification', input: { message: 'x' } }))).toBe('v');
    expect(classifyItem(tool({ toolName: 'Artifact', input: { file_path: 'D:\\w\\p.html' } }))).toBe('v');
    expect(classifyItem(tool({ toolName: 'Artifact', input: { action: 'list' } }))).toBe('s');
    // While the input streams in, every Artifact call looks like `{}`: not a publish yet.
    expect(classifyItem(tool({ toolName: 'Artifact', input: {}, status: 'streaming_input' }))).toBe('s');
    expect(classifyItem(tool({ toolName: 'TaskCreate', input: { subject: 'x' } }))).toBe('s');
  });
});

describe('lib/delivery', () => {
  it('deliveredPaths reads the CLI lines; with matching counts they stand for the inputs in order', () => {
    const item = tool({
      toolName: 'SendUserFile',
      input: { files: ['a.md', 'b.md'], status: 'normal' },
      result: delivered('D:\\elsewhere\\a.md', 'D:\\elsewhere\\sub\\b.md'),
    });
    expect(deliveredPaths(item)).toEqual(['D:\\elsewhere\\a.md', 'D:\\elsewhere\\sub\\b.md']);
    expect(sentFiles(item, CWD, WIN32_PATHS)).toEqual([
      { name: 'a.md', path: 'D:\\elsewhere\\a.md' },
      { name: 'b.md', path: 'D:\\elsewhere\\sub\\b.md' },
    ]);
  });

  it('sentFiles links only what the viewer allows: absolute inputs, listed paths by name, the project', () => {
    // Fewer listed paths than inputs (a partial delivery): `..` outside the project stays text.
    const partial = tool({
      toolName: 'SendUserFile',
      input: { files: ['../out/a.html', '../b.png', 'D:\\w\\c.md', 'docs/d.md'], status: 'normal' },
      result: delivered('D:\\elsewhere\\out\\a.html'),
    });
    expect(sentFiles(partial, CWD, WIN32_PATHS)).toEqual([
      { name: '../out/a.html', path: 'D:\\elsewhere\\out\\a.html' },
      { name: '../b.png', path: null },
      { name: 'D:\\w\\c.md', path: 'D:\\w\\c.md' },
      { name: 'docs/d.md', path: `${CWD}\\docs\\d.md` },
    ]);
    // Without a cwd, relative inputs stay text.
    const pending = tool({
      toolName: 'SendUserFile',
      input: { files: ['D:\\W\\A.md', 'd:\\w\\a.md', 42, 'rel.md'], status: 'normal' },
    });
    expect(sentFiles(pending, null, WIN32_PATHS)).toEqual([
      { name: 'D:\\W\\A.md', path: 'D:\\W\\A.md' },
      { name: 'rel.md', path: null },
    ]);
  });

  it('publishedPage: live url first, else the first URL of the text; none for a failed publish', () => {
    const live = tool({
      toolName: 'Artifact',
      input: { file_path: 'p.html' },
      result: result('Published', { structured: { url: 'https://claude.ai/artifact/live', title: 'Live' } }),
    });
    expect(publishedPage(live)).toEqual({
      filePaths: ['p.html'],
      url: 'https://claude.ai/artifact/live',
      title: 'Live',
    });
    const failed = tool({
      toolName: 'Artifact',
      input: { file_path: 'p.html' },
      result: result('see https://claude.ai/help', { isError: true }),
    });
    expect(publishedPage(failed)?.url).toBeNull();
    expect(
      isArtifactPublish(tool({ toolName: 'Artifact', input: { action: 'read', url: 'https://x.example' } })),
    ).toBe(false);
    expect(publishedPage(tool({ toolName: 'Artifact', input: { action: 'list' } }))).toBeNull();
  });
});
