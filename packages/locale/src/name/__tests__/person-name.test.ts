import { describe, expect, it } from 'vitest';
import { formatPersonName, type PersonNameFormatOptions } from '../index.js';

// cpt-frontx-locale-dod-person-names-format
describe(formatPersonName, () => {
  it('uses the given, middle and surname graphemes for a long formal Latin monogram', () => {
    expect(
      formatPersonName(
        'en',
        { given: 'John', given2: 'Fitzgerald', surname: 'Kennedy' },
        {
          usage: 'monogram',
          length: 'long',
          formality: 'formal',
        },
      ),
    ).toBe('JFK');
  });

  it('uses a non-Latin grapheme for a Japanese monogram', () => {
    expect(
      formatPersonName(
        'ja',
        { given: '太郎', surname: '山田', nameLocale: 'ja' },
        {
          usage: 'monogram',
        },
      ),
    ).toBe('太');
  });

  it('formats a mononym even when the CLDR pattern calls only for a surname monogram', () => {
    expect(
      formatPersonName(
        'en',
        { given: 'Zendaya' },
        {
          usage: 'monogram',
          length: 'short',
          formality: 'formal',
        },
      ),
    ).toBe('Z');
  });

  it('uses the CLDR foreign separator for a foreign name written in the formatting script', () => {
    const name = { given: 'アルベルト', surname: 'アインシュタイン', nameLocale: 'de' };
    expect(formatPersonName('ja', name)).toBe('アルベルト・アインシュタイン');
  });

  it('uses CLDR nameOrderLocales when the name has no preferred order', () => {
    expect(formatPersonName('en', { given: 'Wei', surname: 'Wang', nameLocale: 'zh' })).toBe(
      'Wang Wei',
    );
  });

  it('uses the parent locale to order a Simplified Cantonese name', () => {
    expect(formatPersonName('ar', { given: '小明', surname: '王', nameLocale: 'yue-Hans' })).toBe(
      '小明王',
    );
  });

  it('honors an explicit order over the name preference', () => {
    const name = { given: 'Wei', surname: 'Wang', preferredOrder: 'surnameFirst' } as const;
    expect(formatPersonName('en', name)).toBe('Wang Wei');
    expect(formatPersonName('en', name, { order: 'givenFirst' })).toBe('Wei Wang');
  });

  it('switches to the name script when the formatting script differs', () => {
    expect(
      formatPersonName(['zz-ZZ', 'ja-JP'], {
        given: 'Albert',
        surname: 'Einstein',
        nameLocale: 'de',
      }),
    ).toBe(formatPersonName('de', { given: 'Albert', surname: 'Einstein', nameLocale: 'de' }));
  });

  it('selects the Hebrew monogram pattern with the fewest empty fields when coverage ties', () => {
    const name = { given: 'שרה', surname: 'לוי', nameLocale: 'he' };
    const options = { usage: 'monogram', length: 'long', formality: 'formal' } as const;

    expect(formatPersonName('he', name, options)).toBe('ש״ל');
    expect(formatPersonName('he', { ...name, given2: 'רחל' }, options)).toBe('שר״ל');
  });

  it('retains the hyphen when forming French initials', () => {
    const name = { given: 'André', given2: 'Anne-Marie', surname: 'Martin', nameLocale: 'fr' };

    expect(formatPersonName('fr', name, { formality: 'formal' })).toBe('André A.-M. Martin');
  });

  it('passes through Intl locale validation', () => {
    expect(() => formatPersonName('not_a_locale!', { given: 'John' })).toThrow(RangeError);
    expect(() => formatPersonName('en', { given: 'John', nameLocale: 'en_US' })).toThrow(
      RangeError,
    );
    expect(() => formatPersonName('en', { given: 'John', nameLocale: 'bad!' })).toThrow(RangeError);
  });

  it('rejects options with no CLDR pattern', () => {
    const options = { length: 'extra-long' } as unknown as PersonNameFormatOptions;

    expect(() => formatPersonName('en', { given: 'John' }, options)).toThrow(RangeError);
  });
});
