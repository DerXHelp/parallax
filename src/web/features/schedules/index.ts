import { createElement, lazy, memo, Suspense } from 'react';
import type { FeatureSlots, SchedulesSlotProps } from '@web/shell/slots';

/**
 * Feature `schedules` (WP-160b, ADR-315/316): the slot `Schedules` – the dialog "Schedules" (list per
 * computer, history, form of a plan). `SchedulesHost` (shell/AppShell.tsx) takes the request
 * `schedules` and renders the slot only while the dialog is open; the dialog itself
 * (`SchedulesDialog.tsx`, default export) is a lazy chunk with its texts (`i18n-lazy`). App.tsx may
 * lazy-load `SchedulesDialog` itself behind a SlotBoundary or use `SCHEDULES_SLOTS` – this module
 * imports nothing heavy.
 */

const LazySchedulesDialog = lazy(() => import('./SchedulesDialog'));

const SchedulesSlot = memo(function SchedulesSlot(props: SchedulesSlotProps) {
  return createElement(Suspense, { fallback: null }, createElement(LazySchedulesDialog, props));
});

export const SCHEDULES_SLOTS: Pick<FeatureSlots, 'Schedules'> = {
  Schedules: SchedulesSlot,
};
