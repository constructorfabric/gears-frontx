// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-declared-events:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-buffer:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-accepts-reports:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-reporter-scope:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-dispose:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-runtime-forwarding:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-protocol-version:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-reporter-calls:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-runtime:p2
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-reporter-tracker:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-runtime:p2
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-stamp:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-tracker-generation:p1

import type {
  CatalogCheck,
  CatalogData,
  CatalogName,
  CatalogNamespace,
  IsUnion,
  TelemetryCatalogError,
  TelemetryCatalogOk,
  TelemetryNoCatalog,
} from '../catalog/types';
import { createFlowTracker, type TelemetryFlowDeclaration, type TelemetryFlowTracker } from '../flow/tracker';
import type { TelemetryActionKind } from '../interaction/names';
import type {
  TelemetryReportContext,
  TelemetryReportEntry,
  TelemetryReportPayload,
} from '../reporting/payload';
import { pageTime } from '../utils/pageTime';

// The microfrontend reporter. It holds no client, connector or consent: it batches a
// microfrontend's declared events, its dialog, action and error events and its flow events and
// hands them to the shell through `send`. Besides types it imports only the shared flow tracker
// and the page clock, so nothing of the client reaches a microfrontend's bundle. It checks no value: the shell's
// receiver checks every entry and logs what it drops.

const MAX_ENTRIES = 100;
const HAND_OVER_DELAY_MS = 1000;

/**
 * The typed record call of a reporter: only a declared name, only with the data declared for it.
 * Mirrors the shell's typed call so the same catalog rules apply.
 */
// @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-record-call
export type TelemetryReporterRecord<C extends object> = [CatalogName<C>] extends [never]
  ? (name: never, data: never) => undefined
  : <N extends CatalogName<C>>(
      name: N,
      data: IsUnion<N> extends true
        ? TelemetryCatalogError<'record() needs one literal event name'>
        : CatalogData<C, N>,
    ) => undefined;
// @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-record-call

/**
 * The reporter's `namespace` option. With a catalog it is typed as exactly the catalog's shared first
 * segment; without one it is any string, since the shell's receiver takes no payload without a namespace.
 */
// @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-type-error
export type TelemetryReporterNamespaceOption<C extends object> = [CatalogName<C>] extends [never]
  ? { namespace: string }
  : CatalogCheck<C, CatalogNamespace<C>> extends TelemetryCatalogOk
    ? { namespace: CatalogNamespace<C> }
    : { namespace: CatalogCheck<C, CatalogNamespace<C>> };
// @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-type-error

/**
 * The accepts-reports source: takes a listener, returns a function that removes it. It calls the
 * listener with each answer, and at once with the latest answer if it has one.
 */
export type TelemetryReportsSource = (listener: (answer: boolean) => void) => (() => void) | void;

export type TelemetryReporterOptions<C extends object = TelemetryNoCatalog> = {
  /** The microfrontend's identifier as registered with the runtime, without version or instance. */
  entryId: string;
  /** Carries one payload to the shell. May throw or return a promise; both are discarded. */
  send: (payload: TelemetryReportPayload) => unknown;
  acceptsReportsSource: TelemetryReportsSource;
  /**
   * Returns the shell client's report context, its `reportContext()`. Called once for each record
   * the reporter makes, when it makes it, and once more for each call on a flow tracker it created.
   * A record for which it is missing, throws or returns no numeric `generation` is dropped silently.
   */
  reportContext: () => TelemetryReportContext;
  /**
   * The catalog version of the microfrontend's declared events: one short string for every event
   * it declares in one build. Put as given on every payload as `catalog_version`; the shell's
   * receiver stamps a version of at most 32 characters on the declared events of that payload.
   */
  catalogVersion?: string;
} & TelemetryReporterNamespaceOption<C>;

export type TelemetryReporter<C extends object = TelemetryNoCatalog> = {
  record: TelemetryReporterRecord<C>;
  /** Sends `frontx.dialog_opened` with `dialog_id`. Values are sent as given; the shell checks them. */
  recordDialogOpened(dialogId: string): undefined;
  /** Sends `frontx.dialog_closed` with `dialog_id`. */
  recordDialogClosed(dialogId: string): undefined;
  /** Sends `frontx.action_performed` with `action_id` and `action_kind`. */
  recordAction(actionId: string, actionKind: TelemetryActionKind): undefined;
  /** Sends `frontx.error_occurred` with `error_kind` only. */
  reportError(kind: string): undefined;
  /**
   * Creates a tracker for one declared flow, with the client's tracker calls. Identities are sent
   * as given; the shell's receiver checks them. Calls out of order send nothing.
   */
  createFlowTracker(declaration: TelemetryFlowDeclaration): TelemetryFlowTracker;
  /** Hands over what is buffered, synchronously, when the shell accepts reports. */
  flush(): undefined;
  /** Removes listeners, timer and subscription, and drops what is buffered. */
  dispose(): undefined;
};

