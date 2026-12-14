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
// @cpt-flow:cpt-frontx-locale-flow-locale-facts-read-fact:p1
// @cpt-algo:cpt-frontx-locale-algo-locale-facts-measurement-system:p2
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-direction-measurement:p1
export function getMeasurementSystem(
  locale: Intl.LocalesArgument,
  options?: MeasurementSystemOptions,
): MeasurementSystem {
  // @cpt-begin:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-measurement
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-measurement-resolve
  const resolved = new Intl.Locale(resolveLocale(canonicalLocales(locale)));
  const keywords = getUnicodeKeywords(resolved);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-measurement-resolve
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-if-ms-override
  const requestedSystem = keywords.get('ms');
  const systemOverride = measurementSystems.find((system) => system === requestedSystem);
  if (systemOverride) {
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-if-ms-override
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-return-ms-override
    return systemOverride;
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-return-ms-override
  }

  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-measurement-region
  const regionCode = keywords.get('rg') ?? '';
  const requestedRegion = regionCode.slice(0, 2).toUpperCase();
  const regionOverride =
    territories.has(requestedRegion) &&
    (/^[a-z]{2}zzzz$/u.test(regionCode) || subdivisions.has(regionCode))
      ? requestedRegion
      : undefined;
  const region = regionOverride ?? resolved.region ?? resolved.maximize().region ?? '001';
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-measurement-region

  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-return-temperature-system
  const categorySystem =
    options?.category === 'temperature' ? temperatureSystem[region] : undefined;
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-return-temperature-system
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-return-measurement-system
  return categorySystem ?? measurementSystem[region] ?? measurementSystem['001'];
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-measurement-system:p2:inst-return-measurement-system
  // @cpt-end:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-measurement
}
