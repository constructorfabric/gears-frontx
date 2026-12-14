import { makeFieldReader } from './name-fields.js';
import { nameOrder, resolveNameLocales, sharesNameLanguage } from './name-locale.js';
import { chooseNamePattern, needsSurnameForMononym, populateNamePattern } from './name-pattern.js';
import type { PatternKey, PersonName, PersonNameFormatOptions } from './name-types.js';
import { patternKeys, patterns, patternSets } from './person-name-data.js';

// @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-call-format-name
export type { PersonName, PersonNameFormatOptions } from './name-types.js';
// @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-call-format-name

// @cpt-flow:cpt-frontx-locale-flow-person-names-format:p1
// @cpt-state:cpt-frontx-locale-state-person-names-formatting:p2
// @cpt-dod:cpt-frontx-locale-dod-person-names-format:p1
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
// @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-call-format-name
export function formatPersonName(
  locale: Intl.LocalesArgument,
  name: PersonName,
  options: PersonNameFormatOptions = {},
): string {
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-call-format-name
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-resolve-name-locales
  // @cpt-begin:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-resolved
  const { data, formatting, ordering, nameLocale } = resolveNameLocales(locale, name);
  // @cpt-end:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-resolved
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-resolve-name-locales
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-take-name-settings
  const {
    length = data.length,
    formality = data.formality,
    usage = 'referring',
    order = name.preferredOrder ?? nameOrder(ordering, data),
  } = options;
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-take-name-settings

  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-find-pattern-choices
  const key: PatternKey = `${order}-${length}-${usage}-${formality}`;
  const slot = patternSets[data.patternSet][patternKeys.indexOf(key)];
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-find-pattern-choices
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-if-no-pattern
  if (slot === undefined) {
    // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-throw-no-pattern
    // @cpt-begin:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-no-pattern
    throw new RangeError(`Invalid person name format options: ${key}`);
    // @cpt-end:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-no-pattern
    // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-throw-no-pattern
  }
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-if-no-pattern
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-find-pattern-choices
  const choices =
    typeof slot === 'number' ? [patterns[slot]] : slot.map((index) => patterns[index]);
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-find-pattern-choices
  const localeTag = nameLocale.toString();
  const readField = makeFieldReader(name, localeTag, data);
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-fill-name-pattern
  // @cpt-begin:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-selected
  const pattern = chooseNamePattern(choices, readField);
  // @cpt-end:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-selected
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-fill-name-pattern
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-if-mononym
  const reader =
    name.given?.trim() &&
    !readField({ field: 'surname', modifiers: [] }) &&
    needsSurnameForMononym(pattern)
      // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-mononym
      ? makeFieldReader(name, localeTag, data, true)
      // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-mononym
      : readField;
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-if-mononym

  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-replace-spaces
  const replacement = sharesNameLanguage(formatting.language, nameLocale.language)
    ? data.nativeSpaceReplacement
    : data.foreignSpaceReplacement;
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-replace-spaces

  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-return-name
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-fill-name-pattern
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-replace-spaces
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-return-filled
  // @cpt-begin:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-formatted
  return populateNamePattern(pattern, reader).replaceAll(/ +/gu, () => replacement);
  // @cpt-end:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-formatted
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-return-filled
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-replace-spaces
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-fill-name-pattern
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-return-name
}
