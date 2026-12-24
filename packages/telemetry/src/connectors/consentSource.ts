// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-option:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-failing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-reentry:p2
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-reread:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-helpers:p2

// The consent source: the application's synchronous function that returns the consent answer it
// stored. This module decides at construction whether a client's gate is locked, and is the only
// place the client calls the source. A read never throws into its caller.
import type { TelemetryLoggerService } from '../utils/logger';
import type { TelemetryConsentOptions, TelemetryConsentSource } from '../utils/types';
import type { TelemetryConnector, TelemetryConsentState } from './types';

/** What the client works from for its life: the source to read, or a locked gate. */
export type ConsentSourceUse =
  | { locked: false; source: TelemetryConsentSource | undefined }
  | { locked: true; source: undefined };

/**
 * How long after a consent message the client reads the source again. The message can arrive before
 * the other tab's write is visible here, as with `localStorage` across browser processes.
 */
export const REREAD_DELAYS_MS: readonly number[] = [100, 1000];

// The lock notice the development build shows once at start in a locked client.
export const LOCK_NOTICE =
  'Application connectors are configured without consent.source, so the effective consent state is denied: connectors receive the denied state once at start, and after that no record, no identity change and no consent change. Supply consent.source, a function that returns the stored consent answer.';

// Decides once, at construction, whether the gate is locked. `source` is set only in a client
// with application connectors whose consent options carry a function.
// @cpt-algo:cpt-frontx-telemetry-algo-consent-source-lock:p1
// @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-create
// @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-create
export function consentSourceUse(
  connectors: readonly TelemetryConnector[],
  consent: TelemetryConsentOptions | undefined,
): ConsentSourceUse {
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-connectors
  if (connectors.length === 0) {
    return { locked: false, source: undefined };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-connectors
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-has-source
  const source = consent?.source;
  if (typeof source === 'function') {
    return { locked: false, source };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-has-source
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-return
  // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-return
  return { locked: true, source: undefined };
  // @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-return
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-return
}
// @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-create
// @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-create

export function isConsentState(value: unknown): value is TelemetryConsentState {
  return value === 'unknown' || value === 'granted' || value === 'denied';
}

function isThenable(value: unknown): value is { then: (onFulfilled: undefined, onRejected: () => void) => unknown } {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

// One read of the source: the state it returned, or denied for a failing read, or `undefined`
// when the client was destroyed while the source ran. A consent call the source makes while it
// runs has been applied by the time this returns, so the caller applies the result after it.
// @cpt-algo:cpt-frontx-telemetry-algo-consent-source-read:p1
export function readConsentSource(
  source: TelemetryConsentSource,
  deps: { logger: Pick<TelemetryLoggerService, 'logError'>; isDestroyed: () => boolean },
): TelemetryConsentState | undefined {
  let value: unknown;
  let threw = false;
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-call
  try {
    value = source();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-call
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-threw
  } catch (error) {
    threw = true;
    deps.logger.logError('Telemetry: the consent source threw; consent counts as denied.', error);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-threw
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-promise
  if (!threw) {
    try {
      if (isThenable(value)) {
        value.then(undefined, () => undefined);
      }
    } catch {
      // A value whose `then` throws, when read or called, has no rejection to handle; the check
      // below refuses the value.
    }
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-promise
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-destroyed
  // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-destroyed
  if (deps.isDestroyed()) {
    return undefined;
  }
  // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-destroyed
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-destroyed
  // A throw was logged when it was caught; its result is denied.
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-threw
  if (threw) {
    return 'denied';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-threw
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-invalid
  if (!isConsentState(value)) {
    deps.logger.logError('Telemetry: the consent source returned an invalid value; consent counts as denied.', value);
    return 'denied';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-invalid
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-return
  return value;
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-return
}
