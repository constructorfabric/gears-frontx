import { formatterDigits, pasteSpaces, patternLiteral } from '../internal/format-pattern.js';
import { getNumberFormat } from '../internal/formatters.js';
import type { InputGrammarOptions } from '../internal/locales.js';
import { resolveInputLocales } from '../internal/locales.js';
import { hasForeignCurrencyMarker, numberAffixes, readAffixes } from './number-affixes.js';
import type { NumericString } from './format-number.js';
import { bodyPattern, shiftDecimal } from './number-body.js';

/** Intl number options for standard notation, plus input locales and parsing mode. Supports every sign display setting except never. */
export type ParseNumberOptions = Omit<Intl.NumberFormatOptions, 'notation' | 'compactDisplay'> &
  InputGrammarOptions;

/** Outcome of parsing text as an ASCII decimal value. */
export type ParseNumberResult =
  | {
      /** A single numeric value was recognized. */
      state: 'valid';
      /** Decimal value with ASCII digits. Percent input yields a fraction. */
      value: NumericString;
    }
  | {
      /** Blank input is empty. Unrecognized or ambiguous input is invalid. */
      state: 'empty' | 'invalid';
    };

type Part = Intl.NumberFormatPart;
type Digits = (text: string) => string;

type NumberPattern = {
  readonly expression: RegExp;
  readonly negative: boolean;
  readonly scale: number;
  readonly decimal: string | undefined;
  readonly group: string | undefined;
};

const amountParts = new Set(['integer', 'fraction', 'group', 'decimal']);
const digitParts = new Set(['integer', 'fraction']);
const probes = [0, 1, 1.2, 1.23456789, 12, 1234567.5];
const cachedPatterns = new WeakMap<Intl.NumberFormat, readonly NumberPattern[]>();
const cachedVariants = new WeakMap<Intl.NumberFormat, readonly Intl.NumberFormat[]>();

function outputText(parts: readonly Part[], decode: Digits): string {
  return pasteSpaces(
    parts.map(({ type, value }) => (digitParts.has(type) ? decode(value) : value)).join(''),
  ).trim();
}

