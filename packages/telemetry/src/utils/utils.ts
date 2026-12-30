import type { TelemetryData } from './eventTypes';
import type { TelemetryConfigBase, TelemetryConfigCommon, TelemetryConfigNormalized } from './types';

// @cpt-algo:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-construction:p1
export function normalizeOptions(config: TelemetryConfigBase): TelemetryConfigNormalized {
  // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-resolve-endpoint
  const apiVersion = config.apiVersion ?? 1;
  const configUrl =
    config.url ?? (apiVersion === 1 ? '/api/events' : `/api/telemetry/v${apiVersion}/events`);
  // @cpt-end:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-resolve-endpoint
  // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-return-normalized
  return {
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-default-flags
    enabled: config?.enabled ?? true,
    verbose: config?.verbose ?? false,
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-default-flags
    url: configUrl,
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-carry-required
    storagePrefix: config.storagePrefix,
    appName: config.appName,
    appVersion: config.appVersion,
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-carry-required
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-default-values
    autocapture: config.autocapture ?? true,
    navigationCapture: config.navigationCapture ?? true,
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-keep-page-key
    pageKey: normalizePageKey(config.pageKey),
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-keep-page-key
    sessionDuration: config.sessionDuration ?? 30 * 60 * 1000, // 30 minutes
    apiVersion,
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-default-values
    // Copied, so the list stays as supplied at construction whatever the application does to its array.
    connectors: [...(config.connectors ?? [])],
    collector: config.collector,
  };
  // @cpt-end:cpt-frontx-telemetry-algo-event-collection-normalize-config:p2:inst-return-normalized
}

export function toJSONLikeValues(object: TelemetryData) {
  return Object.keys(object).reduce<Record<string, string>>((acc, key) => {
    return {
      ...acc,
      [key]: JSON.stringify(object[key]),
    };
  }, {});
}

export function getLocalStorageKey(scope: string, storagePrefix?: string) {
  return `telemetry_${storagePrefix ? `${storagePrefix}_` : ''}${scope}`;
}

/** The longest catalog version a record carries. */
export const MAX_CATALOG_VERSION_LENGTH = 32;

/**
 * The client's `catalogVersion` option as the client keeps it, read once when the client is
 * created: `version` is the value records made through the typed record call carry, or undefined;
 * `tooLong` is set for a string over 32 characters, which is left off with a development notice.
 */
// @cpt-algo:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1
export function normalizeCatalogVersion(value: unknown): { version: string | undefined; tooLong: boolean } {
  // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-absent
  if (value === undefined) {
    return { version: undefined, tooLong: false };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-absent
  // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-keep
  if (typeof value === 'string' && value.length <= MAX_CATALOG_VERSION_LENGTH) {
    return { version: value, tooLong: false };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-keep
  // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-too-long
  if (typeof value === 'string') {
    return { version: undefined, tooLong: true };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-too-long
  // A value the configuration type refuses.
  // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-not-string
  return { version: undefined, tooLong: false };
  // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-not-string
}

/** The `onIdentityCleared` option as the client keeps it: the function, or undefined for anything else. */
export function normalizeIdentityCleared(
  value: unknown,
): TelemetryConfigCommon['onIdentityCleared'] {
  return typeof value === 'function' ? (value as TelemetryConfigCommon['onIdentityCleared']) : undefined;
}

/** The `onReportContextChange` option as the client keeps it: the function, or undefined for anything else. */
export function normalizeReportContextChange(
  value: unknown,
): TelemetryConfigCommon['onReportContextChange'] {
  return typeof value === 'function' ? (value as TelemetryConfigCommon['onReportContextChange']) : undefined;
}

/** The `pageKey` option as the client keeps it: the function, or undefined for anything else. */
export function normalizePageKey(value: unknown): TelemetryConfigCommon['pageKey'] {
  return typeof value === 'function' ? (value as TelemetryConfigCommon['pageKey']) : undefined;
}
