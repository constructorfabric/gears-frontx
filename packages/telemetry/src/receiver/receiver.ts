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
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-generation-check:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-generation-walk:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-catalog-version:p1

// The report receipt: checks a payload, records each accepted entry through the events manager as a
// call from a new surface, and asks for another flush and a collector drain on a hidden page.
import type { MfeMark } from '../managers/events';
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
   * The events manager's record path, called with a call from the 'new' surface and the
   * microfrontend mark, which carries the entry's generation and page reference beside the record.
   * Returns whether a record was made and neither the record path nor the consent gate dropped it.
   */
  record: (call: TelemetryEventRecord, mark: MfeMark) => boolean;
  /** The consent gate's current generation, read for each entry. */
  generation: () => number;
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
   * Whether the consent gate would have dropped a record made at the given production time, in a
   * client with application connectors; absent in a collector-only client, where nothing is dropped by it.
   */
  madeWhileDropping?: (time: number) => boolean;
};

type MarkedCall = TelemetryEventRecord & {
  context_mfe_namespace: string;
  context_mfe_produced_time: number;
  context_mfe_attribution: 'declared';
};

// What the receipt keeps from a checked payload for each of its entries: the namespace, and the
// catalog version the payload check kept for its declared entries, if any.
type PayloadContext = { namespace: string; catalogVersion: string | undefined };

// Every accepted entry, declared or package-defined, is attributed as declared: the microfrontend
// stated the namespace and the time, and nothing verified them.
function buildCall(payload: PayloadContext, accepted: AcceptedEntry): MarkedCall {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-build-call
  const call: MarkedCall = {
    name: accepted.name,
    data: accepted.data,
    context_mfe_namespace: payload.namespace,
    context_mfe_produced_time: accepted.time_produced,
    context_mfe_attribution: 'declared',
  };
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-build-call
  // A declared entry carries the catalog version its payload kept; a package-defined entry never does.
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-stamp
  if (accepted.kind === 'declared' && payload.catalogVersion !== undefined) {
    call.context_catalog_version = payload.catalogVersion;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-stamp
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-return
  return call;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-return
}

// The generation and the page reference the entry states travel beside the call, never in it. The
// generation passed is the stamped one, which the receipt found current, not one read again here.
function passMarked(deps: ReceiverDeps, call: MarkedCall, accepted: AcceptedEntry): boolean {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-pass
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-handoff
  const recorded = deps.record(call, {
    generation: accepted.generation as number,
    page: accepted.page,
  });
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-handoff
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-pass
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-return
  return recorded;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-return
}

// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1
function recordAccepted(
  deps: ReceiverDeps,
  payload: PayloadContext,
  accepted: AcceptedEntry,
): boolean {
  return passMarked(deps, buildCall(payload, accepted), accepted);
}

// A dialog, action or error entry: an error entry passes the microfrontend allowance first, which
// leaves the shell allowance untouched, unless the record path will drop it. A drop here prints
// nothing.
// @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1
function recordPackageEntry(
  deps: ReceiverDeps,
  payload: PayloadContext,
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
  const call = buildCall(payload, accepted);
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-build
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-record
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-return
  return passMarked(deps, call, accepted);
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-return
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-record:p1:inst-pr-record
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
      const context: PayloadContext = { namespace: checked.namespace, catalogVersion: checked.catalog_version };
      let recorded = 0;
      let deniedPeriod = 0;
      let otherGeneration = 0;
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
          // An entry made while the shell dropped its own records (before the client's start, while
          // consent was denied or before a denial, while unknown with holding off, during a pause)
          // never reaches a connector. Asked for each entry, so a change made while the payload is
          // handled applies to the entries after it, and before the microfrontend allowance, so a
          // dropped entry uses none.
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-drop-denied-period
          if (accepted !== undefined && deps.madeWhileDropping?.(accepted.time_produced)) {
            deniedPeriod += 1;
            continue;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-drop-denied-period
          // An entry made before a reset or an applied denial is never recorded, so it never reaches
          // a connector with the next user's identity or without one. The generation is read for each
          // entry, and every value but the current one drops the entry, before any allowance.
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-drop-generation
          if (accepted !== undefined && accepted.generation !== deps.generation()) {
            otherGeneration += 1;
            continue;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-drop-generation
          if (accepted !== undefined) {
            // A flow entry takes the plain marked path: it uses no allowance.
            // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-record
            // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-record
            const handedOn =
              accepted.kind === 'package' && INTERACTION_EVENT_NAMES.has(accepted.name)
                ? recordPackageEntry(deps, context, accepted)
                : recordAccepted(deps, context, accepted);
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
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-log-generation
      if (otherGeneration > 0) {
        deps.logger.logError(
          `Telemetry: ${otherGeneration} microfrontend ${otherGeneration === 1 ? 'entry was' : 'entries were'} dropped, not of the current generation.`,
        );
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-log-generation
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-receipt:p1:inst-rc-log-denied-period
      if (deniedPeriod > 0) {
        deps.logger.logError(
          `Telemetry: ${deniedPeriod} microfrontend ${deniedPeriod === 1 ? 'entry was' : 'entries were'} dropped, produced at a time whose records the consent gate drops.`,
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
