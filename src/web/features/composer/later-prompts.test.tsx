import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import { laterPromptSchema, type HostState, type LaterPrompt } from '@shared/model';
import {
  SAMPLE_IDS,
  sampleBlobId,
  sampleBlobRef,
  sampleId,
  sampleItems,
  sampleRateLimitInfo,
} from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { formatDuration } from '@web/i18n/format';
import { refreshClock } from '@web/state/clock';
import { resetClientStore } from '@web/state/store';
import { DEMO_ENTRIES, demoHostState, type DemoEntry } from '../decisions/lib/demo-data';
import { renderWithHost, type Harness } from '../decisions/lib/testing';
import { Composer } from './Composer';
import { addAttachmentRefs, getAttachments, resetAttachments } from './state/attachments';
import { getDraftInput, getPastes, resetDraftStore, setDraft } from './state/drafts';

/** WP-161 §2 C/D: "Send later", the bar of scheduled messages, the banner's action, the stop hint. */

// UI tests with many key strokes (docs/wp/FLAKES.md): keep a margin under parallel load.
vi.setConfig({ testTimeout: 60_000 });

let harness: Harness | null = null;

afterEach(() => {
  harness?.stop();
  harness = null;
  resetClientStore();
  resetDraftStore();
  resetAttachments();
  setLanguage('en');
  localStorage.clear();
});

const HOUR = 3_600_000;

function withLater(): HostState {
  const base = demoHostState();
  return { ...base, features: { ...base.features, schedulesV2: true } };
}

type OnCommand = Parameters<typeof renderWithHost>[1]['onCommand'];

async function start(
  entry: DemoEntry = 'idle',
  options: { hostState?: HostState; onCommand?: OnCommand } = {},
): Promise<Harness> {
  refreshClock();
  const h = renderWithHost((key) => <Composer sessionKey={key(entry)} />, {
    entries: [entry],
    hostState: options.hostState ?? withLater(),
    onCommand: options.onCommand,
  });
  harness = h;
  await screen.findByRole('button', { name: /^Modell?: Haiku$/ });
  return h;
}

function textbox(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: /^(Message to Claude|Nachricht an Claude)$/,
  });
}

function sendMenuButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-action="send-menu"]');
}

async function openSendLater(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: 'More send options' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Send later…' }));
  return popover();
}

async function popover(): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-slot="send-later"]');
    if (found === null) throw new Error('no "Send later"');
    return found;
  });
}

function laterPrompt(n: number, p: Partial<LaterPrompt> = {}): LaterPrompt {
  return laterPromptSchema.parse({
    id: sampleId('lp', n),
    text: `Please check the build ${String(n)}`,
    sendAt: new Date(Date.now() + n * HOUR).toISOString(),
    createdAt: new Date(Date.now() - HOUR).toISOString(),
    ...p,
  });
}

function bar(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-slot="later-prompts"]');
  if (found === null) throw new Error('no bar');
  return found;
}

async function barLoaded(): Promise<HTMLElement> {
  return waitFor(bar);
}

