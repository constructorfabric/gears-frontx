import { rtlScripts } from './rtl-scripts.js';

// @cpt-algo:cpt-frontx-locale-algo-locale-facts-direction:p1
export function directionFromScript(locale: Intl.Locale): 'ltr' | 'rtl' {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-likely-script
  const { script } = locale.maximize();
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-likely-script
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-return-script-direction
  return script && rtlScripts.has(script) ? 'rtl' : 'ltr';
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-return-script-direction
}
