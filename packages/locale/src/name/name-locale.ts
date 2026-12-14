import { createBoundedCache } from '../internal/intl-cache.js';
import { canonicalLocales, resolveLocale } from '../internal/locales.js';
import type { NameLocaleData, PersonName } from './name-types.js';
import {
  localeIndices,
  nameConfigurations,
  nameScripts,
  parentLocales,
} from './person-name-data.js';

const getScriptForLetter = createBoundedCache<string>();
const scriptCodePattern = /^[A-Z][a-z]{3}$/;
// Script codes come from the generated CLDR table, never from caller input; the check keeps
// the interpolated property name to a four-letter code.
// @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-supported-name-scripts
const scriptPatterns = nameScripts.flatMap((script) => {
  if (!scriptCodePattern.test(script)) {
    return [];
  }
  try {
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
    return [{ script, pattern: new RegExp(`\\p{Script=${script}}`, 'u') }];
  } catch (error) {
    // Older Unicode engines can lack Script aliases for newly encoded scripts.
    if (error instanceof SyntaxError) {
      return [];
    }
    throw error;
  }
});
// @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-supported-name-scripts

const scriptGroups: Readonly<Record<string, readonly string[]>> = {
  Hanb: ['Hani', 'Bopo'],
  Hans: ['Hani'],
  Hant: ['Hani'],
  Jpan: ['Hani', 'Hira', 'Kana'],
  Kore: ['Hang', 'Hani'],
  Hrkt: ['Hira', 'Kana'],
};

function scriptsMatch(left: string, right: string): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-if-script-differs
  const members = scriptGroups[left] ?? [left];
  return (scriptGroups[right] ?? [right]).some((script) => members.includes(script));
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-if-script-differs
}

function nameScript({ surname, surnameCore, given }: PersonName): string {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-infer-name-script
  for (const letter of `${surname || surnameCore || ''}${given ?? ''}`) {
    const script = getScriptForLetter(
      letter,
      () => scriptPatterns.find(({ pattern }) => pattern.test(letter))?.script ?? 'Zzzz',
    );
    if (script !== 'Zzzz') {
      return script;
    }
  }

  return 'Zzzz';
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-infer-name-script
}

function* localeParents(locale: string): Generator<string> {
  let tag = locale;
  while (tag !== 'und' && tag !== 'root') {
    yield tag;
    tag = parentLocales[tag] ?? (tag.includes('-') ? tag.slice(0, tag.lastIndexOf('-')) : 'und');
  }
  yield 'und';
}

function lookupNameData(locale: Intl.Locale): NameLocaleData {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-lookup-name-settings
  for (const tag of localeParents(locale.baseName)) {
    const index = localeIndices[tag];
    if (index !== undefined && tag !== 'und') {
      const inherited = new Intl.Locale(tag).maximize();
      if (!locale.script || scriptsMatch(locale.script, inherited.script ?? 'Zzzz')) {
        return nameConfigurations[index];
      }
    }
  }
  return nameConfigurations[localeIndices.und];
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-lookup-name-settings
}

function hasNameData(locale: Intl.Locale): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-format-in-name-locale
  const data = lookupNameData(locale);
  const root = nameConfigurations[localeIndices.und];
  return [data.givenFirst, data.surnameFirst].some(
    (orders, index) => orders.join(' ') !== [root.givenFirst, root.surnameFirst][index].join(' '),
  );
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-format-in-name-locale
}

export function nameOrder(
  locale: Intl.Locale,
  data: NameLocaleData,
): 'givenFirst' | 'surnameFirst' {
  // @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-locale-name-order
  const candidates = new Set(localeParents(locale.baseName));
  // Try the same language and region without the script before the language alone.
  if (locale.script && locale.region) {
    const withoutScript = `${locale.language}-${locale.region}`;
    const languageOnly = candidates.has(locale.language);
    candidates.delete(locale.language);
    candidates.delete('und');
    candidates.add(withoutScript);
    if (languageOnly) {
      candidates.add(locale.language);
    }
    candidates.add('und');
  }

  for (const tag of candidates) {
    const neutral = tag.replace(/^[^-]+/u, 'und');
    for (const candidate of [tag, neutral]) {
      if (data.givenFirst.includes(candidate)) {
        return 'givenFirst';
      }
      if (data.surnameFirst.includes(candidate)) {
        return 'surnameFirst';
      }
    }
  }

  return 'givenFirst';
  // @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-locale-name-order
}

// @cpt-algo:cpt-frontx-locale-algo-person-names-resolve-locales:p1
export function resolveNameLocales(locale: Intl.LocalesArgument, name: PersonName) {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-resolve-display-locale
  // @cpt-begin:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-malformed
  const requested = new Intl.Locale(resolveLocale(canonicalLocales(locale)));
  // @cpt-end:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-malformed
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-resolve-display-locale
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-name-locale
  // @cpt-begin:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-malformed
  const explicitTag = canonicalLocales(name.nameLocale)[0];
  const explicit = explicitTag ? new Intl.Locale(explicitTag) : undefined;
  // @cpt-end:cpt-frontx-locale-state-person-names-formatting:p2:inst-st-name-malformed
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-name-locale
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-infer-name-script
  const script = nameScript(name);
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-infer-name-script
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-name-locale
  const inferred = new Intl.Locale(`und-${script}`).maximize();
  const ordering = explicit ?? inferred;
  const actual = explicit ? new Intl.Locale(explicit, { script }) : inferred;
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-name-locale

  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-format-in-display-locale
  let formatting = requested;
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-format-in-display-locale
  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-if-script-differs
  if (script !== 'Zzzz' && !scriptsMatch(script, requested.maximize().script ?? 'Zzzz')) {
    // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-format-in-name-locale
    const region = actual.region ? `-${actual.region}` : '';
    formatting = hasNameData(actual)
      ? actual
      : new Intl.Locale(`und-${script}${region}`).maximize();
    // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-format-in-name-locale
  }
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-if-script-differs

  // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-return-name-locales
  return {
    formatting,
    ordering,
    nameLocale: explicit ?? inferred,
    // @cpt-begin:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-lookup-name-settings
    data: lookupNameData(formatting),
    // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-lookup-name-settings
  };
  // @cpt-end:cpt-frontx-locale-algo-person-names-resolve-locales:p1:inst-return-name-locales
}

export function sharesNameLanguage(left: string, right: string): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-replace-spaces
  const unspacedEastAsian = ['ja', 'zh', 'yue'];
  return left === right || (unspacedEastAsian.includes(left) && unspacedEastAsian.includes(right));
  // @cpt-end:cpt-frontx-locale-algo-person-names-fill-pattern:p1:inst-replace-spaces
}
