import { pasteSpaces } from '../internal/format-pattern.js';
import { getNumberFormat } from '../internal/formatters.js';
import { createBoundedCache } from '../internal/intl-cache.js';
import { cldrCurrencies } from './currency-data.js';

function currencyParts(formatter: Intl.NumberFormat, value: number): string[] {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  return formatter
    .formatToParts(value)
    .filter((part) => part.type === 'currency')
    .map((part) => pasteSpaces(part.value));
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
}

const symbolOwners = createBoundedCache<{
  all: Map<string, string>;
  standard: Map<string, Set<string>>;
}>();
let currencyCodes: ReadonlySet<string> | undefined;

function getCurrencyCodes(): ReadonlySet<string> {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currencies
  return (currencyCodes ??= new Set([
    ...(Intl.supportedValuesOf?.('currency') ?? []),
    ...cldrCurrencies,
  ]));
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currencies
}

const nameProbes = createBoundedCache<readonly { value: number; fractionDigits: number }[]>();
const nameOwners = createBoundedCache<Map<string, Set<string>>>();

function currencyNameProbes(locale: string) {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currency-names
  return nameProbes(locale, () => {
    const samples = [
      ...Array.from({ length: 25 }, (_, value) => value),
      100,
      1_000,
      1_000_000,
      0.1,
      0.11,
      0.2,
      0.5,
      1.1,
      1.11,
      1.2,
      1.5,
      2.1,
      2.11,
      3.1,
    ];
    const byCategory = new Map<string, { value: number; fractionDigits: number }>();
    for (const fractionDigits of [0, 1, 2, 3]) {
      const rules = new Intl.PluralRules(locale, {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      });
      for (const value of samples) {
        const category = rules.select(value);
        if (!byCategory.has(category)) byCategory.set(category, { value, fractionDigits });
      }
      if (byCategory.size === rules.resolvedOptions().pluralCategories.length) break;
    }
    return [...byCategory.values()];
  });
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currency-names
}

function currencyNames(locale: string, currency: string, numberingSystem: string): Set<string> {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currency-names
  const names = new Set<string>();
  const formats = new Map<number, Intl.NumberFormat>();
  for (const { value, fractionDigits } of currencyNameProbes(locale)) {
    const formatter =
      formats.get(fractionDigits) ??
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        numberingSystem,
        currencyDisplay: 'name',
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      });
    formats.set(fractionDigits, formatter);
    for (const name of currencyParts(formatter, value)) names.add(name);
  }
  return names;
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currency-names
}

function currencyNameOwners(locale: string, numberingSystem: string) {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currency-names
  return nameOwners(JSON.stringify([locale, numberingSystem]), () => {
    const owners = new Map<string, Set<string>>();
    for (const currency of getCurrencyCodes()) {
      for (const name of currencyNames(locale, currency, numberingSystem)) {
        const codes = owners.get(name) ?? new Set<string>();
        codes.add(currency);
        owners.set(name, codes);
      }
    }
    return owners;
  });
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-discover-currency-names
}

function currencySymbolOwners(locale: string, numberingSystem: string) {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
  return symbolOwners(JSON.stringify([locale, numberingSystem]), () => {
    const all = new Map<string, string>();
    const standard = new Map<string, Set<string>>();
    for (const code of getCurrencyCodes()) {
      for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
        const formatter = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: code,
          numberingSystem,
          currencyDisplay,
        });
        for (const token of currencyParts(formatter, 1)) {
          all.set(token, all.has(token) && all.get(token) !== code ? '' : code);
          if (currencyDisplay === 'symbol') {
            const owners = standard.get(token) ?? new Set<string>();
            owners.add(code);
            standard.set(token, owners);
          }
        }
      }
    }
    return { all, standard };
  });
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
}

function acceptsAlternateSymbol(
  locale: string,
  numberingSystem: string,
  currency: string,
  symbol: string,
): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
  if (symbol === currency) return true;
  const owner = currencySymbolOwners(locale, numberingSystem).all.get(symbol);
  return owner === undefined || owner === currency;
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
}

const affixes = createBoundedCache<{
  markers: Set<string>;
  accounting: boolean;
  acceptsNarrowSymbol: (token: string) => boolean;
  acceptsMarker: (token: string) => boolean;
}>();

