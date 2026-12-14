import { getNumberFormat } from './formatters.js';

// @cpt-begin:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-escape-formatter-literals
export const pasteSpaces = (text: string): string => text.replaceAll(/[\u00a0\u202f]/gu, ' ');

export const patternLiteral = (text: string): string =>
  pasteSpaces(text).replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');

// @cpt-end:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-escape-formatter-literals

// @cpt-algo:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3
export function formatterDigits(locale: string, numberingSystem: string): (text: string) => string {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-map-formatter-digits
  const part = getNumberFormat(locale, { numberingSystem, useGrouping: false })
    .formatToParts(9876543210)
    .find(({ type }) => type === 'integer');
  const native = [...(part?.value ?? '')];
  if (native.length !== 10 || native.join('') === '9876543210') {
    return (text) => pasteSpaces(text);
  }
  const digits = new Map(native.map((digit, index) => [digit, String(9 - index)]));
  const pattern = new RegExp(native.map(patternLiteral).join('|'), 'gu');
  return (text) => pasteSpaces(text).replaceAll(pattern, (digit) => digits.get(digit) ?? digit);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-map-formatter-digits
}
