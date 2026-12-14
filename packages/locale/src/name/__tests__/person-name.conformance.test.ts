import { expect, it } from 'vitest';
import { personNameCases } from './person-name.cases.js';
import { formatPersonName } from '../index.js';

// cpt-frontx-locale-dod-person-names-format
it.each(
  personNameCases.flatMap(({ locale, name, cases }) =>
    cases.map(([options, expected]) => ({ locale, name, options, expected })),
  ),
)('matches CLDR 48 in $locale for $options ($expected)', ({ locale, name, options, expected }) => {
  expect(formatPersonName(locale, name, options)).toBe(expected);
});
