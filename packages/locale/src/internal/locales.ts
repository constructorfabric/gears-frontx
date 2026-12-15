// @cpt-algo:cpt-frontx-locale-algo-locale-facts-canonicalize:p1
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-locale-argument:p1
export function canonicalLocales(locale: Intl.LocalesArgument): string[] {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-canonicalize:p1:inst-return-canonical
  return Intl.getCanonicalLocales(locale as Parameters<typeof Intl.getCanonicalLocales>[0]);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-canonicalize:p1:inst-return-canonical
}

/** Selects a locale supported by the runtime’s date-time formatter. */
// @cpt-algo:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1
export function resolveLocale(locales: readonly string[]): string {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-supported-locales
  const [supported] = Intl.DateTimeFormat.supportedLocalesOf(locales);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-supported-locales
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-return-first-supported
  return supported ?? new Intl.DateTimeFormat().resolvedOptions().locale;
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-return-first-supported
}

export function resolveLocaleFact(locales: readonly string[]): Intl.Locale {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-resolve-tag-fact
  const [first] = locales;
  const [supported] = locales.length > 1 ? Intl.DateTimeFormat.supportedLocalesOf(locales) : [];
  return new Intl.Locale(supported ?? first ?? resolveLocale([]));
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-resolve-tag-fact
}

export type InputGrammarOptions = {
  /** Lenient by default. Strict mode reads the selected formatter’s syntax and supported ISO forms. */
  readonly mode?: 'lenient' | 'strict';
  /** Locale preferences to try in lenient mode. Defaults to the parser’s locale argument, with runtime fallback. Strict mode ignores this option. */
  readonly inputLocales?: Intl.LocalesArgument;
};

// @cpt-algo:cpt-frontx-locale-algo-locale-facts-input-locales:p1
export function resolveInputLocales(
  locales: Intl.LocalesArgument,
  inputLocales?: Intl.LocalesArgument,
): string[] {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-input-locales:p1:inst-keep-supported-inputs
  const supported = Intl.DateTimeFormat.supportedLocalesOf(
    canonicalLocales(inputLocales ?? locales),
  );
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-input-locales:p1:inst-keep-supported-inputs
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-input-locales:p1:inst-return-inputs
  return supported.length || inputLocales !== undefined ? supported : [resolveLocale([])];
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-input-locales:p1:inst-return-inputs
}
