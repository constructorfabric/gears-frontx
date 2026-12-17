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

/** Outcome of parsing localized number text. */
export type ParseNumberResult =
  | {
      /** A single numeric value was recognized. */
      state: 'valid';
      /** ASCII decimal for a finite value, or 'Infinity' or '-Infinity'. Finite percents yield a fraction. */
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
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  }

  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
}

function* amountCandidates(
  input: string,
  expression: RegExp,
): Iterable<{ amount: string; split: boolean }> {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-number-candidates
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-number-candidates
}

function readValue(
  amount: string,
  { decimal, group, scale, negative }: NumberPattern,
): { value: Intl.StringNumericLiteral; width: number } | undefined {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-number-candidates
  const [whole, fraction = '', extra] = decimal ? amount.split(decimal) : [amount];
  const integer = group ? whole.replaceAll(group, '') : whole;
  if (extra !== undefined || !/^\d+$/u.test(integer + fraction)) {
    return undefined;
  }
  return { value: shiftDecimal(integer, fraction, scale, negative), width: fraction.length };
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-number-candidates
}

function groupingVariants(formatter: Intl.NumberFormat): readonly Intl.NumberFormat[] {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-grouping-variants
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-grouping-variants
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
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-match-fraction
  let parts: Part[] | undefined;
  let probe = value;
  if (width <= maxFormatterFractionDigits) {
    parts = formatter.formatToParts(numericInput(value));
    if (value.endsWith('Infinity') || !parts.some(({ type }) => type === 'infinity')) return parts;
  }

  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  // Percent formatting shifts the decimal two places right before writing the body.
  const [displayWhole, displayFraction = ''] = shiftDecimal(whole, fraction, -scale, false).split('.');
  const digits = displayFraction.padEnd(width, '0');
  if (!parts) {
    const head = digits.slice(0, maxFormatterFractionDigits - 1);
    // Keep the probe nonzero when the typed value is nonzero only beyond its precision.
    const tail = digits.slice(head.length);
    const last = tail.match(/[1-9](?=0*$)/u)?.[0] ?? '0';
    probe = shiftDecimal(displayWhole, head + last, scale, negative);
    parts = formatter.formatToParts(numericInput(probe));
  }

  const overflow = parts.some(({ type }) => type === 'infinity');
  if (overflow) {
    // Intl can format a BigInt even when a finite decimal string overflows.
    parts = formatter.formatToParts(BigInt(negative ? `-${whole}` : whole));
  }
  const { locale, numberingSystem, currencyDisplay } = formatter.resolvedOptions();
  let currencyName: string | undefined;
  if (overflow && currencyDisplay === 'name') {
    // Preserve the fraction and trailing integer digits for plural selection,
    // keeping the name probe inside Intl's decimal magnitude range.
    const [, probeFraction = ''] = probe.split('.');
    const nameProbe = shiftDecimal(`1${whole.slice(-250)}`, probeFraction, 0, negative);
    currencyName = formatter.formatToParts(nameProbe).find(({ type }) => type === 'currency')?.value;
  }
  const nativeDigits = Array.from(
    getNumberFormat(locale, { numberingSystem, useGrouping: false }).format(9876543210),
  ).reverse();
  const localize = (text: string) =>
    text.replaceAll(/\d/gu, (digit) => nativeDigits[Number(digit)]);
  let integerOffset = 0;
  return parts.map((part) => {
    if (part.type === 'fraction') return { ...part, value: localize(digits) };
    if (part.type === 'currency' && currencyName !== undefined) return { ...part, value: currencyName };
    // A percent probe from the truncated integer ends in two zero digits.
    if (overflow && scale !== 0 && part.type === 'integer') {
      const end = integerOffset + Array.from(part.value).length;
      const value = localize(displayWhole.slice(integerOffset, end));
      integerOffset = end;
      return { ...part, value };
    }
    return part;
  });
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-match-fraction
}

