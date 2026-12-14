import { canonicalLocales, resolveLocale } from '../internal/locales.js';
import { territories } from '../internal/territories.js';
import { getUnicodeExtension } from '../internal/unicode-extension.js';
import { measurementSystem, temperatureSystem } from './measurement-data.js';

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
  const extension = getUnicodeExtension(resolved);
  const requestedSystem = /(?:^|-)ms-([a-z0-9]{3,8})(?=-(?:[a-z0-9]{2})(?:-|$)|$)/u.exec(
    extension,
  )?.[1];
  const systemOverride = measurementSystems.find((system) => system === requestedSystem);
  if (systemOverride) {
    return systemOverride;
  }

  const requestedRegion = /(?:^|-)rg-([a-z]{2})[a-z0-9]{1,4}(?=-[a-z0-9]{2}(?:-|$)|$)/u
    .exec(extension)?.[1]
    ?.toUpperCase();
  const regionOverride =
    requestedRegion && territories.has(requestedRegion) ? requestedRegion : undefined;
  const region = regionOverride ?? resolved.region ?? resolved.maximize().region ?? '001';

  const categorySystem =
    options?.category === 'temperature' ? temperatureSystem[region] : undefined;
  return categorySystem ?? measurementSystem[region] ?? measurementSystem['001'];
}
