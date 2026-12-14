import { createBoundedCache } from '../internal/intl-cache.js';
import type { FieldReader, NameField } from './name-fields.js';

type PatternField = {
  field: NameField;
  modifiers: readonly string[];
  before: string;
};

type NamePattern = {
  fields: readonly PatternField[];
  after: string;
};

const getCachedPattern = createBoundedCache<NamePattern>();

function parsePattern(pattern: string): NamePattern {
  const fields: PatternField[] = [];
  let previousEnd = 0;
  for (const match of pattern.matchAll(/\{([a-z][a-zA-Z0-9-]*)\}/gu)) {
    const [field, ...modifiers] = match[1].split('-');
    fields.push({
      field: field as NameField,
      modifiers,
      before: pattern.slice(previousEnd, match.index),
    });
    previousEnd = match.index + match[0].length;
  }

  return { fields, after: pattern.slice(previousEnd) };
}

export function chooseNamePattern(
  patterns: readonly string[],
  readField: FieldReader,
): NamePattern {
  let best: NamePattern | undefined;
  let bestPopulated = -1;
  let bestEmpty = Infinity;
  for (const source of patterns) {
    const pattern = getCachedPattern(source, () => parsePattern(source));
    const populated = pattern.fields.filter((field) => readField(field)).length;
    const empty = pattern.fields.length - populated;
    if (populated > bestPopulated || (populated === bestPopulated && empty < bestEmpty)) {
      best = pattern;
      bestPopulated = populated;
      bestEmpty = empty;
    }
  }

  if (!best) {
    throw new Error('No CLDR name pattern available');
  }
  return best;
}

export function needsSurnameForMononym(pattern: NamePattern): boolean {
  return (
    pattern.fields.some(({ field }) => field === 'surname') &&
    !pattern.fields.some(
      ({ field, modifiers }) => field === 'given' && !modifiers.includes('initial'),
    )
  );
}

function coalesceLiterals(left: string, right: string): string {
  const following = left.endsWith(right) ? '' : right;
  // Remove punctuation attached to omitted fields, retaining the whitespace at the join.
  const before = /^\S*/u.exec(left)?.[0] ?? '';
  const after = /\S*$/u.exec(following)?.[0] ?? '';
  const space = /\s/u.exec(left)?.[0] ?? /\s(?=\S*$)/u.exec(following)?.[0] ?? '';
  return before + space + after;
}

export function populateNamePattern(pattern: NamePattern, readField: FieldReader): string {
  const { fields, after } = pattern;
  let output = '';
  let previous = -1;

  for (const [index, field] of fields.entries()) {
    const value = readField(field);
    if (!value) {
      continue;
    }

    if (previous === -1) {
      output = index === 0 ? field.before : '';
    } else if (index === previous + 1) {
      output += field.before;
    } else {
      output += coalesceLiterals(fields[previous + 1].before, field.before);
    }
    output += value;
    previous = index;
  }

  return previous >= 0 && previous === fields.length - 1 ? output + after : output;
}
