import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import { SAMPLE_IDS } from '@shared/samples';
import { ClientCommandError } from './connection';
import type * as HooksModule from './hooks';
import { clientStore, resetClientStore } from './store';
import { stopTask } from './tasks';

/** sendCommand stand-in: records the commands, fails with `next.error` if set. */
const sent = vi.hoisted(() => ({ commands: [] as unknown[], error: null as ErrorPayload | null }));

vi.mock('./hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof HooksModule>();
  return {
    ...actual,
    sendCommand: (_sessionKey: string | null, cmd: unknown) => {
      sent.commands.push(cmd);
      return sent.error === null ? Promise.resolve({}) : Promise.reject(new ClientCommandError(sent.error));
    },
  };
});

const SESSION_KEY = makeSessionKey(LOCAL_HOST_ID, SAMPLE_IDS.entry);

afterEach(() => {
  sent.commands = [];
  sent.error = null;
  resetClientStore();
});

describe('stopTask (WP-152: one rule for panel, agent card and header chips)', () => {
  it('sends session.stopTask for the entry and resolves true', async () => {
    await expect(stopTask(SESSION_KEY, 'task_1')).resolves.toBe(true);
    expect(sent.commands).toEqual([
      { name: 'session.stopTask', entryId: SAMPLE_IDS.entry, taskId: 'task_1' },
    ]);
    expect(clientStore.getState().notices).toEqual([]);
  });

  it('TASK_NOT_FOUND stays silent (the task ended meanwhile)', async () => {
    sent.error = makeError('TASK_NOT_FOUND', { taskId: 'task_1' });
    await expect(stopTask(SESSION_KEY, 'task_1')).resolves.toBe(false);
    expect(clientStore.getState().notices).toEqual([]);
  });

  it('another error shows one notice per task, however often it is asked', async () => {
    sent.error = makeError('INTERNAL_ERROR');
    await expect(stopTask(SESSION_KEY, 'task_1')).resolves.toBe(false);
    await expect(stopTask(SESSION_KEY, 'task_1')).resolves.toBe(false);
    expect(clientStore.getState().notices.map((notice) => notice.id)).toEqual(['stop-task-task_1']);
  });

  it('an invalid session key sends nothing', async () => {
    await expect(stopTask('nope', 'task_1')).resolves.toBe(false);
    expect(sent.commands).toEqual([]);
  });
});
