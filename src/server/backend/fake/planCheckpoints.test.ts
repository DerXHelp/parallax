/**
 * `fake:plan-checkpoints` (WP-130 §3): the flow of `fake:plan` with the plan of the plan template – the
 * decision carries it, the plan file holds it, approve → IMPLEMENTED; the stream is valid fixture
 * format v1 and normalizes schema-true. `fake:plan` keeps its own plan.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SAMPLE_IDS } from '@shared/samples';
import { sessionOpSchema } from '@shared/protocol';
import { fixtureEventSchema, type FixtureEvent } from '../fixture';
import { finalItems, replayLive, signalList } from '../../sessions/normalizer/testing/harness';
import type { PermissionHandler, PermissionRequest } from '../types';
import { createFakeBackend, sequentialIds } from '../fakeBackend';
import { createFakeClaudeIntegration } from './integration';
import { FAKE_PLAN_CHECKPOINTS, FAKE_PLAN_CHECKPOINTS_KEYWORD, initialPlanText } from './planCheckpoints';

const launch = await createFakeClaudeIntegration().launchSpecFor('standard', SAMPLE_IDS.entry);
const filesRoot = mkdtempSync(path.join(os.tmpdir(), 'parallax-fake-files-checkpoints-'));
afterAll(() => {
  rmSync(filesRoot, { recursive: true, force: true });
});

async function run(
  keyword: string,
): Promise<{ plans: PermissionRequest[]; messages: unknown[]; root: string }> {
  const root = mkdtempSync(path.join(filesRoot, 'run-'));
  const plans: PermissionRequest[] = [];
  const approve: PermissionHandler = (req) => {
    if (req.toolName !== 'ExitPlanMode') {
      return Promise.resolve({
        behavior: 'allow',
        updatedInput: req.input,
        decisionClassification: 'user_temporary',
      });
    }
    plans.push(req);
    return Promise.resolve({
      behavior: 'allow',
      updatedInput: req.input,
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
  };
  const backend = createFakeBackend({ ids: sequentialIds(), filesRoot: root });
  const agent = backend.start({
    entryId: SAMPLE_IDS.entry,
    cwd: 'D:\\work\\fake',
    launch,
    resumeSessionId: null,
    model: null,
    permissionMode: null,
    effort: null,
    promptSuggestions: false,
    canUseTool: approve,
    onElicitation: () => Promise.resolve({ action: 'accept', content: null }),
  });
  const handle = backend.sessions[0];
  if (handle === undefined) throw new Error('no handle');
  const messages: unknown[] = [];
  const consumed = (async () => {
    for await (const event of agent.events) if (event.type === 'message') messages.push(event.message);
  })();
  agent.send({
    uuid: '00000000-0000-4000-b000-000000000001',
    content: [{ type: 'text', text: keyword }],
    priority: 'next',
  });
  await backend.settle();
  await agent.close();
  await consumed;
  expect(handle.diagnostics).toEqual([]);
  return { plans, messages, root };
}

describe('fake:plan-checkpoints', () => {
  it('initialPlanText: only the checkpoints keyword has its own first plan', () => {
    expect(initialPlanText(FAKE_PLAN_CHECKPOINTS_KEYWORD)).toBe(FAKE_PLAN_CHECKPOINTS);
    expect(initialPlanText('fake:plan')).toBeNull();
  });

  it('the plan has the template sections: a decision, open questions, a risk, a verification', () => {
    for (const heading of ['## Zu entscheiden', '## Offene Fragen', '## Risiken', '## Prüfung']) {
      expect(FAKE_PLAN_CHECKPOINTS.split('\n')).toContain(heading);
    }
  });

  it('decision and plan file carry the checkpoint plan; approve → IMPLEMENTED; fixture format v1', async () => {
    const { plans, messages, root } = await run('fake:plan-checkpoints');
    expect(plans).toHaveLength(1);
    const input = plans[0]?.input ?? {};
    expect(input.plan).toBe(FAKE_PLAN_CHECKPOINTS);
    expect(typeof input.planFilePath).toBe('string');
    expect(String(input.planFilePath).startsWith(root)).toBe(true);
    expect(readFileSync(String(input.planFilePath), 'utf8')).toBe(FAKE_PLAN_CHECKPOINTS);

    const ev: FixtureEvent[] = messages.map((payload, i) => ({
      seq: i + 1,
      tMs: i * 10,
      kind: 'message',
      payload,
    }));
    for (const event of ev) expect(fixtureEventSchema.safeParse(event).success).toBe(true);
    const r = replayLive({ events: ev });
    for (const op of r.steps.flatMap((s) => s.ops)) expect(sessionOpSchema.parse(op)).toStrictEqual(op);
    expect(r.normalizer.unknownCounts).toEqual({});
    const results = signalList(r).filter((s) => s.type === 'turn_result');
    expect(results.map((s) => s.outcome)).toEqual(['success']);
    const texts = Object.values(finalItems(r))
      .flat()
      .flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));
    expect(texts.at(-1)).toBe('IMPLEMENTED');
  });

  it('fake:plan keeps its own plan', async () => {
    const { plans } = await run('fake:plan');
    expect(plans[0]?.input.plan).not.toBe(FAKE_PLAN_CHECKPOINTS);
    expect(String(plans[0]?.input.plan)).toContain('## Plan');
  });
});
