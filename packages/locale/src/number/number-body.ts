import { pasteSpaces, patternLiteral, formatterDigits } from '../internal/format-pattern.js';
import { getNumberFormat } from '../internal/formatters.js';

const bodyPatterns = new WeakMap<Intl.NumberFormat, RegExp>();

export function bodyPattern(locale: string, options: Intl.NumberFormatOptions): RegExp {
  const formatter = getNumberFormat(locale, {
    ...options,
    useGrouping: 'always',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const cached = bodyPatterns.get(formatter);
  if (cached) return cached;
  const parts = formatter.formatToParts(1234567890123.5);
  const decimal = parts.find((part) => part.type === 'decimal')?.value;
  const group = parts.find((part) => part.type === 'group')?.value;
  const decode = formatterDigits(locale, formatter.resolvedOptions().numberingSystem);
  const widths = parts
    .filter((part) => part.type === 'integer')
    .map((part) => decode(part.value).length);
  let integer = '\\d+';
  if (group && widths.length >= 3) {
    const separator = group === '’' ? "[’']" : patternLiteral(pasteSpaces(group));
    const primary = widths.at(-1);
    const secondary = widths.at(-2);
    integer += `|\\d{1,${secondary}}(?:${separator}\\d{${secondary}})*${separator}\\d{${primary}}`;
  }
  const fraction = decimal ? `(?:${patternLiteral(decimal)}(?<fraction>\\d+))?` : '';
  const pattern = new RegExp(`^(?<integer>${integer})${fraction}$`, 'u');
  bodyPatterns.set(formatter, pattern);
  return pattern;
}

export function shiftDecimal(
  integer: string,
  fraction: string,
  scale: number,
  negative: boolean,
): Intl.StringNumericLiteral {
  const digits = integer + fraction;
  const offset = integer.length + scale;
  const wholeValue = (offset > 0 ? digits.slice(0, offset) : '0').replace(/^0+(?=\d)/u, '');
  const writtenFraction = offset < 0 ? '0'.repeat(-offset) + digits : digits.slice(offset);
  let end = writtenFraction.length;
  while (end > 0 && writtenFraction[end - 1] === '0') end--;
  const fractional = writtenFraction.slice(0, end);
  return `${negative ? '-' : ''}${wholeValue}${fractional ? `.${fractional}` : ''}` as Intl.StringNumericLiteral;
}
