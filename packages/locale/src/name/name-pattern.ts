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
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-parse-pattern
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
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-parse-pattern
}

// @cpt-algo:cpt-frontx-locale-algo-person-names-fill-pattern:p1
export function chooseNamePattern(
  patterns: readonly string[],
  readField: FieldReader,
): NamePattern {
  let best: NamePattern | undefined;
  let bestPopulated = -1;
  let bestEmpty = Infinity;
  for (const source of patterns) {
    // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-parse-pattern
    const pattern = getCachedPattern(source, () => parsePattern(source));
    // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-parse-pattern
    // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-choose-pattern
    const populated = pattern.fields.filter((field) => readField(field)).length;
    const empty = pattern.fields.length - populated;
    if (populated > bestPopulated || (populated === bestPopulated && empty < bestEmpty)) {
      best = pattern;
      bestPopulated = populated;
      bestEmpty = empty;
    }
    // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-choose-pattern
  }

  if (!best) {
    throw new Error('No CLDR name pattern available');
  }
  return best;
}

export function needsSurnameForMononym(pattern: NamePattern): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-if-mononym
  return (
    pattern.fields.some(({ field }) => field === 'surname') &&
    !pattern.fields.some(
      ({ field, modifiers }) => field === 'given' && !modifiers.includes('initial'),
    )
  );
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-if-mononym
}

function coalesceLiterals(left: string, right: string): string {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
  const following = left.endsWith(right) ? '' : right;
  // Remove punctuation attached to omitted fields, retaining the whitespace at the join.
  const before = /^\S*/u.exec(left)?.[0] ?? '';
  const after = /\S*$/u.exec(following)?.[0] ?? '';
  const space = /\s/u.exec(left)?.[0] ?? /\s(?=\S*$)/u.exec(following)?.[0] ?? '';
  return before + space + after;
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
}

export function populateNamePattern(pattern: NamePattern, readField: FieldReader): string {
  const { fields, after } = pattern;
  let output = '';
  let previous = -1;

  for (const [index, field] of fields.entries()) {
    // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
    const value = readField(field);
    if (!value) {
      continue;
    }
    // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern

    // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
    if (previous === -1) {
      output = index === 0 ? field.before : '';
    } else if (index === previous + 1) {
      output += field.before;
    } else {
      output += coalesceLiterals(fields[previous + 1].before, field.before);
    }
    output += value;
    previous = index;
    // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
  }

  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
  return previous >= 0 && previous === fields.length - 1 ? output + after : output;
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-populate-pattern
}
