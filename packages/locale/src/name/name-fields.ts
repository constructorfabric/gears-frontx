import { cachedFormatter } from '../internal/intl-cache.js';
import type { NameLocaleData, PersonName } from './name-types.js';

export type NameField =
  | 'title'
  | 'given'
  | 'given2'
  | 'surname'
  | 'surname2'
  | 'generation'
  | 'credentials';

const getSegmenter = cachedFormatter('Segmenter', () => Intl.Segmenter);

type Field = {
  field: NameField;
  modifiers: readonly string[];
};

export type FieldReader = (field: Field) => string;

type Surname = {
  plain: string;
  prefix: string;
  core: string;
};

function readSurname(name: PersonName): Surname {
  const plain = name.surname?.trim() ?? '';
  const prefix = name.surnamePrefix?.trim() ?? '';
  const core = name.surnameCore?.trim() ?? '';
  if (!core || (plain && !prefix)) {
    return { plain, prefix: '', core: plain };
  }

  return { plain: plain || [prefix, core].filter(Boolean).join(' '), prefix, core };
}

function firstGrapheme(value: string, locale: string): string {
  const { segment } = getSegmenter(locale, { granularity: 'grapheme' })
    .segment(value)
    .containing(0) ?? { segment: '' };
  return segment;
}

function readInitials(
  value: string,
  locale: string,
  data: NameLocaleData,
  retain: boolean,
): string {
  let output = '';
  let previousWordEnd = 0;
  for (const { index, segment, isWordLike } of getSegmenter(locale, {
    granularity: 'word',
  }).segment(value)) {
    if (!isWordLike) {
      continue;
    }

    const initial = data.initial.replaceAll('{0}', () => firstGrapheme(segment, locale));
    const between = value.slice(previousWordEnd, index);
    if (!output) {
      output = initial;
    } else if (retain && between.trim()) {
      output += between + initial;
    } else {
      output = data.initialSequence.replaceAll(/\{[01]\}/gu, (slot) =>
        slot === '{0}' ? output : initial,
      );
    }
    previousWordEnd = index + segment.length;
  }

  return output;
}

export function makeFieldReader(
  name: PersonName,
  locale: string,
  data: NameLocaleData,
  moveGivenToSurname = false,
): FieldReader {
  const surname = readSurname(name);

  return ({ field, modifiers }) => {
    const sourceField = moveGivenToSurname && field === 'surname' ? 'given' : field;
    if (moveGivenToSurname && field === 'given') {
      return '';
    }

    let value = name[sourceField]?.trim() ?? '';
    if (sourceField === 'given' && modifiers.includes('informal')) {
      value = name.informal?.given?.trim() || value;
    }
    if (sourceField === 'surname') {
      value = modifiers.includes('prefix')
        ? surname.prefix
        : modifiers.includes('core')
          ? surname.core
          : surname.plain;
    }

    if (modifiers.includes('monogram')) {
      value = firstGrapheme(value, locale);
    } else if (modifiers.includes('initial')) {
      value = readInitials(value, locale, data, modifiers.includes('retain'));
    }
    if (modifiers.includes('allCaps')) {
      return value.toLocaleUpperCase(locale);
    }
    if (modifiers.includes('initialCap')) {
      const first = firstGrapheme(value, locale);
      return first.toLocaleUpperCase(locale) + value.slice(first.length);
    }

    return value;
  };
}
