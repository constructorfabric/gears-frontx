// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-attribution:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-entry-isolation:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-hidden-page:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-after-destroy:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-runtime-forwarding:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-page-close:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-mfe-records:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-allowance:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-mfe-records:p1

// The report receipt: checks a payload, records each accepted entry through the events manager as a
// call from a new surface, and asks for another flush and a collector drain on a hidden page.
import type { TelemetryEventRecord } from '../utils/eventTypes';
import type { TelemetryLoggerService } from '../utils/logger';
import type { ErrorAllowance } from '../interaction/errorAllowance';
import { ERROR_OCCURRED, INTERACTION_EVENT_NAMES } from '../interaction/names';
import {
  checkEntry,
  checkPayload,
  claimNamespace,
  type AcceptedEntry,
  type ReceiverChecksState,
} from './checks';

export type ReceiverDeps = {
  checks: ReceiverChecksState;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  isDestroyed: () => boolean;
  /**
   * The events manager's record path, called with a call from the 'new' surface. Returns whether a
   * record was made and neither the record path nor the consent gate dropped it.
   */
  record: (call: TelemetryEventRecord, marked: boolean) => boolean;
  requestFlush: () => void;
  drainNow: () => void;
  /** The microfrontend allowance, shared by every microfrontend; never the shell's. */
  mfeAllowance: ErrorAllowance;
  /**
   * True exactly when the record path will drop the record: its teardown has closed it, or the
   * receipt runs inside a connector handler. Such an entry must not use up the allowance.
   */
  recordWillBeDropped: () => boolean;
  /**
   * The consent gate's time at which the effective state last stopped being denied, in a client
   * with application connectors; absent in a collector-only client, where nothing is dropped by it.
   */
  deniedEnd?: () => number | undefined;
};

type MarkedCall = TelemetryEventRecord & {
  context_mfe_namespace: string;
  context_mfe_produced_time: number;
  context_mfe_attribution: 'declared';
};

// Every accepted entry, declared or package-defined, is attributed as declared: the microfrontend
// stated the namespace and the time, and nothing verified them.
function buildCall(namespace: string, accepted: AcceptedEntry): MarkedCall {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-build-call
  return {
    name: accepted.name,
    data: accepted.data,
    context_mfe_namespace: namespace,
    context_mfe_produced_time: accepted.time_produced,
    context_mfe_attribution: 'declared',
  };
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-build-call
}

function passMarked(deps: ReceiverDeps, call: MarkedCall): boolean {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-pass
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-handoff
  const recorded = deps.record(call, true);
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-handoff
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-pass
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-return
  return recorded;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-return
}

// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1
function recordAccepted(
  deps: ReceiverDeps,
  namespace: string,
  accepted: AcceptedEntry,
): boolean {
  return passMarked(deps, buildCall(namespace, accepted));
}

// A dialog, action or error entry: an error entry passes the microfrontend allowance first, which
// leaves the shell allowance untouched, unless the record path will drop it. A drop here prints
// nothing.
// @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1
function recordPackageEntry(
  deps: ReceiverDeps,
  namespace: string,
  accepted: AcceptedEntry,
): boolean {
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-allowance
  if (
    accepted.name === ERROR_OCCURRED &&
    !deps.recordWillBeDropped() &&
    !deps.mfeAllowance.allow(String(accepted.data?.error_kind))
  ) {
    return false;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-allowance
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-build
  const call = buildCall(namespace, accepted);
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-build
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-record
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-return
  return passMarked(deps, call);
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-return
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-record
}

// Whether the entry was produced at or before the time the effective consent state last stopped
// being denied. The time is read for each entry, so a change made while the payload is handled
// applies to the entries after it. With no such time, nothing is dropped here.
function madeBeforeDeniedEnd(deps: ReceiverDeps, accepted: AcceptedEntry): boolean {
  const deniedEnd = deps.deniedEnd?.();
  return deniedEnd !== undefined && accepted.time_produced <= deniedEnd;
}

/** Builds the receipt function; one per client, with the client's own check state. */
// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1
export function createReceiver(deps: ReceiverDeps): (payload: unknown) => void {
  return function receive(payload: unknown): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-destroyed
    if (deps.isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-try
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-payload
      const checked = checkPayload(payload, deps.checks);
      if (checked === undefined) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-payload
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-claim
      if (!claimNamespace(deps.checks, checked.namespace, checked.mfe_entry_id)) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-claim
      let recorded = 0;
      let deniedPeriod = 0;
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-each-entry
      // Read by index inside the try below, so an entry that throws when read loses only itself.
      // The count is the one the payload check read; the length is not read again.
      for (let index = 0; index < checked.count; index += 1) {
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-stop-destroyed
        if (deps.isDestroyed()) {
          break;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-stop-destroyed
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-record-entry
        try {
          const accepted = checkEntry(deps.checks, checked.entries[index], checked.namespace);
          // An entry made while consent was denied, or before a denial, never reaches a connector
          // after a later grant. Checked before the microfrontend allowance, so it uses none.
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-drop-denied-period
          if (accepted !== undefined && madeBeforeDeniedEnd(deps, accepted)) {
            deniedPeriod += 1;
            continue;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-drop-denied-period
          if (accepted !== undefined) {
            // A flow entry takes the plain marked path: it uses no allowance.
            // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-record
            // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-record
            const handedOn =
              accepted.kind === 'package' && INTERACTION_EVENT_NAMES.has(accepted.name)
                ? recordPackageEntry(deps, checked.namespace, accepted)
                : recordAccepted(deps, checked.namespace, accepted);
            // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-record
            // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-record
            if (handedOn) {
              recorded += 1;
            }
          }
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-record-entry
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-catch-entry
        } catch (error) {
          deps.logger.logError('Telemetry: a microfrontend entry failed and was dropped.', error);
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-catch-entry
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-each-entry
      // One log line per payload with the count; no part of an entry is in it.
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-log-denied-period
      if (deniedPeriod > 0) {
        deps.logger.logError(
          `Telemetry: ${deniedPeriod} microfrontend ${deniedPeriod === 1 ? 'entry was' : 'entries were'} dropped, produced at or before the time consent last stopped being denied.`,
        );
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-log-denied-period
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-hidden
      if (recorded > 0 && !deps.isDestroyed() && document.visibilityState === 'hidden') {
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-request-flush
        deps.requestFlush();
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-request-flush
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-request-drain
        deps.drainNow();
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-request-drain
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-check-hidden
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-catch
    } catch (error) {
      deps.logger.logError('Telemetry: receiving a microfrontend report failed.', error);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-catch
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-try
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-return
  };
}
