import { rtlScripts } from './rtl-scripts.js';

export function directionFromScript(locale: Intl.Locale): 'ltr' | 'rtl' {
  const { script } = locale.maximize();
  return script && rtlScripts.has(script) ? 'rtl' : 'ltr';
}
