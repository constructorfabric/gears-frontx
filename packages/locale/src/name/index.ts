import { makeFieldReader } from './name-fields.js';
import { nameOrder, resolveNameLocales, sharesNameLanguage } from './name-locale.js';
import { chooseNamePattern, needsSurnameForMononym, populateNamePattern } from './name-pattern.js';
import type { PatternKey, PersonName, PersonNameFormatOptions } from './name-types.js';
import { patternKeys, patterns, patternSets } from './person-name-data.js';

export type { PersonName, PersonNameFormatOptions } from './name-types.js';

/**
 * Formats structured name fields with a CLDR pattern for the display locale and name script.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param name - Structured name fields, optionally with the name locale and preferred order.
 * @param options - Length, usage, formality, and order. Defaults to referring usage, CLDR length and formality, and the name’s preferred or locale-derived order.
 * @returns The localized display name.
 * @example
 * formatPersonName("en", { given: "Ada", surname: "Lovelace" }, { usage: "monogram" })
 */
export function formatPersonName(
  locale: Intl.LocalesArgument,
  name: PersonName,
  options: PersonNameFormatOptions = {},
): string {
  const { data, formatting, ordering, nameLocale } = resolveNameLocales(locale, name);
  const {
    length = data.length,
    formality = data.formality,
    usage = 'referring',
    order = name.preferredOrder ?? nameOrder(ordering, data),
  } = options;

  const key: PatternKey = `${order}-${length}-${usage}-${formality}`;
  const slot = patternSets[data.patternSet][patternKeys.indexOf(key)];
  if (slot === undefined) {
    throw new RangeError(`Invalid person name format options: ${key}`);
  }
  const choices =
    typeof slot === 'number' ? [patterns[slot]] : slot.map((index) => patterns[index]);
  const localeTag = nameLocale.toString();
  const readField = makeFieldReader(name, localeTag, data);
  const pattern = chooseNamePattern(choices, readField);
  const reader =
    name.given?.trim() &&
    !readField({ field: 'surname', modifiers: [] }) &&
    needsSurnameForMononym(pattern)
      ? makeFieldReader(name, localeTag, data, true)
      : readField;

  const replacement = sharesNameLanguage(formatting.language, nameLocale.language)
    ? data.nativeSpaceReplacement
    : data.foreignSpaceReplacement;

  return populateNamePattern(pattern, reader).replaceAll(/ +/gu, () => replacement);
}
