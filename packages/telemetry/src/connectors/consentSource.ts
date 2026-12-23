// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-option:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-failing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-reentry:p2
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-helpers:p2
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-missing:p1

// The consent source: the application's synchronous function that returns the consent snapshot it
// stored. This module decides at construction whether a client's gate is locked, and is the only
// place the client calls the source. A read never throws into its caller and logs nothing.
import type {
  TelemetryConsentSnapshot,
  TelemetryConsentSource,
  TelemetryConsentOptions,
  TelemetryConsentWriter,
} from '../utils/types';
import type { TelemetryConnector, TelemetryConsentState } from './types';

/** Why a gate is locked: decided when the client is created, or at the read at start. */
export type ConsentLockCause = 'no-source' | 'no-writer' | 'no-web-locks' | 'incomplete-snapshot';

/** What the client works from for its life: the source and writer to use, or a locked gate. */
export type ConsentSourceUse =
  | { locked: false; source: TelemetryConsentSource | undefined; writer: TelemetryConsentWriter | undefined }
  | { locked: true; cause: ConsentLockCause; source: undefined; writer: undefined };

/** The result of one read: a snapshot, an incomplete snapshot, or a failed read. */
export type ConsentRead =
  | { kind: 'snapshot'; snapshot: TelemetryConsentSnapshot }
  | { kind: 'incomplete'; state: TelemetryConsentState }
  | { kind: 'failed' };

const NOTICE_CAUSE: Record<ConsentLockCause, string> = {
  'no-source': 'without consent.consentSource',
  'no-writer': 'without consent.consentWriter',
  'no-web-locks': 'in a browser without the Web Locks API',
  'incomplete-snapshot': 'but the consent source returned a snapshot without both markers at start',
};

// The lock notice the development build shows once, naming the cause.
export function lockNotice(cause: ConsentLockCause): string {
  return `Application connectors are configured ${NOTICE_CAUSE[cause]}, so the effective consent state is denied: connectors receive the denied state once at start, and after that no record, no identity change and no consent change.`;
}

// The browser's Web Locks API is present when `navigator.locks` is an object with a `request` function.
function hasWebLocks(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const locks: unknown = (navigator as { locks?: unknown }).locks;
  return typeof locks === 'object' && locks !== null && typeof (locks as { request?: unknown }).request === 'function';
}

// Decides when the client is created whether the gate is locked. The first missing of the source,
// the writer and the Web Locks API names the cause. A client without application connectors never
// reads `navigator.locks`.
// @cpt-algo:cpt-frontx-telemetry-algo-consent-source-lock:p1
// @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-create
// @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-create
export function consentSourceUse(
  connectors: readonly TelemetryConnector[],
  consent: TelemetryConsentOptions | undefined,
): ConsentSourceUse {
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-connectors
  if (connectors.length === 0) {
    return { locked: false, source: undefined, writer: undefined };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-connectors
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-has-source
  const source = consent?.consentSource;
  const writer = consent?.consentWriter;
  let cause: ConsentLockCause | undefined;
  if (typeof source !== 'function') {
    cause = 'no-source';
  } else if (typeof writer !== 'function') {
    cause = 'no-writer';
  } else if (!hasWebLocks()) {
    cause = 'no-web-locks';
  }
  if (cause === undefined) {
    return { locked: false, source, writer };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-has-source
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-return
  // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-return
  return { locked: true, cause, source: undefined, writer: undefined };
  // @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-return
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-return
}
// @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-create
// @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-create

export function isConsentState(value: unknown): value is TelemetryConsentState {
  return value === 'unknown' || value === 'granted' || value === 'denied';
}

// A `then` getter that throws counts as a thenable, so a caller takes the value as a failed read or write.
export function isThenable(value: unknown): value is { then: (onFulfilled: undefined, onRejected: () => void) => unknown } {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return false;
  }
  try {
    return typeof (value as { then?: unknown }).then === 'function';
  } catch {
    return true;
  }
}

// One read of the source: a snapshot, an incomplete snapshot, a failed read, or `undefined` when
// the client was destroyed while the source ran. A consent call the source makes while it runs
// has been applied by the time this returns, so the caller applies the result after it.
// @cpt-algo:cpt-frontx-telemetry-algo-consent-source-read:p1
export function readConsentSource(
  source: TelemetryConsentSource,
  deps: { isDestroyed: () => boolean },
): ConsentRead | undefined {
  let value: unknown;
  let threw = false;
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-call
  try {
    value = source();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-call
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-threw
  } catch {
    threw = true;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-threw
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-promise
  const thenable = !threw && isThenable(value);
  if (thenable) {
    try {
      (value as { then: (onFulfilled: undefined, onRejected: () => void) => unknown }).then(undefined, () => undefined);
    } catch {
      // A value whose `then` throws, when read or called, has no rejection to handle; the check
      // below makes a failed read of it.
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
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-invalid
  if (threw || typeof value !== 'object' || value === null || thenable) {
    return { kind: 'failed' };
  }
  // Every property is read once here: a getter that throws makes a failed read, never a throw.
  let state: unknown;
  let revocation: unknown;
  let reset: unknown;
  try {
    ({ state, revocation, reset } = value as { state?: unknown; revocation?: unknown; reset?: unknown });
  } catch {
    return { kind: 'failed' };
  }
  if (!isConsentState(state)) {
    return { kind: 'failed' };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-invalid
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-no-markers
  if (typeof revocation !== 'string' || typeof reset !== 'string') {
    return { kind: 'incomplete', state };
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-no-markers
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-return
  return { kind: 'snapshot', snapshot: { state, revocation, reset } };
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-read:p1:inst-rd-return
}
