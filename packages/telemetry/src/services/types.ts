import type {
  CatalogData,
  CatalogName,
  IsUnion,
  TelemetryCatalogError,
  TelemetryNoCatalog,
} from '../catalog/types';
import type { TelemetryLogEventParams, TelemetryRecord, TelemetryUserId } from '../utils/eventTypes';
import type { TelemetryPluginOption } from '../utils/types';
import type { TelemetryConsentState } from '../connectors/types';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryActionKind } from '../interaction/names';
import type { TelemetryFlowDeclaration, TelemetryFlowTracker } from '../flow/tracker';
import type { TelemetryReportContext } from '../reporting/payload';

export type TelemetryService<C extends object = TelemetryNoCatalog> = {
  plugin: (...newPlugins: TelemetryPluginOption[]) => TelemetryService<C>;
  start: () => TelemetryService<C>;
  destroy: () => void;
  logEvent: TelemetryLogEvent;
  /**
   * Records an event the client's catalog declares, with its declared data. Returns nothing and
   * never throws. A client created without a catalog accepts no name here; use `logEvent`.
   */
  record: TelemetryRecordEvent<C>;
  acceptsReports: () => boolean;
  /**
   * Receives a microfrontend report payload and records its accepted entries. Returns nothing and
   * never throws; a payload that fails its checks is dropped and logged.
   */
  receiveReport: (payload: unknown) => void;
  /**
   * The report context a microfrontend's reporter stamps each record with when it makes it: the
   * consent gate's current generation, and the record identifier of the current page view, `null`
   * when navigation capture is off or no page view has been recorded. Read on each call.
   */
  reportContext: () => TelemetryReportContext;
  /**
   * Records `frontx.dialog_opened` under a dialog identity the developer assigns: a lower-case
   * name of 1 to 64 characters (`a-z`, then `a-z`, `0-9`, `_`, `.`, `-`). Returns nothing and
   * never throws; an identity that is not such a name is refused and logged.
   */
  recordDialogOpened: (dialogId: string) => undefined;
  /** Records `frontx.dialog_closed`; the same identity rule as `recordDialogOpened`. */
  recordDialogClosed: (dialogId: string) => undefined;
  /**
   * Records `frontx.action_performed` for a primary or destructive action, under an action
   * identity the developer assigns. There is no label parameter. Returns nothing and never throws.
   */
  recordAction: (actionId: string, actionKind: TelemetryActionKind) => undefined;
  /**
   * Records `frontx.error_occurred` with the kind only, never an error's message or stack. At most
   * 10 error events of one kind and 30 of all kinds in any 60 seconds. Returns nothing and never
   * throws.
   */
  reportError: (kind: string) => undefined;
  /**
   * Creates a tracker for one declared flow, which records the eight `frontx.flow_*` events. Never
   * throws; a declaration that is not valid is logged and gives a tracker that records nothing.
   */
  createFlowTracker: (declaration: TelemetryFlowDeclaration) => TelemetryFlowTracker;
  identify: (id: TelemetryUserId) => TelemetryService<C>;
  /**
   * Sets the application's consent answer. Returns nothing and never throws; a value that is not
   * a consent state is ignored and logged.
   */
  setConsent: (state: TelemetryConsentState) => void;
  /**
   * Clears the identity `identify` set. Returns nothing and never throws. After start
   * connectors get a cleared identity inside the call, whatever the consent state; in a client whose
   * gate is locked they get nothing.
   */
  resetIdentity: () => void;
  /**
   * The records the development build's inspector kept for this client, oldest first (at most
   * 1000). Always `[]` in the production build.
   */
  getRecords: () => TelemetryRecord[];
  /**
   * Which build of the main entry this is: `'development'` (inspector and notices) or
   * `'production'`. Assert it in a test to learn which one your resolver picked.
   */
  readonly buildKind: BuildKind;
};

export type TelemetryLogEvent = (...args: TelemetryLogEventParams) => void;

/** The typed record call: only a declared name, only with the data declared for it. */
// @cpt-algo:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1
// @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-typed-call
// @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-typed-call-fails
// @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-refuse-typed-call
export type TelemetryRecordEvent<C extends object> =
  // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-call-without-catalog
  [CatalogName<C>] extends [never]
    ? // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-without-catalog
      (name: never, data: never) => undefined
    : // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-without-catalog
      // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-call-without-catalog
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-accept-call
      <
        // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-declared-name
        // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-undeclared-name
        N extends CatalogName<C>,
        // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-undeclared-name
        // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-declared-name
      >(
        name: N,
        // A name typed as a choice of names would accept any one of their data shapes.
        // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-single-name
        data: IsUnion<N> extends true
          ? // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-union-name
            TelemetryCatalogError<'record() needs one literal event name'>
          : // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-union-name
            // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-single-name
            // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-data-shape
            // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-wrong-shape
            CatalogData<C, N>,
        // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-refuse-wrong-shape
        // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-check-data-shape
      ) => undefined;
// @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-call-check:p1:inst-accept-call
// @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-refuse-typed-call
// @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-typed-call-fails
// @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-typed-call
