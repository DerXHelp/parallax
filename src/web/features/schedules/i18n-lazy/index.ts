import { useMemo } from 'react';
import type { Language } from '@shared/common';
import { translateFrom, useLanguage, type KeyPaths, type TranslationParams } from '@web/i18n';
import { de } from './de';
import { en } from './en';

/**
 * The lazy namespace of the dialog "Schedules" (WP-160b): English and German come with the dialog's
 * chunk – none of these texts is part of the start chunk (bundle budget, `scripts/bundle-budget.ts`).
 * The registered namespace `schedules` (../i18n, start chunk) keeps only the title.
 */
export type ScheduleKey = KeyPaths<typeof en>;
export type ScheduleT = (key: ScheduleKey, params?: TranslationParams) => string;

/** `t` of the schedule texts in `language` (pure helpers and tests). */
export function scheduleT(language: Language): ScheduleT {
  const dictionary = language === 'de' ? de : en;
  return (key, params) => translateFrom(dictionary, en, language, key, params);
}

/** `t` of the dialog, bound to the current language (re-renders on a switch). */
export function useScheduleT(): ScheduleT {
  const language = useLanguage();
  return useMemo(() => scheduleT(language), [language]);
}
