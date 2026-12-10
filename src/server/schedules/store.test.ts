import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import { sampleId, sampleSchedule, sampleScheduleRun, sampleTime } from '@shared/samples';
import { SCHEDULES_FILE, schedulesFileSchema, type ScheduleRun } from '@shared/schedules';
import { makeTempHome } from '../http/testServer';
import { createStoreWarnings } from '../store/jsonStore';
import { createMemoryScheduleStore, emptySchedulesFile, openScheduleStore, trimRuns } from './store';

const history = (n: number): ScheduleRun[] =>
  Array.from({ length: n }, (_, i) =>
    sampleScheduleRun({ id: sampleId('sr', i + 1), dueAt: sampleTime(i * 60), at: sampleTime(i * 60) }),
  );

describe('trimRuns', () => {
  it(`keeps the newest ${LIMITS.scheduleRunsMax} runs of every plan, untouched below`, () => {
    const plan = sampleSchedule();
    const file = {
      ...emptySchedulesFile(),
      schedules: [plan],
      runs: { [plan.id]: history(LIMITS.scheduleRunsMax + 3) },
    };
    const trimmed = trimRuns(file).runs[plan.id] ?? [];
    expect(trimmed).toHaveLength(LIMITS.scheduleRunsMax);
    expect(trimmed[0]?.id).toBe(sampleId('sr', 4));
    expect(trimmed.at(-1)?.id).toBe(sampleId('sr', LIMITS.scheduleRunsMax + 3));
    const small = { ...file, runs: { [plan.id]: history(3) } };
    expect(trimRuns(small)).toBe(small);
  });
});

describe('createMemoryScheduleStore', () => {
  it('validates, cuts the history and counts only real changes', () => {
    const store = createMemoryScheduleStore({ schedules: [sampleSchedule()] });
    expect(store.update((file) => file)).toBe(store.get());
    expect(store.writes).toBe(0);
    store.update((file) => ({
      ...file,
      runs: { [sampleSchedule().id]: history(LIMITS.scheduleRunsMax + 1) },
    }));
    expect(store.writes).toBe(1);
    expect(store.get().runs[sampleSchedule().id]).toHaveLength(LIMITS.scheduleRunsMax);
    expect(() =>
      store.update((file) => ({ ...file, schedules: [{ ...sampleSchedule(), name: '' }] })),
    ).toThrow();
  });
});

describe('openScheduleStore (schedules.json)', () => {
  it('starts empty, writes atomically and reads back', async () => {
    const home = await makeTempHome('schedules-');
    const store = await openScheduleStore({ home, debounceMs: 60_000 });
    expect(store.get()).toEqual(emptySchedulesFile());
    const plan = sampleSchedule();
    store.update((file) => ({
      ...file,
      schedules: [plan],
      runs: { [plan.id]: history(LIMITS.scheduleRunsMax + 2) },
    }));
    await store.flush();
    const raw = schedulesFileSchema.parse(
      JSON.parse(await readFile(path.join(home, SCHEDULES_FILE), 'utf8')),
    );
    expect(raw.schedules).toEqual([plan]);
    expect(raw.runs[plan.id]).toHaveLength(LIMITS.scheduleRunsMax);
    await store.close();
    const again = await openScheduleStore({ home });
    expect(again.get().schedules).toEqual([plan]);
    await again.close();
  });

  it('an unchanged update writes nothing', async () => {
    const home = await makeTempHome('schedules-');
    const store = await openScheduleStore({ home, debounceMs: 0 });
    store.update((file) => file);
    await store.flush();
    await store.close();
    expect(await readdir(home)).not.toContain(SCHEDULES_FILE);
  });

  it('a corrupt file goes to quarantine with a host warning, the planner starts empty', async () => {
    const home = await makeTempHome('schedules-');
    await writeFile(path.join(home, SCHEDULES_FILE), '{"schemaVersion":1,"schedules":[', 'utf8');
    const warnings = createStoreWarnings();
    const store = await openScheduleStore({ home, warnings });
    expect(store.get()).toEqual(emptySchedulesFile());
    expect(warnings.list().map((w) => [w.error.code, w.error.params.file])).toEqual([
      ['STORE_CORRUPT_QUARANTINED', SCHEDULES_FILE],
    ]);
    const names = await readdir(home);
    expect(names.some((name) => name.startsWith(`${SCHEDULES_FILE}.corrupt-`))).toBe(true);
    await store.close();
  });
});