function numberPatterns(formatter: Intl.NumberFormat): readonly NumberPattern[] {
  const existing = cachedPatterns.get(formatter);
  if (existing) {
    return existing;
  }
  const { locale, style, numberingSystem, currency, currencyDisplay, unit, useGrouping } =
    formatter.resolvedOptions();
  const separatorProbe = getNumberFormat(locale, {
    style,
    numberingSystem,
    currency,
    currencyDisplay,
    unit,
    useGrouping,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const separatorParts = separatorProbe.formatToParts(style === 'percent' ? 123.4567 : 12345.67);
  const decimalPart = separatorParts.find(({ type }) => type === 'decimal');
  const groupPart = separatorParts.find(({ type }) => type === 'group');
  const decimal = decimalPart && pasteSpaces(decimalPart.value);
  const group = groupPart && pasteSpaces(groupPart.value);
  const separators = [decimal, group].filter((value): value is string => value !== undefined);
  const amount = ['\\d', ...separators.map(patternLiteral)].join('|');
  if (style === 'currency' || style === 'percent') {
    // Extract the amount independently of affixes, which can move or be omitted.
    const expression = new RegExp(`(?<amount>\\d(?:(?:${amount})*\\d)?)`, 'gu');
    const result = [false, true].map((negative) => ({
      expression,
      negative,
      scale: style === 'percent' ? -2 : 0,
      decimal,
      group,
    }));
    cachedPatterns.set(formatter, result);
    return result;
  }

  const samples = [...probes, 0.123456789].flatMap((probe) =>
    [probe, -probe].map((number) => ({
      number,
      parts: formatter.formatToParts(number),
    })),
  );
  const patterns = new Map<string, NumberPattern>();
  for (const { number, parts } of samples) {
    const negative = number < 0 || Object.is(number, -0);
    let sawAmount = false;
    const source = parts
      .map(({ type, value }) => {
        if (amountParts.has(type)) {
          const part = sawAmount ? '' : `(?<amount>(?:${amount})+)`;
          sawAmount = true;
          return part;
        }
        if (type === 'unit') {
          return '.+?';
        }
        return patternLiteral(value);
      })
      .join('');
    if (sawAmount) {
      patterns.set(JSON.stringify([source, negative]), {
        expression: new RegExp(`^${source}$`, 'gu'),
        negative,
        scale: 0,
        decimal,
        group,
      });
    }
  }

  const result = [...patterns.values()];
  cachedPatterns.set(formatter, result);
  return result;
}

function* amountCandidates(
  input: string,
  expression: RegExp,
): Iterable<{ amount: string; split: boolean }> {
  let previous: string | undefined;
  for (const match of input.matchAll(expression)) {
    const amount = match.groups?.amount;
    if (amount) {
      yield { amount, split: false };
      // Some ICU currency-name patterns put the name between two runs of digits.
      if (previous) {
        yield { amount: previous + amount, split: true };
      }
      previous = amount;
    }
  }
}

function readValue(
  amount: string,
  { decimal, group, scale, negative }: NumberPattern,
): { value: Intl.StringNumericLiteral; width: number } | undefined {
  const [whole, fraction = '', extra] = decimal ? amount.split(decimal) : [amount];
  const integer = group ? whole.replaceAll(group, '') : whole;
  if (extra !== undefined || !/^\d+$/u.test(integer + fraction)) {
    return undefined;
  }
  return { value: shiftDecimal(integer, fraction, scale, negative), width: fraction.length };
}

function groupingVariants(formatter: Intl.NumberFormat): readonly Intl.NumberFormat[] {
  const existing = cachedVariants.get(formatter);
  if (existing) {
    return existing;
  }

  const resolved = formatter.resolvedOptions();
  const variants = [formatter];
  for (const useGrouping of ['always', false] as const) {
    if (useGrouping !== resolved.useGrouping) {
      variants.push(getNumberFormat(resolved.locale, { ...resolved, useGrouping }));
    }
  }

  cachedVariants.set(formatter, variants);
  return variants;
}

function numericInput(value: Intl.StringNumericLiteral): Intl.StringNumericLiteral | bigint {
  return /^-?\d+$/u.test(value) && value !== '-0' ? BigInt(value) : value;
}

const maxFormatterFractionDigits = 100;

function candidateParts(
  formatter: Intl.NumberFormat,
  value: Intl.StringNumericLiteral,
  width: number,
  scale: number,
): Part[] {
  if (width <= maxFormatterFractionDigits) return formatter.formatToParts(numericInput(value));

  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  // Percent formatting shifts the decimal two places right before writing the body.
  const [displayWhole, displayFraction = ''] = shiftDecimal(whole, fraction, -scale, false).split('.');
  const digits = displayFraction.padEnd(width, '0');
  const head = digits.slice(0, maxFormatterFractionDigits - 1);
  // Keep the probe nonzero when the typed value is nonzero only beyond its precision.
  const tail = digits.slice(head.length);
  const last = tail.match(/[1-9](?=0*$)/u)?.[0] ?? '0';
  const probe = shiftDecimal(displayWhole, head + last, scale, negative);
  const { locale, numberingSystem } = formatter.resolvedOptions();
  const nativeDigits = Array.from(
    getNumberFormat(locale, { numberingSystem, useGrouping: false }).format(9876543210),
  ).reverse();
  return formatter.formatToParts(numericInput(probe)).map((part) =>
    part.type === 'fraction'
      ? { ...part, value: digits.replaceAll(/\d/gu, (digit) => nativeDigits[Number(digit)]) }
      : part,
  );
}

function matchingParts(
  formatter: Intl.NumberFormat,
  input: string,
  value: Intl.StringNumericLiteral,
  decode: Digits,
  width = 0,
  scale = 0,
): Part[] | undefined {
  const parts = candidateParts(formatter, value, width, scale);
  if (input === outputText(parts, (part) => part) || input === outputText(parts, decode)) {
    return parts;
  }
  return undefined;
}

function fractionFormatter(formatter: Intl.NumberFormat, digits: number): Intl.NumberFormat {
  const options = formatter.resolvedOptions();
  const width = Math.min(digits, maxFormatterFractionDigits);
  return getNumberFormat(options.locale, {
    ...options,
    minimumFractionDigits: width,
    maximumFractionDigits: width,
    minimumSignificantDigits: undefined,
    maximumSignificantDigits: undefined,
    roundingIncrement: undefined,
    roundingMode: undefined,
    roundingPriority: undefined,
    trailingZeroDisplay: undefined,
  });
}

function confirmCandidate(
  formatter: Intl.NumberFormat,
  input: string,
  { value, width }: { value: Intl.StringNumericLiteral; width: number },
  decode: Digits,
  scale: number,
  split: boolean,
  acceptsMarker?: (token: string) => boolean,
): { value: Intl.StringNumericLiteral; parts: Part[] } | undefined {
  const exact = fractionFormatter(formatter, width);
  let parts = matchingParts(exact, input, value, decode, width, scale);
  if (!parts && split) {
    // ICU can place a currency name inside the amount during its first calls only.
    const options = exact.resolvedOptions();
    parts = matchingParts(new Intl.NumberFormat(options.locale, options), input, value, decode, width, scale);
  }
  if (
    !parts ||
    (acceptsMarker && parts.some((part) => part.type === 'currency' && !acceptsMarker(part.value)))
  ) {
    return undefined;
  }

  const integer = decode(
    parts
      .filter(({ type }) => type === 'integer')
      .map((part) => part.value)
      .join(''),
  );
  const fraction = decode(
    parts
      .filter(({ type }) => type === 'fraction')
      .map((part) => part.value)
      .join(''),
  );
  if (!/^\d+$/u.test(integer + fraction)) {
    return undefined;
  }

  // The full output comparison also verifies accounting parentheses. When
  // negative zero has no visible sign, it may match the positive-zero output.
  const negative = parts.some(({ type }) => type === 'minusSign') || value.startsWith('-');
  const confirmed = shiftDecimal(integer, fraction, scale, negative);
  if (confirmed !== value) {
    return undefined;
  }
  return {
    value: confirmed === '-0' && matchingParts(exact, input, '0', decode, width, scale) ? '0' : confirmed,
    parts,
  };
}

function recordCurrencyMarkers(parts: readonly Part[], markers?: Set<string>): void {
  if (!markers) return;
  for (const { type, value } of parts) {
    if (type === 'currency') markers.add(pasteSpaces(value));
  }
}

function collectReadings(
  formatter: Intl.NumberFormat,
  input: string,
  decode: Digits,
  acceptsMarker?: (token: string) => boolean,
  observedMarkers?: Set<string>,
): Map<Intl.StringNumericLiteral, string | undefined> {
  const readings = new Map<Intl.StringNumericLiteral, string | undefined>();
  for (const infinity of ['-Infinity', 'Infinity'] as const) {
    const parts = matchingParts(formatter, input, infinity, decode);
    if (
      parts &&
      (!acceptsMarker ||
        parts.every(({ type, value }) => type !== 'currency' || acceptsMarker(value)))
    ) {
      readings.set(infinity, undefined);
      recordCurrencyMarkers(parts, observedMarkers);
    }
  }
  const normalized = decode(input);
  const allowSplit = formatter.resolvedOptions().currencyDisplay === 'name';
  for (const variant of groupingVariants(formatter)) {
    for (const pattern of numberPatterns(variant)) {
      for (const { amount, split } of amountCandidates(normalized, pattern.expression)) {
        if (split && !allowSplit) {
          continue;
        }
        const reading = readValue(amount, pattern);
        if (!reading) {
          continue;
        }
        const confirmed = confirmCandidate(
          variant,
          input,
          reading,
          decode,
          pattern.scale,
          split,
          acceptsMarker,
        );
        if (confirmed !== undefined) {
          readings.set(confirmed.value, amount);
          recordCurrencyMarkers(confirmed.parts, observedMarkers);
        }
      }
    }
  }
  return readings;
}

function* conflictingCurrencyReadings(
  formatter: Intl.NumberFormat,
  amount: string,
  decimalValue: Intl.StringNumericLiteral,
  decode: Digits,
): IterableIterator<Intl.StringNumericLiteral> {
  const { locale, numberingSystem, currency, currencyDisplay } = formatter.resolvedOptions();
  const neutral = getNumberFormat(locale, {
    style: 'currency',
    numberingSystem,
    currency,
    currencyDisplay,
  });

  // Plain decimal text supplies its own sign and literals. Compare its numeric
  // body with both currency patterns so digit options cannot hide a reading.
  for (const variant of new Set([formatter, neutral].flatMap(groupingVariants))) {
    for (const pattern of numberPatterns(variant)) {
      if (pattern.negative !== decimalValue.startsWith('-')) {
        continue;
      }
      const reading = readValue(amount, pattern);
      if (reading && reading.value !== decimalValue) {
        const { value, width } = reading;
        const parts = candidateParts(fractionFormatter(variant, width), value, width, pattern.scale);
        const body = outputText(
          parts.filter(({ type }) => amountParts.has(type)),
          decode,
        );
        if (body === amount) yield value;
      }
    }
  }
}

function plainNumberReadings(formatter: Intl.NumberFormat, input: string, decode: Digits) {
  const { locale, numberingSystem } = formatter.resolvedOptions();
  return collectReadings(getNumberFormat(locale, { numberingSystem }), input, decode);
}

function readPlainNumber(
  formatter: Intl.NumberFormat,
  readings: ReturnType<typeof collectReadings>,
  decode: Digits,
): ParseNumberResult {
  const { style } = formatter.resolvedOptions();
  const [reading] = readings;
  if (!reading || readings.size !== 1) {
    return { state: 'invalid' };
  }

  const [value, amount] = reading;
  if (amount === undefined) {
    return { state: 'valid', value };
  }
  if (
    style === 'currency' &&
    !conflictingCurrencyReadings(formatter, amount, value, decode).next().done
  ) {
    return { state: 'invalid' };
  }
  if (style === 'percent') {
    const [integer, fraction = ''] = value.replace(/^-/, '').split('.');
    return { state: 'valid', value: shiftDecimal(integer, fraction, -2, value.startsWith('-')) };
  }
  return { state: 'valid', value };
}

function strictNumber(formatter: Intl.NumberFormat, input: string): ParseNumberResult {
  const resolved = formatter.resolvedOptions();
  const decode = formatterDigits(resolved.locale, resolved.numberingSystem);
  const readings = collectReadings(formatter, input, decode);
  const [value] = readings.keys();
  if (value !== undefined && readings.size === 1) {
    return { state: 'valid', value };
  }
  if (readings.size === 0 && (resolved.style === 'currency' || resolved.style === 'percent')) {
    return readPlainNumber(formatter, plainNumberReadings(formatter, input, decode), decode);
  }
  return { state: 'invalid' };
}

function matchesCurrencyAffixes(
  formatter: Intl.NumberFormat,
  input: string,
  body: string,
  value: Intl.StringNumericLiteral,
): boolean {
  const parts = formatter.formatToParts(numericInput(value));
  const first = parts.findIndex((part) => amountParts.has(part.type));
  const last = parts.findLastIndex((part) => amountParts.has(part.type));
  if (first < 0 || parts.slice(first, last + 1).some((part) => !amountParts.has(part.type)))
    return false;
  const prefix = parts
    .slice(0, first)
    .map((part) => part.value)
    .join('');
  const suffix = parts
    .slice(last + 1)
    .map((part) => part.value)
    .join('');
  return pasteSpaces(prefix + body + suffix).trim() === input;
}

function readGrammar(
  formatter: Intl.NumberFormat,
  input: string,
  readings: Set<Intl.StringNumericLiteral>,
  observedMarkers?: Set<string>,
): void {
  const { locale, numberingSystem, style, currency } = formatter.resolvedOptions();
  const decode = formatterDigits(locale, numberingSystem);
  const { markers, accounting, acceptsMarker } = numberAffixes(formatter);
  const native = collectReadings(formatter, input, decode, acceptsMarker, observedMarkers);
  if (native.size) {
    for (const value of native.keys()) readings.add(value);
    return;
  }
  const plain = bodyPattern(locale, { numberingSystem });
  const styled = currency ? bodyPattern(locale, { numberingSystem, style, currency }) : plain;
  function readBody(text: string, negative: boolean, marker?: string) {
    const marked = marker !== undefined;
    const body = decode(text);
    const plainMatch = plain.exec(body)?.groups;
    if (!marked && !plainMatch) return;
    const styledMatch = styled.source === plain.source ? undefined : styled.exec(body)?.groups;
    for (const match of [plainMatch, styledMatch]) {
      if (!match) continue;
      const value = shiftDecimal(
        match.integer.replace(/\D/gu, ''),
        match.fraction ?? '',
        style === 'percent' ? -2 : 0,
        negative,
      );
      if (
        marked &&
        match === plainMatch &&
        styled.source !== plain.source &&
        matchesCurrencyAffixes(formatter, input, text, value)
      )
        continue;
      readings.add(value);
      if (marker !== undefined) observedMarkers?.add(marker);
    }
  }

  if (style === 'unit') {
    const signed = getNumberFormat(locale, {
      ...formatter.resolvedOptions(),
      signDisplay: 'always',
    });
    const minus = signed.formatToParts(-1).find((part) => part.type === 'minusSign')?.value;
    const localized = minus ? input.replace(/^[−-]/u, minus) : input;
    for (const value of collectReadings(signed, localized, decode).keys()) readings.add(value);
    return;
  }
  if (currency) {
    for (const [value, amount] of plainNumberReadings(formatter, input, decode)) {
      readings.add(value);
      if (amount === undefined) continue;
      for (const alternative of conflictingCurrencyReadings(formatter, amount, value, decode)) {
        readings.add(alternative);
      }
      readBody(amount, value.startsWith('-'));
    }
  } else if (style === 'percent') {
    const plainReadings = plainNumberReadings(formatter, input, decode);
    const unmarked = readPlainNumber(formatter, plainReadings, decode);
    if (unmarked.state === 'valid') {
      readings.add(unmarked.value);
      return;
    }
    for (const [value, amount] of plainReadings) {
      if (amount === undefined) readings.add(value);
      else readBody(amount, value.startsWith('-'));
    }
  }
  readAffixes(input, currency, markers, accounting, (body, negative, marker) => {
    if (marker === undefined || acceptsMarker(marker)) readBody(body, negative, marker);
  });
}

/**
 * Parses localized decimal, currency, percent, or unit input without rounding the typed amount.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param text - Localized numeric text, optionally with surrounding whitespace.
 * @param options - Intl number style and affixes, parsing mode, and input locales. Defaults to lenient decimal parsing.
 * @returns Valid with an ASCII decimal string, empty for blank input, or invalid for unrecognized or conflicting readings. Percent input returns a fraction.
 * @throws RangeError for nonstandard notation or signDisplay set to never.
 * @example
 * parseNumber("en-US", "12.5%", { style: "percent" }) // { state: "valid", value: "0.125" }
 */
export function parseNumber(
  locale: Intl.LocalesArgument,
  text: string,
  options: ParseNumberOptions = {},
): ParseNumberResult {
  const { mode, inputLocales } = options;
  const formatter = getNumberFormat(locale, options);
  const resolved = formatter.resolvedOptions();
  if (resolved.notation !== 'standard')
    throw new RangeError('parseNumber supports only standard notation');
  if (resolved.signDisplay === 'never')
    throw new RangeError("parseNumber does not support signDisplay: 'never'");
  const input = pasteSpaces(text).trim();
  if (!input) return { state: 'empty' };
  if (mode === 'strict') return strictNumber(formatter, input);
  const readings = new Set<Intl.StringNumericLiteral>();
  const grammars = resolveInputLocales(locale, inputLocales).map((tag) =>
    getNumberFormat(tag, options),
  );
  const markers = resolved.currency && grammars.length > 1 ? new Set<string>() : undefined;
  for (const grammar of grammars) readGrammar(grammar, input, readings, markers);
  if (
    readings.size === 1 &&
    markers &&
    [...markers].some((marker) =>
      grammars.some((grammar) => hasForeignCurrencyMarker(grammar, marker)),
    )
  )
    return { state: 'invalid' };
  const [value] = readings;
  return readings.size === 1 && value !== undefined
    ? { state: 'valid', value }
    : { state: 'invalid' };
}
