// @cpt-algo:cpt-frontx-locale-algo-locale-facts-canonicalize:p1
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-locale-argument:p1
export function canonicalLocales(locale: Intl.LocalesArgument): string[] {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-canonicalize:p1:inst-return-canonical
  return Intl.getCanonicalLocales(locale as Parameters<typeof Intl.getCanonicalLocales>[0]);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-canonicalize:p1:inst-return-canonical
}

/** Locale-derived data must come from a single supported tag, including its extensions. */
// @cpt-algo:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1
export function resolveLocale(locales: readonly string[]): string {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-supported-locales
  const [supported] = Intl.DateTimeFormat.supportedLocalesOf(locales);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-supported-locales
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-return-first-supported
  return supported ?? new Intl.DateTimeFormat().resolvedOptions().locale;
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-resolve-locale:p1:inst-return-first-supported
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
