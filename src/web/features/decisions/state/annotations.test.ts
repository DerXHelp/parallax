import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { Command } from '@shared/protocol';
import { sampleDecisions, sampleId, samplePlanAnnotation } from '@shared/samples';
import { translate, type TranslationKey, type TranslationParams } from '@web/i18n';
import type * as HooksModule from '@web/state/hooks';
import { getDraft, resetDraftStore, setDraft } from '../../composer/state/drafts';
import type { AnnotationDraft } from '../lib/annotation-draft';
import { approveWithHints, needsApproveConfirm } from '../lib/approve';
import { revisePlan, revisePlanReporting } from '../lib/revise';
import { resetDecisionBarState } from './bar-store';
import { getDecisionDraft, setDecisionDraft } from './decision-drafts';
import {
  getPlanAnnotations,
  resetPlanAnnotations,
  SAVE_WAIT_MS,
  savePlanAnnotations,
  SETTLE_AFTER_ACK_MS,
  whenPlanAnnotationsSaved,
} from './annotations';

/** sendCommand stand-in: the test answers each command. */
const control = vi.hoisted(() => ({
  open: [] as { cmd: Command; resolve: () => void; reject: (error: Error) => void }[],
}));

vi.mock('@web/state/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof HooksModule>();
  return {
    ...actual,
    sendCommand: (_sessionKey: string, cmd: Command) =>
      new Promise<Record<string, never>>((resolve, reject) => {
        control.open.push({
          cmd,
          resolve: () => {
            resolve({});
          },
          reject,
        });
      }),
  };
});

const KEY = makeSessionKey(LOCAL_HOST_ID, sampleId('en', 1));
const note = samplePlanAnnotation();
const t = (key: TranslationKey, params?: TranslationParams) => translate('en', key, params);

afterEach(() => {
  control.open = [];
  resetPlanAnnotations();
  resetDecisionBarState();
  resetDraftStore();
  localStorage.clear();
  vi.useRealTimers();
});

function sentNames(): string[] {
  return control.open.map((entry) => entry.cmd.name);
}

/** The plan answer of the n-th command (a `decision.respond`). */
function answerOf(index: number) {
  const cmd = control.open[index]?.cmd;
  return cmd?.name === 'decision.respond' && cmd.response.kind === 'plan' ? cmd.response.response : null;
}

describe('plan annotations overlay (WP-93)', () => {
  it('shows the change at once and keeps it after the ack until the decision carries it', async () => {
    const before = sampleDecisions.plan();
    const saved = savePlanAnnotations(KEY, before, [note]);
    expect(getPlanAnnotations(before)).toEqual([note]);
    control.open[0]?.resolve();
    await expect(saved).resolves.toBe(true);
    // The ack came before the echo: still this window's list, not the old one.
    expect(getPlanAnnotations(before)).toEqual([note]);
    // The echo (a copy, as parsed from the wire): the server's list is shown.
    const echoed = sampleDecisions.plan({ annotations: [{ ...note }] });
    expect(getPlanAnnotations(echoed)).toBe(echoed.annotations);
  });

  it('without an echo the server list wins after SETTLE_AFTER_ACK_MS', async () => {
    vi.useFakeTimers();
    const decision = sampleDecisions.plan();
    const saved = savePlanAnnotations(KEY, decision, [note]);
    control.open[0]?.resolve();
    await saved;
    expect(getPlanAnnotations(decision)).toEqual([note]);
    vi.advanceTimersByTime(SETTLE_AFTER_ACK_MS);
    expect(getPlanAnnotations(decision)).toEqual([]);
  });

  it('WP-140 review: a changed replacement alone is a change – the old one is not shown after the ack', async () => {
    const before = samplePlanAnnotation({ kind: 'replace', quote: 'hello.txt', replacement: 'greeting.txt' });
    const decision = sampleDecisions.plan({ annotations: [before] });
    const edited = { ...before, replacement: 'welcome.txt' };
    const saved = savePlanAnnotations(KEY, decision, [edited]);
    control.open[0]?.resolve();
    await expect(saved).resolves.toBe(true);
    // The ack came, the echo not yet: the decision still carries the old replacement.
    expect(getPlanAnnotations(decision)).toEqual([edited]);
    const echoed = sampleDecisions.plan({ annotations: [{ ...edited }] });
    expect(getPlanAnnotations(echoed)).toBe(echoed.annotations);
  });

  it('a refused change shows the server list again; a newer change is not settled by an older one', async () => {
    const decision = sampleDecisions.plan();
    const refused = savePlanAnnotations(KEY, decision, [note]);
    control.open[0]?.reject(new Error('offline'));
    await expect(refused).resolves.toBe(false);
    expect(getPlanAnnotations(decision)).toEqual([]);

    vi.useFakeTimers();
    const other = samplePlanAnnotation({ id: 'pa_2' });
    const first = savePlanAnnotations(KEY, decision, [note]);
    const second = savePlanAnnotations(KEY, decision, [note, other]);
    control.open[1]?.resolve();
    await first;
    vi.advanceTimersByTime(SETTLE_AFTER_ACK_MS);
    expect(getPlanAnnotations(decision)).toEqual([note, other]);
    control.open[2]?.resolve();
    await second;
    expect(getPlanAnnotations(decision)).toEqual([note, other]);
  });
});