// @cpt-algo:cpt-frontx-locale-algo-numbers-lenient-reading:p1
export function numberAffixes(formatter: Intl.NumberFormat) {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  const { locale, style, currency, currencyDisplay, numberingSystem } = formatter.resolvedOptions();
  return affixes(
    JSON.stringify([locale, numberingSystem, style, currency, currencyDisplay]),
    () => {
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
      const markers = new Set<string>();
      let acceptsNarrowSymbol: (token: string) => boolean = () => false;
      let acceptsMarker: (token: string) => boolean = () => true;
      let accounting = false;
      if (currency && style === 'currency') {
        // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
        markers.add(currency);
        const options = { style, currency, numberingSystem } as const;
        const nativeSymbols = currencyParts(getNumberFormat(locale, options), 1);
        const narrow = getNumberFormat(locale, { ...options, currencyDisplay: 'narrowSymbol' });
        const narrowSymbols = currencyParts(narrow, 1);
        acceptsNarrowSymbol = (marker) =>
          currencyDisplay === 'narrowSymbol' &&
          narrowSymbols.includes(marker) &&
          (marker === currency || !getCurrencyCodes().has(marker));
        const names = currencyNames(locale, currency, numberingSystem);
        acceptsMarker = (token) => {
          const marker = pasteSpaces(token);
          if (marker === currency || nativeSymbols.includes(marker) || acceptsNarrowSymbol(marker))
            return true;
          if (names.has(marker) || currencyDisplay === 'name') {
            const owners = currencyNameOwners(locale, numberingSystem).get(marker);
            return !owners || (owners.size === 1 && owners.has(currency));
          }
          return acceptsAlternateSymbol(locale, numberingSystem, currency, marker);
        };
        for (const symbol of nativeSymbols) markers.add(symbol);
        for (const symbol of narrowSymbols) {
          if (
            acceptsNarrowSymbol(symbol) ||
            acceptsAlternateSymbol(locale, numberingSystem, currency, symbol)
          )
            markers.add(symbol);
        }
        for (const name of names) markers.add(name);
        // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
        // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
        const negative = getNumberFormat(locale, { ...options, currencySign: 'accounting' })
          .format(-1)
          .replace(/^\p{Bidi_Control}+|\p{Bidi_Control}+$/gu, '');
        accounting = negative.startsWith('(') && negative.endsWith(')');
      } else if (style === 'percent') {
        for (const part of formatter.formatToParts(1)) {
          if (part.type === 'percentSign') markers.add(part.value);
        }
      }
      return { markers, accounting, acceptsNarrowSymbol, acceptsMarker };
        // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
    },
  );
}

export function readAffixes(
  input: string,
  currency: string | undefined,
  markers: { keys: () => Iterable<string> },
  accounting: boolean,
  readBody: (body: string, negative: boolean, marker?: string) => void,
): void {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-marker-position
  const wrapped = accounting && input.startsWith('(') && input.endsWith(')');
  const unsigned = wrapped ? input.slice(1, -1) : input;
  const sign = /^[+−-]/u.exec(unsigned)?.[0];
  if (wrapped && sign) return;
  const negative = wrapped || sign === '-' || sign === '−';
  const signedBody = sign ? unsigned.slice(1) : unsigned;
  readBody(signedBody, negative);
  for (const marker of markers.keys()) {
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
    const matches = (part: string) =>
      marker === currency || getCurrencyCodes().has(marker)
        ? /^[A-Za-z]{3}$/u.test(part) && part.toUpperCase() === marker
        : part === marker;
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-currency-marker
    if (matches(signedBody.slice(-marker.length))) {
      readBody(signedBody.slice(0, -marker.length).replace(/ $/u, ''), negative, marker);
    }
    if (matches(signedBody.slice(0, marker.length))) {
      let body = signedBody.slice(marker.length).replace(/^ /u, '');
      const innerSign = /^[+−-]/u.exec(body)?.[0];
      if (innerSign && (sign || wrapped)) continue;
      if (innerSign) body = body.slice(1);
      readBody(body, negative || innerSign === '-' || innerSign === '−', marker);
    }
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-accept-marker-position
}

export function hasForeignCurrencyMarker(formatter: Intl.NumberFormat, marker: string): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-foreign-marker
  const { locale, numberingSystem, currency } = formatter.resolvedOptions();
  if (!currency || marker === currency) return false;
  if (getCurrencyCodes().has(marker)) return true;
  if (numberAffixes(formatter).acceptsNarrowSymbol(marker)) return false;

  const { standard, all } = currencySymbolOwners(locale, numberingSystem);
  const nativeOwners = standard.get(marker);
  const uniqueOwner = all.get(marker);
  if (
    (nativeOwners && [...nativeOwners].some((owner) => owner !== currency)) ||
    (uniqueOwner && uniqueOwner !== currency)
  ) {
    return true;
  }
  const names = /\p{L}/u.test(marker)
    ? currencyNameOwners(locale, numberingSystem).get(marker)
    : undefined;
  return names !== undefined && [...names].some((owner) => owner !== currency);
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-foreign-marker
}
