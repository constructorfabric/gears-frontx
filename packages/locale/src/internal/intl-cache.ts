import { canonicalLocales } from './locales.js';

// Bound retention when callers supply many distinct locales or option combinations.
const cacheCapacity = 128;

export function createBoundedCache<Value>(
  capacity = cacheCapacity,
): (key: string, create: () => Value) => Value {
  const cache = new Map<string, Value>();

  return (key, create) => {
    const cached = cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const value = create();
    if (cache.size === capacity) {
      const oldest = cache.keys().next();
      if (!oldest.done) {
        cache.delete(oldest.value);
      }
    }

    cache.set(key, value);
    return value;
  };
}

const digitOptions = [
  'minimumIntegerDigits',
  'minimumFractionDigits',
  'maximumFractionDigits',
  'minimumSignificantDigits',
  'maximumSignificantDigits',
  'roundingIncrement',
  'roundingMode',
  'roundingPriority',
  'trailingZeroDisplay',
] as const;

const formatterOptions = {
  NumberFormat: [
    'localeMatcher',
    'numberingSystem',
    'style',
    'currency',
    'currencyDisplay',
    'currencySign',
    'unit',
    'unitDisplay',
    'notation',
    ...digitOptions,
    'compactDisplay',
    'useGrouping',
    'signDisplay',
  ],
  DateTimeFormat: [
    'localeMatcher',
    'calendar',
    'numberingSystem',
    'hour12',
    'hourCycle',
    'timeZone',
    'weekday',
    'era',
    'year',
    'month',
    'day',
    'dayPeriod',
    'hour',
    'minute',
    'second',
    'fractionalSecondDigits',
    'timeZoneName',
    'formatMatcher',
    'dateStyle',
    'timeStyle',
  ],
  Collator: [
    'usage',
    'localeMatcher',
    'collation',
    'numeric',
    'caseFirst',
    'sensitivity',
    'ignorePunctuation',
  ],
  PluralRules: ['localeMatcher', 'type', ...digitOptions],
  ListFormat: ['localeMatcher', 'type', 'style'],
  DisplayNames: ['localeMatcher', 'style', 'type', 'fallback', 'languageDisplay'],
  RelativeTimeFormat: ['localeMatcher', 'numberingSystem', 'style', 'numeric'],
  DurationFormat: [
    'localeMatcher',
    'numberingSystem',
    'style',
    ...[
      'years',
      'months',
      'weeks',
      'days',
      'hours',
      'minutes',
      'seconds',
      'milliseconds',
      'microseconds',
      'nanoseconds',
    ].flatMap((unit) => [unit, `${unit}Display`]),
    'fractionalDigits',
  ],
  Segmenter: ['localeMatcher', 'granularity'],
} as const;

export type FormatterKind = keyof typeof formatterOptions;

function snapshotOptions(
  options: object | undefined,
  names: readonly string[],
): { readonly snapshot: object | undefined; readonly key: string | undefined } {
  if (options === undefined) {
    return { snapshot: options, key: '[]' };
  }

  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) {
    return { snapshot: options, key: undefined };
  }

  const source = options as Record<string, unknown>;
  const snapshot = Object.create(null) as Record<string, unknown>;
  const entries = [];
  let cacheable = true;

  // Intl reads inherited properties and accessors. Use the same values for
  // construction and the key, even when a getter or proxy changes between reads.
  for (const name of names) {
    const value = source[name];
    if (value === undefined) {
      continue;
    }
    snapshot[name] = value;
    if (
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      entries.push([name, value]);
    } else {
      // Coercion can run user code. Leave it to Intl and avoid sharing the result.
      cacheable = false;
    }
  }

  return { snapshot, key: cacheable ? JSON.stringify(entries) : undefined };
}

export function cachedFormatter<Options extends [options?: object], Formatter extends object>(
  kind: FormatterKind,
  getConstructor: () => new (locale: Intl.LocalesArgument, ...options: Options) => Formatter,
  runtimeKey?: (locales: readonly string[], ...options: Options) => unknown,
): (locale: Intl.LocalesArgument, ...options: Options) => Formatter {
  const getCached = createBoundedCache<Formatter>();

  return (locale, ...options) => {
    const locales = canonicalLocales(locale);
    const { snapshot, key } = snapshotOptions(options[0], formatterOptions[kind]);
    if (options.length > 0) {
      options[0] = snapshot;
    }

    // Read the constructor on a miss so a polyfill installed later can handle it.
    const create = () => {
      const Constructor = getConstructor();
      return new Constructor(locales, ...options);
    };

    return key === undefined
      ? create()
      : getCached(JSON.stringify([locales, key, runtimeKey?.(locales, ...options)]), () =>
          Object.freeze(create()),
        );
  };
}
