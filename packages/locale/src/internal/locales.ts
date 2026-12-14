export function canonicalLocales(locale: Intl.LocalesArgument): string[] {
  return Intl.getCanonicalLocales(locale as Parameters<typeof Intl.getCanonicalLocales>[0]);
}

/** Locale-derived data must come from a single supported tag, including its extensions. */
export function resolveLocale(locales: readonly string[]): string {
  const [supported] = Intl.DateTimeFormat.supportedLocalesOf(locales);
  return supported ?? new Intl.DateTimeFormat().resolvedOptions().locale;
}

export type InputGrammarOptions = {
  /** Lenient by default. Strict mode reads the selected formatter’s syntax and supported ISO forms. */
  readonly mode?: 'lenient' | 'strict';
  /** Locale preferences to try in lenient mode. Defaults to the parser’s locale argument, with runtime fallback. Strict mode ignores this option. */
  readonly inputLocales?: Intl.LocalesArgument;
};

export function resolveInputLocales(
  locales: Intl.LocalesArgument,
  inputLocales?: Intl.LocalesArgument,
): string[] {
  const supported = Intl.DateTimeFormat.supportedLocalesOf(
    canonicalLocales(inputLocales ?? locales),
  );
  return supported.length || inputLocales !== undefined ? supported : [resolveLocale([])];
}
