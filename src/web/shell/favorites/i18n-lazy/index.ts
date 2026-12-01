import { useMemo } from 'react';
import { translateFrom, useLanguage, type KeyPaths, type TranslationParams } from '@web/i18n';
import { de } from './de';
import { en } from './en';

/**
 * The lazy namespace of the favorite dialog (WP-119): English and German come with the dialog's lazy
 * chunk – none of these texts (48 symbol names) is part of the start chunk.
 */
export type FavoriteKey = KeyPaths<typeof en>;
export type FavoriteT = (key: FavoriteKey, params?: TranslationParams) => string;

/** `t` of the favorite dialog, bound to the current language (re-renders on a switch). */
export function useFavoriteT(): FavoriteT {
  const language = useLanguage();
  return useMemo(() => {
    const dictionary = language === 'de' ? de : en;
    return (key: FavoriteKey, params?: TranslationParams) =>
      translateFrom(dictionary, en, language, key, params);
  }, [language]);
}