// The reporter's four states, as numbers so the minified bundle stays small.
const NO_ANSWER = 0;
const SENDING = 1;
const SILENT = 2;
const DISPOSED = 3;
type ReporterState = typeof NO_ANSWER | typeof SENDING | typeof SILENT | typeof DISPOSED;

function discard(_failure: unknown): undefined {
  return undefined;
}

/**
 * Creates a microfrontend reporter. Pass the microfrontend's catalog as the type argument.
 *
 * @example
 * const reporter = createTelemetryReporter<BillingEvents>({
 *   namespace: 'billing', entryId: 'billing-mfe', send, acceptsReportsSource, reportContext,
 * });
 * reporter.record('billing.invoice_opened', { invoiceId: 'a1' });
 */
// @cpt-flow:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1
// @cpt-flow:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1
export function createTelemetryReporter<C extends object = TelemetryNoCatalog>(
  // Without NoInfer a namespace given with no type argument would be read as part of a catalog.
  options: TelemetryReporterOptions<NoInfer<C>>,
): TelemetryReporter<C> {
  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-create
  const { entryId, send, acceptsReportsSource, reportContext, catalogVersion } = options;
  const namespace = options.namespace as string;
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-create

  // @cpt-state:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1
  let state: ReporterState = NO_ANSWER;
  let buffer: TelemetryReportEntry[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let removeSource: (() => void) | undefined;

  function stopTimer(): undefined {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    return undefined;
  }

  // One call of the report-context function. A missing function, a throw, and a result that is no
  // object or whose generation is not a number all give no stamp: reading a field of `undefined` or
  // `null` throws into the catch, and a primitive has no numeric `generation`.
  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1
  function stamp(): TelemetryReportContext | undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-try
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-check-function
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-call
      const context = reportContext();
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-call
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-check-function
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-check-generation
      const generation = context.generation;
      if (typeof generation === 'number') {
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-return
        return { generation, page: context.page };
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-return
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-check-generation
    } catch {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-catch
      // Discarded: no stamp, and nothing is printed.
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-catch
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-stamp:p1:inst-st-try
    return undefined;
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1
  function handOver(isVisibilityTrigger: boolean): undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-check-sending
    if (state !== SENDING) {
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-check-sending
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-check-hidden
    if (isVisibilityTrigger && document.visibilityState !== 'hidden') {
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-check-hidden
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-stop-timer
    stopTimer();
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-stop-timer
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-check-empty
    if (buffer.length === 0) {
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-check-empty
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-build
    // Each entry keeps the stamp it got when it was made: the hand-over reads no report context.
    const payload: TelemetryReportPayload = {
      protocol_version: 2,
      namespace,
      mfe_entry_id: entryId,
      entries: buffer,
    };
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-reporter
    if (catalogVersion !== undefined) {
      payload.catalog_version = catalogVersion;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-reporter
    buffer = [];
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-build
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-send
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-hand-over
      // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-hand-over
      const result = send(payload);
      // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-hand-over
      // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-hand-over
      if ((result !== null && typeof result === 'object') || typeof result === 'function') {
        const then = (result as { then?: unknown }).then;
        if (typeof then === 'function') {
          (result as PromiseLike<unknown>).then(undefined, discard);
        }
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-send
    } catch (failure) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-catch
      discard(failure);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-catch
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-return
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over:p1:inst-ho-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1
  function recordEntry(
    kind: TelemetryReportEntry['kind'],
    name: string,
    data: Record<string, unknown>,
  ): undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-check-disposed
    // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-disposed
    if (state === DISPOSED) {
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-disposed
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-check-disposed
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-try
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-check-silent
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-silent
      if (state === SILENT) {
        return undefined;
      }
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-silent
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-check-silent
      // Read when the record is made, never at hand-over. No stamp: dropped at once, never held.
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-stamp
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-unstamped
      const stamped = stamp();
      if (!stamped) {
        return undefined;
      }
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-unstamped
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-stamp
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-make-entry
      const entry: TelemetryReportEntry = {
        kind,
        name,
        data,
        time_produced: pageTime(),
        ...stamped,
      };
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-make-entry
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-hold
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-evict-oldest
      if (buffer.length >= MAX_ENTRIES) {
        buffer.shift();
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-evict-oldest
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-add
      buffer.push(entry);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-add
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-hold
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-check-sending
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-sending
      if (state === SENDING) {
        if (buffer.length >= MAX_ENTRIES) {
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-full-hand-over
          handOver(false);
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-full-hand-over
        } else if (timer === undefined) {
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-start-timer
          timer = setTimeout(() => {
            timer = undefined;
            handOver(false);
          }, HAND_OVER_DELAY_MS);
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-start-timer
        }
      }
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-sending
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-check-sending
    } catch (failure) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-catch
      discard(failure);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-catch
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-try
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-return
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record:p1:inst-rr-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1
  function answer(value: unknown): undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-check-disposed
    if (state === DISPOSED) {
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-check-disposed
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-check-true
    if (value === true) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-set-sending
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-no-answer-sending
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-silent-sending
      state = SENDING;
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-silent-sending
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-no-answer-sending
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-set-sending
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-release
      handOver(false);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-release
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-check-true
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-check-false
    } else if (value === false) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-drop
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-no-answer-silent
      // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-sending-silent
      state = SILENT;
      buffer = [];
      stopTimer();
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-sending-silent
      // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-no-answer-silent
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-drop
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-check-false
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-ignore
    } else {
      discard(value);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-ignore
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-return
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-answer:p1:inst-ans-return
  }

  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-hand-over
  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-page-close
  const onVisibilityChange = (): undefined => handOver(true);
  const onPageHide = (): undefined => handOver(false);
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-page-close
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-hand-over

  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-init
  try {
    const remove = acceptsReportsSource((value) => {
      answer(value);
    });
    if (typeof remove === 'function') {
      removeSource = remove;
    }
  } catch (failure) {
    discard(failure);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
  }
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-init

  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1
  function dispose(): undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-check-disposed
    if (state === DISPOSED) {
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-check-disposed
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-set-disposed
    // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-dispose
    state = DISPOSED;
    // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-reporter:p1:inst-rs-dispose
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-set-disposed
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-try
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-remove-listeners
      if (typeof window !== 'undefined') {
        window.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pagehide', onPageHide);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-remove-listeners
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-stop
      stopTimer();
      removeSource?.();
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-stop
    } catch (failure) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-catch
      discard(failure);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-catch
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-try
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-drop
    buffer = [];
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-drop
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-return
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-dispose:p1:inst-dsp-return
  }

  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-run-record
  const record = ((name: string, data: Record<string, unknown>): undefined =>
    recordEntry('declared', name, data)) as unknown as TelemetryReporterRecord<C>;
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-run-record

  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-flush
  const flush = (): undefined => handOver(false);
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-flush

  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-dispose
  const disposeCall = (): undefined => dispose();
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-dispose

  // One helper for the package-defined calls and the flow tracker keeps the reporter bundle small.
  // @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1
  const packageEntry = (name: string, data: Record<string, unknown>): undefined =>
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1:inst-rp-record
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1:inst-rp-return
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-buffer
    recordEntry('package', name, data);
  // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-buffer
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1:inst-rp-return
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1:inst-rp-record

  // The generation of the shell's report context, or undefined, a value of its own, when no report
  // context answers. A flow tracker the reporter creates reads it at start and on every later call.
  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1
  const trackerGeneration = (): number | undefined =>
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1:inst-tg-stamp
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1:inst-tg-return-generation
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1:inst-tg-return-none
    stamp()?.generation;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1:inst-tg-return-none
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1:inst-tg-return-generation
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation:p1:inst-tg-stamp

  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-return
  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-return
  // @cpt-flow:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1
  return {
    record,
    flush,
    dispose: disposeCall,
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-call
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-return
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1:inst-rp-build
    recordDialogOpened: (dialog_id) => packageEntry('frontx.dialog_opened', { dialog_id }),
    recordDialogClosed: (dialog_id) => packageEntry('frontx.dialog_closed', { dialog_id }),
    recordAction: (action_id, action_kind) =>
      packageEntry('frontx.action_performed', { action_id, action_kind }),
    reportError: (error_kind) => packageEntry('frontx.error_occurred', { error_kind }),
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-reporter-call:p1:inst-rp-build
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-return
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-call
    // No check part: names pass as given, and a refused call prints nothing.
    // @cpt-algo:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1
    // @cpt-flow:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1
    // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-create
    // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-buffer
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-build
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-no-check
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-return
    // The tracker's read of the generation is its 4th argument; the 3rd, the check part, stays unset.
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-generation
    createFlowTracker: (declaration) =>
      createFlowTracker(packageEntry, declaration, undefined, trackerGeneration),
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-generation
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-return
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-no-check
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-build
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-buffer
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-create
  };
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page:p1:inst-lv-return
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-report-events:p1:inst-rep-return
}
