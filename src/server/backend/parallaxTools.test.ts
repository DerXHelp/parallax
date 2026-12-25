import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { makeError } from '@shared/errors';
import { createParallaxServer, projectsText, startResultText } from './parallaxTools';
import type { HostStartResult, HostTools } from './types';

const OK: HostStartResult = {
  ok: true,
  title: 'garden',
  folder: 'D:\\work\\garden',
  folderCreated: true,
  startError: null,
  remote: 'connected',
  remoteError: null,
  sessionUrl: 'https://claude.ai/code/session_x',
};

describe('parallaxTools (WP-165)', () => {
  it('start_session always asks: server policy and destructive annotation, always loaded', () => {
    const tools: HostTools = {
      listProjects: () => ({ folders: [], parents: [], truncated: false }),
      startSession: () => Promise.resolve(OK),
    };
    const define = vi.fn(tool);
    const server = createParallaxServer({ createSdkMcpServer, tool: define as typeof tool }, tools);
    expect(server).toMatchObject({
      type: 'sdk',
      name: 'parallax',
      tools: [{ name: 'start_session', permission_policy: 'always_ask' }],
    });
    const extras = Object.fromEntries(define.mock.calls.map((call) => [call[0], call[4]]));
    expect(extras.start_session).toMatchObject({
      alwaysLoad: true,
      annotations: { destructiveHint: true, readOnlyHint: false },
    });
    expect(extras.list_projects).toMatchObject({ annotations: { readOnlyHint: true } });
  });

  it('names link, failure and refusal', () => {
    expect(startResultText(OK)).toEqual({
      isError: false,
      text: expect.stringContaining('https://claude.ai/code/session_x') as string,
    });
    const failed = startResultText({
      ...OK,
      remote: 'failed',
      remoteError: makeError('REMOTE_CONTROL_AUTH'),
      sessionUrl: null,
    });
    expect(failed.text).toContain('REMOTE_CONTROL_AUTH');
    expect(startResultText({ ...OK, startError: makeError('CLAUDE_SPAWN_FAILED') }).isError).toBe(true);
    expect(startResultText({ ok: false, refusal: { reason: 'folder_missing' } })).toMatchObject({
      isError: true,
      text: expect.stringContaining('create_folder') as string,
    });
  });

  it('lists projects as JSON, or says that there are none', () => {
    expect(projectsText({ folders: [], parents: [], truncated: false })).toContain('no projects');
    const text = projectsText({
      folders: ['D:\\work\\a'],
      parents: [{ folder: 'D:\\work', projects: 1 }],
      truncated: false,
    });
    expect(JSON.parse(text)).toEqual({
      parent_folders: [{ folder: 'D:\\work', projects: 1 }],
      projects: ['D:\\work\\a'],
    });
  });
});
