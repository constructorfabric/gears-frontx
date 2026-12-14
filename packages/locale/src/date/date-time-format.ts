import { cachedFormatter } from '../internal/intl-cache.js';

const runtime = globalThis as typeof globalThis & {
  Temporal?: { Now: { timeZoneId: () => string } };
  process?: {
    env: { TZ?: string };
    getBuiltinModule?: (id: 'node:worker_threads') => { isMainThread: boolean } | undefined;
  };
};
const nodeProcess = runtime.process;
const nodeMainThread = nodeProcess?.getBuiltinModule?.('node:worker_threads')?.isMainThread;

const initialDateTimeFormat = Intl.DateTimeFormat;
const usesNativeNodeIntl =
  nodeMainThread &&
  Function.prototype.toString.call(initialDateTimeFormat).endsWith('{ [native code] }');

// @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-refresh-default-zone
// Include local mean time and sample both seasons under past and current DST rules.
const timeZoneProbes = [
  new Date(Date.UTC(1800, 0, 1)),
  new Date(Date.UTC(1970, 0, 1)),
  new Date(Date.UTC(2000, 0, 1)),
  new Date(Date.UTC(2000, 6, 1)),
  new Date(Date.UTC(2030, 0, 1)),
  new Date(Date.UTC(2030, 6, 1)),
];
let defaultTimeZoneCache:
  | {
      formatterConstructor: typeof Intl.DateTimeFormat;
      fingerprint: string;
      timeZone: string;
      checkedAt: number;
    }
  | undefined;

function defaultTimeZone(DateTimeFormat: typeof Intl.DateTimeFormat): string {
  const fingerprint = timeZoneProbes.map((date) => date.getTimezoneOffset()).join(',');
  const now = globalThis.performance?.now() ?? Date.now();

  // Resolve immediately when a sampled offset changes. Otherwise, check the zone ID
  // at most once per second to pick up changes with matching offsets within about a second.
  if (
    defaultTimeZoneCache?.formatterConstructor !== DateTimeFormat ||
    defaultTimeZoneCache.fingerprint !== fingerprint ||
    now - defaultTimeZoneCache.checkedAt >= 1000
  ) {
    defaultTimeZoneCache = {
      formatterConstructor: DateTimeFormat,
      fingerprint,
      timeZone: new DateTimeFormat().resolvedOptions().timeZone,
      checkedAt: now,
    };
  }

  return defaultTimeZoneCache.timeZone;
}
// @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-refresh-default-zone

function dateTimeDefaults(locales: readonly string[], options?: Intl.DateTimeFormatOptions) {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-runtime-default-key
  const inheritsTimeZone = options?.timeZone === undefined;
  const { DateTimeFormat } = Intl;

  // Native Node Intl fixes its locale at startup and updates its time zone on TZ writes.
  if (usesNativeNodeIntl && DateTimeFormat === initialDateTimeFormat) {
    return inheritsTimeZone ? { key: [nodeProcess.env.TZ] } : undefined;
  }

  const inheritsLocale =
    DateTimeFormat.supportedLocalesOf(locales, { localeMatcher: 'lookup' }).length === 0;
  if (inheritsLocale) {
    const { locale, timeZone } = new DateTimeFormat().resolvedOptions();
    return { key: [locale, inheritsTimeZone ? timeZone : undefined] };
  }

  if (inheritsTimeZone) {
    if (runtime.Temporal) {
      return { key: [runtime.Temporal.Now.timeZoneId()] };
    }

    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-refresh-default-zone
    const timeZone = defaultTimeZone(DateTimeFormat);
    // Keep new formatters on the detected zone between probes.
    return { key: [timeZone], overrides: { timeZone } };
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-refresh-default-zone
  }
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-runtime-default-key
}

/**
 * Gets a cached Intl date and time formatter.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param options - Intl date and time options. Defaults to numeric date fields and the runtime time zone.
 * @returns A shared, frozen Intl.DateTimeFormat.
 */
// @cpt-dod:cpt-frontx-locale-dod-dates-times-instants:p1
export const getDateTimeFormat = cachedFormatter(
  'DateTimeFormat',
  () => Intl.DateTimeFormat,
  dateTimeDefaults,
);