describe('"Send later" at the send button', () => {
  it('without the feature the composer stays as it was: no arrow, "Send now" its own button', async () => {
    await start('working', { hostState: demoHostState() });
    expect(sendMenuButton()).toBeNull();
    expect(screen.getByRole('button', { name: 'Send now' })).toBeTruthy();
  });

  it('idle: the arrow offers "Send later…" only; not for a command or a side question', async () => {
    await start();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More send options' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Send later…']);
    await user.keyboard('{Escape}');
    await user.type(textbox(), '/compact');
    expect(sendMenuButton()).toBeNull();
    await user.clear(textbox());
    expect(sendMenuButton()).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Side question (not part of the conversation)' }));
    expect(sendMenuButton()).toBeNull();
  });

  it('while Claude works "Send now" moves into the menu (priority now)', async () => {
    const h = await start('working');
    expect(document.querySelector('button[data-action="send-now"]')).toBeNull();
    const user = userEvent.setup();
    await user.type(textbox(), 'stop and fix the test');
    await user.click(screen.getByRole('button', { name: 'More send options' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Send now', 'Send later…']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Send now' }));
    await waitFor(() => {
      expect(h.commands('session.sendPrompt').map((cmd) => [cmd.prompt.text, cmd.priority])).toEqual([
        ['stop and fix the test', 'now'],
      ]);
    });
  });

  it('"In 1 h" schedules text, pasted texts and attachments; the field empties, the bar shows it', async () => {
    const h = await start();
    const key = h.key('idle');
    const log = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`).join('\n');
    act(() => {
      setDraft(key, 'Please check [#1 · 40 lines]', [{ id: 1, token: '[#1 · 40 lines]', text: log }]);
      addAttachmentRefs(key, [sampleBlobRef()]);
    });
    const user = userEvent.setup();
    const content = await openSendLater(user);
    expect(within(content).getByRole('button', { name: 'In 1 h' }).getAttribute('aria-pressed')).toBe('true');
    expect(content.textContent).toContain('Time of this window');
    await user.click(within(content).getByRole('button', { name: 'Schedule' }));
    await waitFor(() => {
      expect(h.commands('session.schedulePrompt')).toHaveLength(1);
    });
    const [cmd] = h.commands('session.schedulePrompt');
    expect(cmd?.prompt).toEqual({
      text: `Please check ${log}`,
      attachments: [{ blobId: sampleBlobRef().blobId }],
      pastes: [log],
    });
    expect(cmd?.when.kind).toBe('at');
    const sendAt = cmd?.when.kind === 'at' ? Date.parse(cmd.when.sendAt) : 0;
    expect(sendAt - Date.now()).toBeGreaterThan(HOUR - 2 * 60_000);
    expect(sendAt - Date.now()).toBeLessThanOrEqual(HOUR + 60_000);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="send-later-popover"]')).toBeNull();
    });
    expect(getDraftInput(key)).toBe('');
    expect(getAttachments(key)).toEqual([]);
    expect(h.commands('session.sendPrompt')).toEqual([]);
    const row = within(await barLoaded()).getByText(/^Scheduled message · /);
    expect(row).toBeTruthy();
    expect(bar().textContent).toContain('“Please check');
  });

  it('a time too soon cannot be scheduled; a refusal of the computer shows in the popover', async () => {
    const h = await start('idle', {
      onCommand: (cmd) =>
        cmd.name === 'session.schedulePrompt'
          ? { ok: false, error: makeError('VALIDATION_FAILED', { field: 'when' }) }
          : undefined,
    });
    const user = userEvent.setup();
    await user.type(textbox(), 'run the nightly checks');
    const content = await openSendLater(user);
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    const today = `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fireEvent.change(within(content).getByLabelText('Date'), { target: { value: today } });
    fireEvent.change(within(content).getByLabelText('Time'), { target: { value: '00:00' } });
    expect(content.textContent).toContain('Pick a time at least 10 seconds ahead.');
    const schedule = within(content).getByRole<HTMLButtonElement>('button', { name: 'Schedule' });
    expect(schedule.disabled).toBe(true);
    await user.click(within(content).getByRole('button', { name: /^Tomorrow 9:00/ }));
    expect(schedule.disabled).toBe(false);
    await user.click(schedule);
    const alert = await within(content).findByRole('alert');
    expect(alert.textContent).toBe('This time is not possible (any more) – pick another one.');
    expect(h.commands('session.schedulePrompt')).toHaveLength(1);
    // Nothing was lost.
    expect(textbox().value).toBe('run the nightly checks');
  });

  it('"After the limit reset" only while a limit is known (when: afterReset)', async () => {
    const h = await start();
    const user = userEvent.setup();
    await user.type(textbox(), 'continue with step 3');
    let content = await openSendLater(user);
    expect(within(content).queryByRole('button', { name: /^After the limit reset/ })).toBeNull();
    await user.click(within(content).getByRole('button', { name: 'Cancel' }));
    const until = new Date(Date.now() + 2 * HOUR).toISOString();
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.idle, {}, { rateLimitedUntil: until });
      h.host.pushOps(DEMO_ENTRIES.idle, [
        { op: 'detail.patch', patch: { rateLimit: sampleRateLimitInfo({ resetsAt: until }) } },
      ]);
    });
    content = await openSendLater(user);
    await user.click(within(content).getByRole('button', { name: /^After the limit reset \(≈ / }));
    expect(content.textContent).toContain('Sends once the limit is over');
    await user.click(within(content).getByRole('button', { name: 'Schedule' }));
    await waitFor(() => {
      expect(h.commands('session.schedulePrompt').map((cmd) => cmd.when)).toEqual([{ kind: 'afterReset' }]);
    });
  });

  it('the rate-limit banner opens it with "After the limit reset" chosen; an empty field gets the focus', async () => {
    const h = await start();
    const until = new Date(Date.now() + 2 * HOUR).toISOString();
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.idle, {}, { rateLimitedUntil: until });
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Own message after the reset…' }));
    const content = await popover();
    expect(
      within(content)
        .getByRole('button', { name: /^After the limit reset/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(content.textContent).toContain('Write the message in the message field first.');
    await waitFor(() => {
      expect(document.activeElement).toBe(textbox());
    });
    // Writing keeps the popover open; then it can be scheduled.
    await user.type(textbox(), 'go on with the release');
    expect(document.querySelector('[data-slot="send-later"]')).not.toBeNull();
    await user.click(within(content).getByRole('button', { name: 'Schedule' }));
    await waitFor(() => {
      expect(h.commands('session.schedulePrompt').map((cmd) => [cmd.prompt.text, cmd.when])).toEqual([
        ['go on with the release', { kind: 'afterReset' }],
      ]);
    });
  });

  it('German', async () => {
    setLanguage('de');
    await start();
    const user = userEvent.setup();
    await user.type(textbox(), 'Hallo');
    await user.click(screen.getByRole('button', { name: 'Weitere Sendeoptionen' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Später senden…' }));
    const content = await popover();
    expect(within(content).getByRole('button', { name: 'In 1 h' })).toBeTruthy();
    expect(within(content).getByRole('button', { name: 'Planen' })).toBeTruthy();
  });
});

describe('bar of the scheduled messages', () => {
  it('one message: line with its time and preview; "Send now" and "Discard"', async () => {
    const h = await start();
    act(() => {
      h.host.setLaterPrompts(DEMO_ENTRIES.idle, [laterPrompt(1)]);
    });
    const element = await barLoaded();
    expect(element.textContent).toMatch(/^Scheduled message · /);
    expect(element.textContent).toContain('“Please check the build 1”');
    const user = userEvent.setup();
    await user.click(within(element).getByRole('button', { name: 'Send now' }));
    await waitFor(() => {
      expect(h.commands('session.laterPrompt').map((cmd) => cmd.action)).toEqual(['sendNow']);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="later-prompts"]')).toBeNull();
    });
  });

  it('several: a compact line that opens the list; held ones name their reason, without "Edit"', async () => {
    const h = await start();
    act(() => {
      h.host.setLaterPrompts(DEMO_ENTRIES.idle, [
        laterPrompt(1),
        laterPrompt(2, { held: 'late', sendAt: new Date(Date.now() - 2 * HOUR).toISOString() }),
        laterPrompt(3, { held: 'stop' }),
        laterPrompt(4, { held: 'failed', error: makeError('SESSION_ARCHIVED') }),
      ]);
    });
    const element = await barLoaded();
    const summary = element.querySelector('[data-slot="later-prompts-summary"]');
    expect(summary?.textContent).toMatch(/^4 scheduled messages·next .+·3 held$/);
    expect(element.querySelectorAll('[data-slot="later-prompt"]')).toHaveLength(0);
    const user = userEvent.setup();
    await user.click(within(element).getByRole('button', { name: 'Show the scheduled messages' }));
    const rows = [...element.querySelectorAll<HTMLElement>('[data-slot="later-prompt"]')];
    expect(rows.map((row) => row.dataset.held ?? null)).toEqual(['late', null, 'stop', 'failed']);
    const reasons = rows.map(
      (row) => row.querySelector('[data-slot="later-prompt-reason"]')?.textContent ?? null,
    );
    expect(reasons[0]).toBe('Missed – send now?');
    expect(reasons[1]).toBeNull();
    expect(reasons[2]).toBe('Held (emergency stop)');
    expect(reasons[3]).toMatch(/^Not sent: /);
    expect(rows.map((row) => within(row).queryByRole('button', { name: 'Edit' }) !== null)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    const held = rows[2];
    if (held === undefined) throw new Error('no row');
    await user.click(within(held).getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(h.commands('session.laterPrompt').map((cmd) => [cmd.laterId, cmd.action])).toEqual([
        [sampleId('lp', 3), 'discard'],
      ]);
    });
  });

  it('"Edit": text, pasted texts and attachments come back; a draft stays in front', async () => {
    const h = await start();
    const key = h.key('idle');
    const log = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`).join('\n');
    act(() => {
      h.host.setLaterPrompts(DEMO_ENTRIES.idle, [
        laterPrompt(1, { text: `See ${log}`, pastes: [log], attachments: [sampleBlobRef()] }),
      ]);
      setDraft(key, 'my draft');
    });
    const user = userEvent.setup();
    await user.click(within(await barLoaded()).getByRole('button', { name: 'Edit' }));
    await waitFor(() => {
      expect(getDraftInput(key)).toBe('my draft\n\nSee [#1 · 40 lines]');
    });
    expect(getPastes(key).map((paste) => paste.text)).toEqual([log]);
    expect(getAttachments(key).map((a) => [a.status, a.ref?.blobId])).toEqual([
      ['done', sampleBlobRef().blobId],
    ]);
    expect(h.commands('session.laterPrompt').map((cmd) => cmd.action)).toEqual(['take']);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="later-prompts"]')).toBeNull();
    });
    expect(document.activeElement).toBe(textbox());
  });

  it('"Edit" takes nothing when the attachments together would exceed their limit', async () => {
    const h = await start();
    const key = h.key('idle');
    act(() => {
      h.host.setLaterPrompts(DEMO_ENTRIES.idle, [laterPrompt(1, { attachments: [sampleBlobRef()] })]);
      addAttachmentRefs(
        key,
        Array.from({ length: LIMITS.attachmentsMax }, (_, i) =>
          sampleBlobRef({ blobId: sampleBlobId(100 + i) }),
        ),
      );
    });
    const user = userEvent.setup();
    await user.click(within(await barLoaded()).getByRole('button', { name: 'Edit' }));
    expect(h.commands('session.laterPrompt')).toEqual([]);
    expect(document.querySelector('[data-slot="later-prompts"]')).not.toBeNull();
  });
});

describe('a run Parallax stopped (scheduledRun.stopped)', () => {
  it('says so above the field until the user writes; not while Claude works', async () => {
    const h = await start();
    const stoppedAt = new Date(Date.now() - 60_000).toISOString();
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.idle, {
        scheduledRun: {
          scheduleId: SAMPLE_IDS.schedule,
          dueAt: stoppedAt,
          stopped: { at: stoppedAt, minutes: 60 },
        },
      });
    });
    const hint = () => document.querySelector('[data-slot="composer-run-stopped"]');
    await waitFor(() => {
      expect(hint()?.textContent).toBe(
        `Stopped by Parallax – the plan’s maximum run time (${formatDuration(HOUR, 'en')}) was reached.`,
      );
    });
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.idle, {}, { runState: 'working' });
    });
    expect(hint()).toBeNull();
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.idle, {}, { runState: 'idle' });
    });
    expect(hint()).not.toBeNull();
    act(() => {
      h.host.pushOps(DEMO_ENTRIES.idle, [
        {
          op: 'item.upsert',
          item: sampleItems.userMessage({
            id: 'own-after-stop',
            order: 50_000,
            at: new Date().toISOString(),
          }),
        },
      ]);
    });
    expect(hint()).toBeNull();
  });
});
