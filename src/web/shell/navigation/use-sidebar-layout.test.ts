import { afterEach, describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { sampleSummary } from '@shared/samples';
import { selectSummaryEntries } from '@web/state/hooks';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { useSidebarLayout } from './use-sidebar-layout';

afterEach(() => {
  resetClientStore();
});

describe('useSidebarLayout (WP-167)', () => {
  it('the hidden sidebar and the rail share one layout; another minute or list is a new one', () => {
    const summary = sampleSummary();
    updateHost(clientStore, 'local', () => ({ summaries: { [summary.entryId]: summary } }));
    const entries = selectSummaryEntries(clientStore.getState());
    const layout = (now: number, list = entries) =>
      renderHook(() => useSidebarLayout(list, now)).result.current.layout;
    const first = layout(1000);
    expect(layout(1000)).toBe(first);
    // The same entries in another array (each component keeps its own).
    expect(layout(1000, [...entries])).toBe(first);
    expect(layout(31_000)).not.toBe(first);
    expect(layout(31_000, []).order).toEqual([]);
  });
});
