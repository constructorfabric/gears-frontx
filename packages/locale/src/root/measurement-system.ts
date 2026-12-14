import { canonicalLocales, resolveLocale } from '../internal/locales.js';
import { territories } from '../internal/territories.js';
import { getUnicodeKeywords } from '../internal/unicode-extension.js';
import { measurementSystem, temperatureSystem } from './measurement-data.js';
import { subdivisions } from './subdivision-data.js';

const measurementSystems = ['metric', 'ussystem', 'uksystem'] as const;

/** CLDR measurement system identifier. */
export type MeasurementSystem = (typeof measurementSystems)[number];

/** Selects which regional measurement preference to read. */
export type MeasurementSystemOptions = {
  /** Use `temperature` to prefer the regional temperature system. Defaults to the general system. */
  category?: 'temperature';
};

/**
 * Looks up the regional measurement system, honoring a valid Unicode `ms` override before `rg`.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param options - Measurement category. Defaults to the general measurement system.
 * @returns The CLDR system identifier.
 * @example
 * getMeasurementSystem("en-GB-u-ms-ussystem") // "ussystem"
 */
export function getMeasurementSystem(
  locale: Intl.LocalesArgument,
  options?: MeasurementSystemOptions,
): MeasurementSystem {
  const resolved = new Intl.Locale(resolveLocale(canonicalLocales(locale)));
  const keywords = getUnicodeKeywords(resolved);
  const requestedSystem = keywords.get('ms');
  const systemOverride = measurementSystems.find((system) => system === requestedSystem);
  if (systemOverride) {
    return systemOverride;
  }

  const regionCode = keywords.get('rg') ?? '';
  const requestedRegion = regionCode.slice(0, 2).toUpperCase();
  const regionOverride =
    territories.has(requestedRegion) &&
    (/^[a-z]{2}zzzz$/u.test(regionCode) || subdivisions.has(regionCode))
      ? requestedRegion
      : undefined;
  const region = regionOverride ?? resolved.region ?? resolved.maximize().region ?? '001';

  const categorySystem =
    options?.category === 'temperature' ? temperatureSystem[region] : undefined;
  return categorySystem ?? measurementSystem[region] ?? measurementSystem['001'];
}
