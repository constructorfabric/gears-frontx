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

const scriptGroups: Readonly<Record<string, readonly string[]>> = {
  Hanb: ['Hani', 'Bopo'],
  Hans: ['Hani'],
  Hant: ['Hani'],
  Jpan: ['Hani', 'Hira', 'Kana'],
  Kore: ['Hang', 'Hani'],
  Hrkt: ['Hira', 'Kana'],
};

function scriptsMatch(left: string, right: string): boolean {
  const members = scriptGroups[left] ?? [left];
  return (scriptGroups[right] ?? [right]).some((script) => members.includes(script));
}

function nameScript({ surname, surnameCore, given }: PersonName): string {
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
}

function hasNameData(locale: Intl.Locale): boolean {
  const data = lookupNameData(locale);
  const root = nameConfigurations[localeIndices.und];
  return [data.givenFirst, data.surnameFirst].some(
    (orders, index) => orders.join(' ') !== [root.givenFirst, root.surnameFirst][index].join(' '),
  );
}

export function nameOrder(
  locale: Intl.Locale,
  data: NameLocaleData,
): 'givenFirst' | 'surnameFirst' {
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
}

export function resolveNameLocales(locale: Intl.LocalesArgument, name: PersonName) {
  const requested = new Intl.Locale(resolveLocale(canonicalLocales(locale)));
  const explicitTag = canonicalLocales(name.nameLocale)[0];
  const explicit = explicitTag ? new Intl.Locale(explicitTag) : undefined;
  const script = nameScript(name);
  const inferred = new Intl.Locale(`und-${script}`).maximize();
  const ordering = explicit ?? inferred;
  const actual = explicit ? new Intl.Locale(explicit, { script }) : inferred;

  let formatting = requested;
  if (script !== 'Zzzz' && !scriptsMatch(script, requested.maximize().script ?? 'Zzzz')) {
    const region = actual.region ? `-${actual.region}` : '';
    formatting = hasNameData(actual)
      ? actual
      : new Intl.Locale(`und-${script}${region}`).maximize();
  }

  return {
    formatting,
    ordering,
    nameLocale: explicit ?? inferred,
    data: lookupNameData(formatting),
  };
}

export function sharesNameLanguage(left: string, right: string): boolean {
  const unspacedEastAsian = ['ja', 'zh', 'yue'];
  return left === right || (unspacedEastAsian.includes(left) && unspacedEastAsian.includes(right));
}