describe('answers wait for a change on its way (WP-140 review)', () => {
  it('whenPlanAnnotationsSaved: at once without a change; after the ack or a refusal; false after the limit', async () => {
    const decision = sampleDecisions.plan();
    await expect(whenPlanAnnotationsSaved(decision)).resolves.toBe(true);
    void savePlanAnnotations(KEY, decision, [note]);
    const acked = whenPlanAnnotationsSaved(decision);
    control.open[0]?.resolve();
    await expect(acked).resolves.toBe(true);

    void savePlanAnnotations(KEY, decision, [note, samplePlanAnnotation({ id: 'pa_2' })]);
    const refused = whenPlanAnnotationsSaved(decision);
    control.open[1]?.reject(new Error('offline'));
    await expect(refused).resolves.toBe(true);

    vi.useFakeTimers();
    void savePlanAnnotations(KEY, decision, [note]);
    const late = whenPlanAnnotationsSaved(decision);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    await expect(late).resolves.toBe(false);
  });

  it('"Implement with notes" goes out only after the server has the annotation (the record matches)', async () => {
    const decision = sampleDecisions.plan();
    void savePlanAnnotations(KEY, decision, [note]);
    const answer = approveWithHints(KEY, decision, { mode: 'auto', fresh: false }, t);
    await Promise.resolve();
    expect(sentNames()).toEqual(['decision.annotatePlan']);
    control.open[0]?.resolve();
    await vi.waitFor(() => {
      expect(sentNames()).toEqual(['decision.annotatePlan', 'decision.respond']);
    });
    const response = answerOf(1);
    expect(response?.behavior).toBe('approve');
    expect(response?.behavior === 'approve' ? response.editedPlan : null).toContain(note.comment);
    control.open[1]?.resolve();
    await expect(answer).resolves.toEqual({ ok: true });
  });

  it('"Keep planning" waits too; without an ack in time nothing goes out (COMMAND_TIMEOUT)', async () => {
    const decision = sampleDecisions.plan();
    void savePlanAnnotations(KEY, decision, [note]);
    const revised = revisePlan(KEY, decision, t);
    await Promise.resolve();
    expect(sentNames()).toEqual(['decision.annotatePlan']);
    control.open[0]?.resolve();
    await vi.waitFor(() => {
      expect(sentNames()).toEqual(['decision.annotatePlan', 'decision.respond']);
    });
    const response = answerOf(1);
    expect(response?.behavior === 'revise' ? response.feedback : null).toContain(note.comment);
    control.open[1]?.resolve();
    await expect(revised).resolves.toBe(true);

    vi.useFakeTimers();
    const other = sampleDecisions.plan({ id: sampleId('dc', 9) });
    void savePlanAnnotations(KEY, other, [note]);
    const reporting = revisePlanReporting(KEY, other, t);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    await expect(reporting).resolves.toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'COMMAND_TIMEOUT' }) as unknown,
    });
    expect(sentNames().slice(2)).toEqual(['decision.annotatePlan']);
  });
});

describe('nothing typed is lost with an answer (WP-167)', () => {
  const OPEN_COMMENT: AnnotationDraft = {
    id: null,
    kind: 'comment',
    block: 1,
    quote: '',
    prefix: '',
    suffix: '',
    text: 'Still writing this',
    replacement: '',
    initial: { text: '', replacement: '' },
  };

  /** Answers every command that is sent, `before` runs with the plan answer still on its way. */
  async function answerAll(before: () => void): Promise<void> {
    await vi.waitFor(() => {
      expect(sentNames()).toContain('decision.respond');
    });
    before();
    for (const entry of control.open) entry.resolve();
  }

  it('the composer keeps what the user typed while the answer was on its way', async () => {
    const decision = sampleDecisions.plan({ annotations: [note] });
    const answers = [
      () => revisePlan(KEY, decision, t),
      () => revisePlanReporting(KEY, decision, t),
      () => approveWithHints(KEY, decision, { mode: 'auto', fresh: false }, t),
    ];
    for (const answer of answers) {
      control.open = [];
      setDraft(KEY, 'sent text');
      const changed = answer();
      await answerAll(() => {
        setDraft(KEY, 'sent text and more');
      });
      await changed;
      expect(getDraft(KEY)).toBe('sent text and more');

      control.open = [];
      setDraft(KEY, 'sent text');
      const unchanged = answer();
      await answerAll(() => undefined);
      await unchanged;
      expect(getDraft(KEY)).toBe('');
    }
  });

  it('a comment still open in the plan counts as unsent, is saved first and goes along', async () => {
    const decision = sampleDecisions.plan();
    expect(needsApproveConfirm(KEY, decision)).toBe(false);
    setDecisionDraft(KEY, decision.id, 'planComment', { ...OPEN_COMMENT, text: ' ' });
    expect(needsApproveConfirm(KEY, decision)).toBe(false);
    setDecisionDraft(KEY, decision.id, 'planComment', OPEN_COMMENT);
    expect(needsApproveConfirm(KEY, decision)).toBe(true);

    const revised = revisePlan(KEY, decision, t);
    expect(sentNames()).toEqual(['decision.annotatePlan']);
    control.open[0]?.resolve();
    await vi.waitFor(() => {
      expect(sentNames()).toHaveLength(2);
    });
    const response = answerOf(1);
    expect(response?.behavior === 'revise' ? response.feedback : null).toContain('Still writing this');
    control.open[1]?.resolve();
    await expect(revised).resolves.toBe(true);
    expect(getDecisionDraft(decision.id, 'planComment')).toBeNull();
  });

  it('a refused comment is back in the editor and nothing is answered', async () => {
    const decision = sampleDecisions.plan();
    setDecisionDraft(KEY, decision.id, 'planComment', OPEN_COMMENT);
    const revised = revisePlan(KEY, decision, t);
    control.open[0]?.reject(new Error('offline'));
    await expect(revised).resolves.toBe(false);
    expect(sentNames()).toEqual(['decision.annotatePlan']);
    expect(getDecisionDraft(decision.id, 'planComment')).toEqual(OPEN_COMMENT);
  });
});
