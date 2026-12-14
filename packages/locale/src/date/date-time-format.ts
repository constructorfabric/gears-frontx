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

function dateTimeDefaults(locales: readonly string[], options?: Intl.DateTimeFormatOptions) {
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-cached-formatter:p1:inst-runtime-default-key
  const inheritsTimeZone = options?.timeZone === undefined;
  const { DateTimeFormat } = Intl;

  // Native Node Intl fixes its locale at startup and updates its time zone on TZ writes.
  if (usesNativeNodeIntl && DateTimeFormat === initialDateTimeFormat) {
    return inheritsTimeZone ? [nodeProcess.env.TZ] : undefined;
  }

  const inheritsLocale =
    DateTimeFormat.supportedLocalesOf(locales, { localeMatcher: 'lookup' }).length === 0;
  if (inheritsLocale) {
    const { locale, timeZone } = new DateTimeFormat().resolvedOptions();
    return [locale, inheritsTimeZone ? timeZone : undefined];
  }

  if (inheritsTimeZone) {
    return [runtime.Temporal?.Now.timeZoneId() ?? new DateTimeFormat().resolvedOptions().timeZone];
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
