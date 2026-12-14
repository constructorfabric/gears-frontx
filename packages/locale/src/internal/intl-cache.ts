import { canonicalLocales } from './locales.js';

// Bound retention when callers supply many distinct locales or option combinations.
const cacheCapacity = 128;

// @cpt-state:cpt-frontx-locale-state-locale-facts-cached-formatter:p2
export function createBoundedCache<Value>(
  capacity = cacheCapacity,
): (key: string, create: () => Value) => Value {
  const cache = new Map<string, Value>();

  return (key, create) => {
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-if-cached
    const cached = cache.get(key);
    if (cached !== undefined) {
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-if-cached
      // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-return-cached
      // @cpt-begin:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-cached-hit
      return cached;
      // @cpt-end:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-cached-hit
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-return-cached
    }

    const value = create();
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-if-cache-full
    if (cache.size === capacity) {
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-if-cache-full
      // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-evict-oldest
      // @cpt-begin:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-cached-evicted
      const oldest = cache.keys().next();
      if (!oldest.done) {
        cache.delete(oldest.value);
      }
      // @cpt-end:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-cached-evicted
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-evict-oldest
    }

    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-store-formatter
    // @cpt-begin:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-absent-cached
    // @cpt-begin:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-evicted-cached
    cache.set(key, value);
    // @cpt-end:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-evicted-cached
    // @cpt-end:cpt-frontx-locale-state-locale-facts-cached-formatter:p2:inst-st-absent-cached
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-store-formatter
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-return-new-formatter
    return value;
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-return-new-formatter
  };
}

// @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-select-option-keys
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
// @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-select-option-keys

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

  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-snapshot-options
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
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-snapshot-options

  return { snapshot, key: cacheable ? JSON.stringify(entries) : undefined };
}

// @cpt-algo:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-formatter-cache:p1
export function cachedFormatter<Options extends [options?: object], Formatter extends object>(
  kind: FormatterKind,
  getConstructor: () => new (locale: Intl.LocalesArgument, ...options: Options) => Formatter,
  runtimeDefaults?: (
    locales: readonly string[],
    ...options: Options
  ) => { key: unknown; overrides?: object } | undefined,
): (locale: Intl.LocalesArgument, ...options: Options) => Formatter {
  const getCached = createBoundedCache<Formatter>();

  return (locale, ...options) => {
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-cache-canonicalize
    const locales = canonicalLocales(locale);
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-cache-canonicalize
    const { snapshot, key } = snapshotOptions(options[0], formatterOptions[kind]);
    if (options.length > 0) {
      options[0] = snapshot;
    }

    // Read the constructor on a miss so a polyfill installed later can handle it.
    const create = () => {
      // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-build-formatter
      const Constructor = getConstructor();
      return new Constructor(locales, ...options);
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-build-formatter
    };

    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-if-uncacheable
    if (key === undefined) {
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-if-uncacheable
      // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-return-uncached
      return create();
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-return-uncached
    }

    const defaults = runtimeDefaults?.(locales, ...options);
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-form-key
    const cacheKey = JSON.stringify([locales, key, defaults?.key]);
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-form-key
    return getCached(cacheKey, () => {
      // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-apply-default-overrides
      if (defaults?.overrides) {
        options[0] = { __proto__: null, ...snapshot, ...defaults.overrides };
      }
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-apply-default-overrides
      // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-freeze-formatter
      return Object.freeze(create());
      // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-freeze-formatter
    });
  };
}
