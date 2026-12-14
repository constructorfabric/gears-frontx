import process from 'node:process';

// Core locales for the default sweep subset. LOCALE_FULL_SWEEP=1 runs all supported locales.
const coreLocales = new Set([
  'ar',
  'ar-EG',
  'ceb',
  'de',
  'de-DE',
  'en',
  'en-DE',
  'en-GB',
  'en-US',
  'es',
  'es-ES',
  'fa',
  'fr',
  'fr-FR',
  'hi',
  'hi-IN',
  'ja',
  'ja-JP',
  'ky',
  'mt',
  'pt',
  'ru',
  'th',
  'zh',
  'zh-HK',
  'zh-MO',
  'zh-TW',
]);

export function selectSweepLocales(supported: readonly string[]): readonly string[] {
  if (process.env.LOCALE_FULL_SWEEP === '1') {
    return supported;
  }

  return [...supported]
    .sort()
    .filter((locale, index) => coreLocales.has(locale) || index % 23 === 0);
}