function matchingParts(
  formatter: Intl.NumberFormat,
  input: string,
  value: Intl.StringNumericLiteral,
  decode: Digits,
  width = 0,
  scale = 0,
): Part[] | undefined {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-confirm-number-candidate
  const parts = candidateParts(formatter, value, width, scale);
  if (input === outputText(parts, (part) => part) || input === outputText(parts, decode)) {
    return parts;
  }
  return undefined;
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-confirm-number-candidate
}

function fractionFormatter(formatter: Intl.NumberFormat, digits: number): Intl.NumberFormat {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-match-fraction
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-match-fraction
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
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-match-fraction
  const exact = fractionFormatter(formatter, width);
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-match-fraction
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-confirm-number-candidate
  let parts = matchingParts(exact, input, value, decode, width, scale);
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-number-candidates
  if (!parts && split) {
    // ICU can place a currency name inside the amount during its first calls only.
    const options = exact.resolvedOptions();
    parts = matchingParts(new Intl.NumberFormat(options.locale, options), input, value, decode, width, scale);
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-number-candidates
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-confirm-number-candidate
}

function recordCurrencyMarkers(parts: readonly Part[], markers?: Set<string>): void {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
  if (!markers) return;
  for (const { type, value } of parts) {
    if (type === 'currency') markers.add(pasteSpaces(value));
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
}

function collectReadings(
  formatter: Intl.NumberFormat,
  input: string,
  decode: Digits,
  acceptsMarker?: (token: string) => boolean,
  observedMarkers?: Set<string>,
): Map<Intl.StringNumericLiteral, string | undefined> {
  const readings = new Map<Intl.StringNumericLiteral, string | undefined>();
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-grammar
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-grammar
}

function* conflictingCurrencyReadings(
  formatter: Intl.NumberFormat,
  amount: string,
  decimalValue: Intl.StringNumericLiteral,
  decode: Digits,
): IterableIterator<Intl.StringNumericLiteral> {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
}

function plainNumberReadings(formatter: Intl.NumberFormat, input: string, decode: Digits) {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
  const { locale, numberingSystem } = formatter.resolvedOptions();
  return collectReadings(getNumberFormat(locale, { numberingSystem }), input, decode);
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
}

function readPlainNumber(
  formatter: Intl.NumberFormat,
  readings: ReturnType<typeof collectReadings>,
  decode: Digits,
): ParseNumberResult {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
  const { style } = formatter.resolvedOptions();
  const [reading] = readings;
  if (!reading || readings.size !== 1) {
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    return { state: 'invalid' };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  }

  const [value, amount] = reading;
  if (amount === undefined) {
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    return { state: 'valid', value };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
  }
  if (
    style === 'currency' &&
    !conflictingCurrencyReadings(formatter, amount, value, decode).next().done
  ) {
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    return { state: 'invalid' };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  }
  if (style === 'percent') {
    const [integer, fraction = ''] = value.replace(/^-/, '').split('.');
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    return { state: 'valid', value: shiftDecimal(integer, fraction, -2, value.startsWith('-')) };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
  }
  // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
  // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
  return { state: 'valid', value };
  // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
  // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
}

// @cpt-algo:cpt-frontx-locale-algo-numbers-strict-reading:p1
function strictNumber(formatter: Intl.NumberFormat, input: string): ParseNumberResult {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-grammar
  const resolved = formatter.resolvedOptions();
  const decode = formatterDigits(resolved.locale, resolved.numberingSystem);
  // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-read
  const readings = collectReadings(formatter, input, decode);
  // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-read
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-grammar
  const [value] = readings.keys();
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-if-strict-one
  if (value !== undefined && readings.size === 1) {
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-if-strict-one
    // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-return-strict-number
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    return { state: 'valid', value };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
    // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-return-strict-number
  }
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-if-strict-unmarked
  if (readings.size === 0 && (resolved.style === 'currency' || resolved.style === 'percent')) {
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-if-strict-unmarked
    // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-read
    return readPlainNumber(formatter, plainNumberReadings(formatter, input, decode), decode);
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-read
    // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-strict-unmarked
  }
  // @cpt-begin:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-return-strict-invalid
  // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
  return { state: 'invalid' };
  // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
  // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  // @cpt-end:cpt-frontx-locale-algo-numbers-strict-reading:p1:inst-return-strict-invalid
}

function matchesCurrencyAffixes(
  formatter: Intl.NumberFormat,
  input: string,
  body: string,
  value: Intl.StringNumericLiteral,
): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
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
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
}

// @cpt-algo:cpt-frontx-locale-algo-numbers-lenient-reading:p1
function readGrammar(
  formatter: Intl.NumberFormat,
  input: string,
  readings: Set<Intl.StringNumericLiteral>,
  observedMarkers?: Set<string>,
): boolean {
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  const { locale, numberingSystem, style, currency } = formatter.resolvedOptions();
  const decode = formatterDigits(locale, numberingSystem);
  const { markers, accounting, acceptsMarker } = numberAffixes(formatter);
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-prefer-native-reading
  const native = collectReadings(formatter, input, decode, acceptsMarker, observedMarkers);
  if (native.size) {
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
    for (const value of native.keys()) readings.add(value);
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
    return false;
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-prefer-native-reading
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  const plain = bodyPattern(locale, { numberingSystem });
  const styled = currency ? bodyPattern(locale, { numberingSystem, style, currency }) : plain;
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-derive-number-grammar
  let rejectedGrouping = false;
  function readBody(text: string, negative: boolean, marker?: string) {
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
    const marked = marker !== undefined;
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-number-body
    const body = decode(text);
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-number-body
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
    const plainMatch = plain.exec(body)?.groups;
    if (!marked && !plainMatch) return;
    const styledMatch = styled.source === plain.source ? undefined : styled.exec(body)?.groups;
    for (const match of [plainMatch, styledMatch]) {
      if (!match) continue;
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
      const value = shiftDecimal(
        match.integer.replace(/\D/gu, ''),
        match.fraction ?? '',
        style === 'percent' ? -2 : 0,
        negative,
      );
      // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
      if (
        marked &&
        match === plainMatch &&
        styled.source !== plain.source &&
        matchesCurrencyAffixes(formatter, input, text, value)
      )
        continue;
      // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-separators
      // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-number-body
      if (match.grouped?.startsWith('0')) {
        rejectedGrouping = true;
        continue;
      }
      // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-number-body
      // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      readings.add(value);
      if (marker !== undefined) observedMarkers?.add(marker);
      // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
    }
  }

  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-unit-sign
  if (style === 'unit') {
    const signed = getNumberFormat(locale, {
      ...formatter.resolvedOptions(),
      signDisplay: 'always',
    });
    const parts = signed.formatToParts(-1);
    const index = parts.findIndex(({ type }) => type === 'minusSign');
    const minus = parts[index]?.value;
    // Keep only the controls touching the sign. The input supplies any unit and spacing.
    const before = parts[index - 1]?.value.match(/\p{Bidi_Control}+$/u)?.[0] ?? '';
    const after = parts[index + 1]?.value.match(/^\p{Bidi_Control}+/u)?.[0] ?? '';
    const localized = minus
      ? input.replace(/^\p{Bidi_Control}*[−-]\p{Bidi_Control}*/u, () => before + minus + after)
      : input;
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
    for (const value of collectReadings(signed, localized, decode).keys()) readings.add(value);
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
    return false;
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-unit-sign
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-plain-currency
  if (currency) {
    for (const [value, amount] of plainNumberReadings(formatter, input, decode)) {
      // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      readings.add(value);
      // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      if (amount === undefined) continue;
      for (const alternative of conflictingCurrencyReadings(formatter, amount, value, decode)) {
        // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
        readings.add(alternative);
        // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      }
      readBody(amount, value.startsWith('-'));
    }
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-plain-currency
  // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-plain-percent
  } else if (style === 'percent') {
    const plainReadings = plainNumberReadings(formatter, input, decode);
    const unmarked = readPlainNumber(formatter, plainReadings, decode);
    if (unmarked.state === 'valid') {
      // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      readings.add(unmarked.value);
      // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      return false;
    }
    for (const [value, amount] of plainReadings) {
      // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      if (amount === undefined) readings.add(value);
      // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-return-lenient-readings
      else readBody(amount, value.startsWith('-'));
    }
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-read-plain-percent
  readAffixes(input, currency, markers, accounting, (body, negative, marker) => {
    // @cpt-begin:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-reject-other-currency
    if (marker === undefined || acceptsMarker(marker)) readBody(body, negative, marker);
    // @cpt-end:cpt-frontx-locale-algo-numbers-lenient-reading:p1:inst-reject-other-currency
  });
  return rejectedGrouping;
}

/**
 * Parses localized decimal, currency, percent, or unit input without rounding the typed amount.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param text - Localized numeric text, optionally with surrounding whitespace.
 * @param options - Intl number style and affixes, parsing mode, and input locales. Defaults to lenient decimal parsing.
 * @returns Valid with an ASCII decimal or infinity string, empty for blank input, or invalid for unrecognized or conflicting readings. Finite percents yield a fraction.
 * @throws RangeError for nonstandard notation or signDisplay set to never.
 * @example
 * parseNumber("en-US", "12.5%", { style: "percent" }) // { state: "valid", value: "0.125" }
 */
// @cpt-flow:cpt-frontx-locale-flow-numbers-parse:p1
// @cpt-algo:cpt-frontx-locale-algo-numbers-parse:p1
// @cpt-state:cpt-frontx-locale-state-numbers-parse-attempt:p2
// @cpt-dod:cpt-frontx-locale-dod-numbers-parse:p1
// @cpt-dod:cpt-frontx-locale-dod-numbers-round-trip:p1
export function parseNumber(
  locale: Intl.LocalesArgument,
  text: string,
  options: ParseNumberOptions = {},
): ParseNumberResult {
  const { mode, inputLocales } = options;
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-parse-formatter
  const formatter = getNumberFormat(locale, options);
  const resolved = formatter.resolvedOptions();
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-parse-formatter
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-reject-unsupported-options
  if (resolved.notation !== 'standard')
    throw new RangeError('parseNumber supports only standard notation');
  if (resolved.signDisplay === 'never')
    throw new RangeError("parseNumber does not support signDisplay: 'never'");
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-reject-unsupported-options
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-normalize-number-input
  const input = pasteSpaces(text).trim();
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-normalize-number-input
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-number-empty
  // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-empty
  if (!input) return { state: 'empty' };
  // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-empty
  // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-number-empty
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-number-strict
  if (mode === 'strict') return strictNumber(formatter, input);
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-number-strict
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-collect-number-readings
  const readings = new Set<Intl.StringNumericLiteral>();
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-collect-number-readings
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-number-grammars
  const grammars = resolveInputLocales(locale, inputLocales).map((tag) =>
    getNumberFormat(tag, options),
  );
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-number-grammars
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-if-foreign-marker
  const markers = resolved.currency && grammars.length > 1 ? new Set<string>() : undefined;
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-if-foreign-marker
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-collect-number-readings
  // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-read
  const rejectedGrouping = grammars.some((grammar) =>
    readGrammar(grammar, input, readings, markers),
  );
  // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-received-read
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-collect-number-readings
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-if-foreign-marker
  if (
    readings.size === 1 &&
    markers &&
    [...markers].some((marker) =>
      grammars.some((grammar) => hasForeignCurrencyMarker(grammar, marker)),
    )
  )
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-if-foreign-marker
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
    // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-foreign-marker
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    return { state: 'invalid' };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-foreign-marker
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  // @cpt-begin:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-number-reading
  const [value] = readings;
  return !rejectedGrouping && readings.size === 1 && value !== undefined
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    ? { state: 'valid', value }
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-valid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-valid
    // @cpt-begin:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
    // @cpt-begin:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    : { state: 'invalid' };
    // @cpt-end:cpt-frontx-locale-state-numbers-parse-attempt:p1:inst-st-read-invalid
    // @cpt-end:cpt-frontx-locale-flow-numbers-parse:p1:inst-return-number-not-valid
  // @cpt-end:cpt-frontx-locale-algo-numbers-parse:p1:inst-return-number-reading
}
