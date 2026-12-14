import { expect, it } from 'vitest';
import type { FormatterKind } from '../intl-cache.js';
import { cachedFormatter } from '../intl-cache.js';

const duration = { hours: 2, minutes: 1 };

const cases = [
  fixture('NumberFormat', Intl.NumberFormat, {}, (format) => [
    format.format(1),
    format.formatToParts(1),
    format.formatRange(1, 2),
    format.resolvedOptions(),
  ]),
  fixture('DateTimeFormat', Intl.DateTimeFormat, { timeZone: 'UTC' }, (format) => [
    format.format(0),
    format.formatToParts(0),
    format.formatRange(0, 1000),
    format.resolvedOptions(),
  ]),
  fixture('ListFormat', Intl.ListFormat, {}, (format) => [
    format.format(['a', 'b']),
    format.formatToParts(['a', 'b']),
    format.resolvedOptions(),
  ]),
  fixture('RelativeTimeFormat', Intl.RelativeTimeFormat, {}, (format) => [
    format.format(1, 'day'),
    format.formatToParts(1, 'day'),
    format.resolvedOptions(),
  ]),
  fixture('DurationFormat', Intl.DurationFormat, {}, (format) => [
    format.format(duration),
    format.formatToParts(duration),
    format.resolvedOptions(),
  ]),
  fixture('Collator', Intl.Collator, {}, (format) => [
    format.compare('a', 'b'),
    format.resolvedOptions(),
  ]),
  fixture('PluralRules', Intl.PluralRules, {}, (format) => [
    format.select(1),
    format.resolvedOptions(),
  ]),
  fixture('DisplayNames', Intl.DisplayNames, { type: 'region' }, (format) => [
    format.of('GB'),
    format.resolvedOptions(),
  ]),
];

function fixture<Options extends object, Formatter extends object>(
  name: FormatterKind,
  constructor: new (locale: Intl.LocalesArgument, options: Options) => Formatter,
  options: Options,
  read: (formatter: Formatter) => unknown,
) {
  return {
    name,
    check() {
      const native = new constructor('en-US', options);
      const get = cachedFormatter(name, () => constructor);
      const formatter = get('en-US', options);

      expect(get('en-US', options)).toBe(formatter);
      expect(Object.isFrozen(formatter)).toBe(true);
      for (const method of Reflect.ownKeys(constructor.prototype as object)) {
        if (typeof method === 'string' && method !== 'constructor') {
          expect(() =>
            Object.defineProperty(formatter, method, { value: () => 'changed' }),
          ).toThrow(TypeError);
        }
      }
      expect(read(formatter)).toEqual(read(native));
    },
  };
}

// cpt-frontx-locale-dod-locale-facts-formatter-cache
it.each(cases)('keeps cached $name frozen and usable', ({ check }) => check());

it('reads recognised inherited options once and ignores unrelated properties', () => {
  const get = cachedFormatter('NumberFormat', () => Intl.NumberFormat);
  let reads = 0;
  const options = Object.create({
    get maximumFractionDigits() {
      reads += 1;
      return reads === 1 ? 2 : 0;
    },
    get unrelated() {
      throw new Error('Unrecognized options must not be read');
    },
  }) as Intl.NumberFormatOptions;

  const formatter = get('en-US', options);
  expect(reads).toBe(1);
  expect(formatter).toBe(get('en-US', { maximumFractionDigits: 2 }));
  expect(formatter.format(1.234)).toBe('1.23');
});

it('lets Intl coerce object-valued options without sharing the formatter', () => {
  const get = cachedFormatter('NumberFormat', () => Intl.NumberFormat);
  const options = {
    maximumFractionDigits: { valueOf: () => 2 },
  } as unknown as Intl.NumberFormatOptions;

  const first = get('en-US', options);
  const second = get('en-US', options);

  expect(second).not.toBe(first);
  expect(first.format(1.234)).toBe('1.23');
});
