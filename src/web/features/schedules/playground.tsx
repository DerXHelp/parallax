import { useEffect, useState, type ReactNode } from 'react';
import { LOCAL_HOST_ID, STANDARD_PROFILE_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import { NO_HOST_FEATURES } from '@shared/model';
import { sampleHostState, sampleIntervalSchedule } from '@shared/samples';
import { useT } from '@web/i18n';
import type { PlaygroundDemo } from '@web/playground/types';
import type { SchedulesSlotProps } from '@web/shell/slots';
import { useConnectionStatus } from '@web/state/hooks';
import { Button } from '@web/ui/button';
import { RunCleanup } from './components/RunCleanup';
import { ScheduleForm } from './components/ScheduleForm';
import { SCHEDULES_SLOTS } from './index';
import { draftOf, newDraft, type ScheduleDraft } from './lib/form';
import {
  DEMO_MODELS,
  DEMO_PLANS,
  DEMO_RUNS,
  demoHostState,
  demoV2Options,
  startScheduleDemo,
  type ScheduleDemoOptions,
} from './lib/demo-host';
import { useScheduleHosts } from './lib/use-schedule-hosts';
import SchedulesDialog from './SchedulesDialog';

/**
 * Playground demos of the dialog "Schedules" (WP-160b, `#playground=schedules/<id>`): the list with
 * every kind of history entry (deferred, paused by the emergency stop, missing profile, failed), a
 * plan's history open, the form of both rhythm kinds, refusals and a computer without plans. All over
 * the FakeHost of "New session" (lib/demo-host.ts) – saving, pausing, "Run now" work like in the app.
 * WP-161: one-off plans (done, missed, ahead), the form of stage 2 (one-off, quick picks with the
 * limit reset, threshold, maximum run time) and the cleanup of the runs' worktrees.
 * `slots` puts the real dialog into the shell demos.
 */

type Request = SchedulesSlotProps['request'];

function useDemo(options: ScheduleDemoOptions): void {
  useEffect(() => {
    const running = startScheduleDemo({ immediate: false, ...options });
    return () => {
      running.stop();
    };
    // The options of one demo never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function Reopen({ children }: { children: (close: () => void) => ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(true);
  return (
    <div className="p-6">
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('schedules.title')}
      </Button>
      {open
        ? children(() => {
            setOpen(false);
          })
        : null}
    </div>
  );
}

function DialogDemo({ request, options = {} }: { request: Request; options?: ScheduleDemoOptions }) {
  useDemo({ models: { [STANDARD_PROFILE_ID]: DEMO_MODELS }, ...options });
  return <Reopen>{(close) => <SchedulesDialog request={request} seq={1} onClose={close} />}</Reopen>;
}

/** The form alone (outside the dialog's list), e.g. a stored interval plan or an invalid draft. */
function FormBox({ initial }: { initial: ScheduleDraft }) {
  const hosts = useScheduleHosts();
  const [key, setKey] = useState(0);
  if (hosts.length === 0) return null;
  return (
    <div className="bg-popover mx-auto mt-6 flex h-[40rem] max-w-3xl flex-col overflow-hidden rounded-lg border shadow-xl">
      <ScheduleForm
        key={key}
        initial={initial}
        hosts={hosts.filter((host) => host.manage)}
        onCancel={() => {
          setKey((value) => value + 1);
        }}
        onSaved={() => {
          setKey((value) => value + 1);
        }}
        onDirtyChange={() => undefined}
      />
    </div>
  );
}

function FormDemo({ initial, options = {} }: { initial: ScheduleDraft; options?: ScheduleDemoOptions }) {
  useDemo({ models: { [STANDARD_PROFILE_ID]: DEMO_MODELS }, ...options });
  return <FormBox initial={initial} />;
}

/** "Clean up…" of "Check dependencies" alone, without the list (WP-161 §G). */
function CleanupBox() {
  const hosts = useScheduleHosts();
  const [key, setKey] = useState(0);
  const host = hosts[0];
  // The checks start at once: only over the demo's own connection (not a previous demo's state).
  const online = useConnectionStatus(host?.hostId ?? LOCAL_HOST_ID) === 'open';
  const schedule = host?.hostState.schedules.find((plan) => plan.id === DEMO_PLANS.deps);
  if (host === undefined || schedule === undefined || !online) return null;
  return (
    <div className="bg-popover mx-auto mt-6 flex h-[40rem] max-w-3xl flex-col overflow-hidden rounded-lg border shadow-xl">
      <RunCleanup
        key={key}
        hostId={host.hostId}
        schedule={schedule}
        zone={host.hostState.timeZone}
        onBack={() => {
          setKey((value) => value + 1);
        }}
        onBusyChange={() => undefined}
        onOpenSession={() => undefined}
      />
    </div>
  );
}

function CleanupDemo({ options }: { options: ScheduleDemoOptions }) {
  useDemo(options);
  return <CleanupBox />;
}

const REPO = 'D:\\work\\sample';
const inRepo = (cwd: string) => (cwd.startsWith(REPO) ? REPO : null);

const INTERVAL_DRAFT = draftOf(
  LOCAL_HOST_ID,
  sampleIntervalSchedule({
    prompt: 'Run the test suite and report failures.',
    worktree: { baseRef: 'main' },
  }),
);

/** A draft the form refuses: times too close, no days; the computer has no zone and no catalog. */
const INVALID_DRAFT: ScheduleDraft = {
  ...newDraft(LOCAL_HOST_ID, { cwd: REPO }),
  name: 'Too often',
  prompt: 'Check the build.',
  times: ['09:00', '09:30'],
  days: [],
};

export const demos: PlaygroundDemo[] = [
  {
    id: 'list',
    title:
      'Schedules – list (next run, deferred, paused by emergency stop, missing profile, live session status)',
    render: () => <DialogDemo request={{ kind: 'schedules' }} options={{ repoRootOf: inRepo }} />,
  },
  {
    id: 'history',
    title: 'Schedules – history with every outcome (request with scheduleId)',
    render: () => (
      <DialogDemo request={{ kind: 'schedules', hostId: LOCAL_HOST_ID, scheduleId: DEMO_PLANS.deps }} />
    ),
  },
  {
    id: 'form-weekly',
    title:
      'Schedules – new plan from "New session" (days and times, worktree in a repository, Auto preselected)',
    render: () => (
      <DialogDemo
        request={{ kind: 'schedules', draft: { cwd: REPO, profileId: STANDARD_PROFILE_ID, worktree: true } }}
        options={{ repoRootOf: inRepo }}
      />
    ),
  },
  {
    id: 'form-interval',
    title: 'Schedules – stored interval plan (every 2 h, worktree from main), computer in another zone',
    render: () => (
      <FormDemo
        initial={INTERVAL_DRAFT}
        options={{ repoRootOf: inRepo, hostState: demoHostState({ timeZone: 'America/New_York' }) }}
      />
    ),
  },
  {
    id: 'form-errors',
    title: 'Schedules – form errors (rhythm rules, no zone, no catalog, refusal MODE_NOT_ALLOWED on save)',
    render: () => (
      <FormDemo
        initial={INVALID_DRAFT}
        options={{
          models: {},
          hostState: demoHostState({ timeZone: null }),
          onCommand: (cmd) =>
            cmd.name === 'schedule.save'
              ? {
                  ok: false,
                  error: makeError('MODE_NOT_ALLOWED', { mode: 'auto', profileId: STANDARD_PROFILE_ID }),
                }
              : undefined,
        }}
      />
    ),
  },
  {
    id: 'list-errors',
    title: 'Schedules – refusals in the list ("Run now" and Delete refused)',
    render: () => (
      <DialogDemo
        request={{ kind: 'schedules' }}
        options={{
          onCommand: (cmd) => {
            if (cmd.name === 'schedule.runNow')
              return { ok: false, error: makeError('CWD_NOT_FOUND', { cwd: REPO }) };
            if (cmd.name === 'schedule.delete') return { ok: false, error: makeError('HOST_UNREACHABLE') };
            return undefined;
          },
        }}
      />
    ),
  },
  {
    id: 'once',
    title:
      'Schedules – one-off plans (done after a threshold, extra usage and a stop; missed; ahead) and 4 run worktrees',
    render: () => <DialogDemo request={{ kind: 'schedules' }} options={demoV2Options(Date.now())} />,
  },
  {
    id: 'form-v2',
    title:
      'Schedules – one-off plan in 1 h (quick picks, "after the limit reset"), threshold, maximum run time, branches of the folder',
    render: () => (
      <DialogDemo
        request={{
          kind: 'schedules',
          draft: { cwd: REPO, profileId: STANDARD_PROFILE_ID, worktree: true, once: true },
        }}
        options={{ ...demoV2Options(Date.now()), repoRootOf: inRepo }}
      />
    ),
  },
  {
    id: 'cleanup',
    title:
      'Schedules – clean up the worktrees of runs (preselected, running, changed files, failed teardown with "Delete anyway")',
    render: () => (
      <CleanupDemo options={demoV2Options(Date.now(), { teardownFails: new Set([DEMO_RUNS.merged]) })} />
    ),
  },
  {
    id: 'empty',
    title: 'Schedules – no plans yet',
    render: () => <DialogDemo request={{ kind: 'schedules' }} options={{ plans: [] }} />,
  },
  {
    id: 'unavailable',
    title: 'Schedules – computer without features.schedules (older Parallax)',
    render: () => (
      <DialogDemo
        request={{ kind: 'schedules' }}
        options={{ hostState: sampleHostState({ features: { ...NO_HOST_FEATURES, schedules: false } }) }}
      />
    ),
  },
];

export const slots = SCHEDULES_SLOTS;
