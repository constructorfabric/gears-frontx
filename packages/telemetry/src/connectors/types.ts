// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-typed-consent-change:p1
// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-connector-duties:p1
import type { TelemetryRecord, TelemetryUserId } from '../utils/eventTypes';

/** The consent answer: `unknown` until the application sets it. */
export type TelemetryConsentState = 'unknown' | 'granted' | 'denied';

/**
 * An object the application writes for its own analytics backend. The package only calls its
 * handlers; each handler is optional and a connector with no handler for a signal is skipped for
 * that signal only.
 *
 * Handlers run on the caller's stack and must stay cheap. Do not record from a handler, including
 * after an `await`. Catch your own requests: once the package captures unhandled errors, an
 * unhandled rejection becomes an error event. A record a handler receives is a frozen copy, the
 * same one every connector gets.
 *
 * Connector duties. Beyond returning without waiting for its sending, a connector:
 * - on a change to `'denied'`, and on a cleared identity, which every identity reset passes, stops new
 *   sends, clears what it has not yet sent and removes its backend's association with the user; it
 *   need not cancel a request already in flight;
 * - stays disabled, sending nothing, until it can do that, if it cannot; the other connectors go on;
 * - on a change to `'unknown'`, which a pause also passes, starts no new send and keeps what it holds;
 * - sends over HTTPS only, puts no secret in a URL, and authenticates to its backend as that backend
 *   requires.
 * The package cannot enforce these duties and does not check them.
 */
// @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-write-connectors
export type TelemetryConnector = {
  /** Called with each record that passes the consent gate. */
  onRecord?: (record: Readonly<TelemetryRecord>) => void | Promise<void>;
  /** Reserved: nothing calls it until performance measurement is designed. */
  onMeasurement?: (measurement: unknown) => void | Promise<void>;
  // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-write-handlers
  /**
   * Called with the identity that was set, or `undefined` when it was cleared. On a cleared identity,
   * which every reset passes, stop new sends, clear what is not yet sent and remove the backend's
   * association with the user; a request already in flight need not be cancelled. A connector that
   * cannot do this stays disabled, sending nothing, until it can. The package cannot enforce this.
   */
  onIdentityChange?: (id: TelemetryUserId | undefined) => void | Promise<void>;
  /**
   * Called once at start with the effective consent state, and again on every change of the effective
   * state. On `'denied'`, stop new sends, clear what is not yet sent and remove the backend's
   * association with the user; a request already in flight need not be cancelled, and a connector that
   * cannot do this stays disabled, sending nothing, until it can, while the other connectors go on. On
   * `'unknown'`, which a pause also passes, start no new send and keep what is held. Send over HTTPS
   * only, put no secret in a URL and authenticate to the backend as it requires. The package cannot
   * enforce any of this and does not check it.
   */
  onConsentChange?: (state: TelemetryConsentState) => void | Promise<void>;
  // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-write-handlers
  /**
   * Called when the page becomes hidden, on pagehide, and at destroy, synchronously inside the
   * event's handler. The flush may be the connector's last call: no shutdown follows when the page
   * closes. Requests sent then with `keepalive` or as a beacon share the browser's 64 KiB
   * allowance for such requests in flight with every other one from the page. Handlers run on the
   * caller's stack and must stay cheap; do not record from here, including after an `await`; catch
   * your own requests.
   */
  onFlush?: () => void | Promise<void>;
  /** Called when the client is destroyed. */
  onShutdown?: () => void | Promise<void>;
};
// @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-write-connectors
