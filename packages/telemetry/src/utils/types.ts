import type { BuildKind } from '../build-kind/kind';
import type {
  CatalogCheck,
  CatalogName,
  CatalogNamespace,
  TelemetryCatalogOk,
  TelemetryNoCatalog,
} from '../catalog/types';
import type { ConnectorDispatch } from '../connectors/dispatch';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import type { Inspector } from '../inspector/inspector';
import type { PageLink } from '../plugins/navigation';
import type { TelemetryReportContext } from '../reporting/payload';
import type { DerivedTelemetryState } from '../services/state';
import type { TelemetryLogEventParams, TelemetryRecord } from './eventTypes';
import type { HooksManager, TelemetryHooksService } from './hooks';
import type { TelemetryLoggerService } from './logger';

export type TelemetryConfigNormalized = {
  appName: string;
  appVersion: string;
  storagePrefix?: string;
  enabled: boolean;
  verbose: boolean;
  url: string;
  autocapture: boolean;
  navigationCapture: boolean;
  pageKey?: TelemetryConfigCommon['pageKey'];
  sessionDuration: number;
  apiVersion: number;
  connectors: readonly TelemetryConnector[];
  collector?: boolean;
};

/**
 * The `namespace` option. Its type comes from the catalog, since TypeScript cannot infer one type
 * argument while another is given explicitly: required and exactly the catalog's shared first
 * segment when a catalog is given, absent otherwise.
 */
// @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-shell-catalog
export type TelemetryNamespaceOption<C extends object> = [CatalogName<C>] extends [never]
  ? { namespace?: never }
  : // @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-shell-catalog-fails
    CatalogCheck<C, CatalogNamespace<C>> extends TelemetryCatalogOk
    ? { namespace: CatalogNamespace<C> }
    : // @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-refuse-shell-catalog
      { namespace: CatalogCheck<C, CatalogNamespace<C>> };
// @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-refuse-shell-catalog
// @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-shell-catalog-fails
// @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-check-shell-catalog

/** The client's options; `C` is the event catalog, given explicitly to `createTelemetry`. */
export type TelemetryConfig<C extends object = TelemetryNoCatalog> = TelemetryConfigBase &
  TelemetryNamespaceOption<C>;

/**
 * One consent answer as the application stored it: the state and the two markers the client
 * compares to learn of a change another tab made. `revocation` changes on every change into
 * denied and `reset` on every identity reset; both are opaque strings, compared for equality only.
 * Before anything is stored, the source returns state `'unknown'` and an empty string for each.
 */
export type TelemetryConsentSnapshot = {
  state: TelemetryConsentState;
  revocation: string;
  reset: string;
};

/**
 * The consent source: a synchronous function that takes no argument and returns the snapshot the
 * application stored where every tab of the application reads it, as it stood at one moment.
 * Anything that is not a snapshot, a promise included, and a throw count as a failed read.
 */
export type TelemetryConsentSource = () => TelemetryConsentSnapshot;

/**
 * The consent writer: a synchronous function that takes one snapshot and stores its three values
 * together, so that the source returns it in every tab from then on. It makes no network call.
 * It must throw when it could not store the snapshot: the client takes a return as stored, so after a
 * denial the next consent check would read the older stored answer and apply it.
 */
export type TelemetryConsentWriter = (snapshot: TelemetryConsentSnapshot) => void;

/** Options for the consent gate. */
export type TelemetryConsentOptions = {
  /**
   * The consent source. Required with application connectors: the client reads it at start and
   * on each consent check. Without it, a client with application connectors has a locked gate:
   * its effective consent state is denied whatever `setConsent` sets. A client without
   * application connectors never reads it.
   */
  consentSource?: TelemetryConsentSource;
  /**
   * The consent writer. Required with application connectors, as the source is: the client
   * stores each consent change made through it with this function. Without it, a client with
   * application connectors has a locked gate. A client without application connectors never
   * calls it.
   */
  consentWriter?: TelemetryConsentWriter;
  /**
   * An unknown state, never set or set to unknown, counts as granted.
   * @default false
   */
  unsetCountsAsGranted?: boolean;
  /**
   * Records made while the effective state is unknown wait in the hold; with `false` they are dropped.
   * @default true
   */
  holdWhileUnknown?: boolean;
};

/**
 * The connectors and the consent options. A configuration that supplies connectors must supply a
 * consent source and a consent writer, unless its connectors are typed as the empty array.
 */
export type TelemetryConnectorsOption =
  | {
      /**
       * Connectors that receive every record. Called in the order given.
       */
      connectors?: readonly [];
      /**
       * Consent gate options. Every option is optional here; see {@link TelemetryConsentOptions}.
       */
      consent?: TelemetryConsentOptions;
    }
  | {
      /**
       * Connectors that receive every record. Called in the order given.
       */
      connectors: readonly TelemetryConnector[];
      /**
       * Consent gate options. With connectors the consent source and the consent writer are required; see
       * {@link TelemetryConsentOptions}.
       */
      consent: TelemetryConsentOptions & {
        consentSource: TelemetryConsentSource;
        consentWriter: TelemetryConsentWriter;
      };
    };

export type TelemetryConfigBase = TelemetryConfigCommon & TelemetryConnectorsOption;

export type TelemetryConfigCommon = {
  /**
   * Key prefix to store data in localStorage
   */
  storagePrefix?: string;
  /**
   * This name will be passed to `context_source_app_name` and used as a default value for `context_app_name` and `context_service_name`
   * Usually this is the name of the frontend application. i.e. "cloud"
   */
  appName: string;
  /**
   * Version of the app
   */
  appVersion: string;
  /**
   * Automatically send click, input, ... events from the page
   * @default true
   */
  autocapture?: boolean;
  /**
   * Send a `page_view` when the page key changes, and stamp later records with the page they
   * happened on. The page key is the path unless `pageKey` is given. With `navigationCapture` off
   * the navigation plugin is not registered and `window.history` is left unwrapped.
   * @default true
   */
  navigationCapture?: boolean;
  /**
   * Says what a page is: returns the page key of a location. The navigation plugin calls it with
   * `window.location` after each `pushState`, `replaceState` and `popstate`, and sends a `page_view`
   * when the key differs from the key of the last check. The `page_view` carries the key as its
   * `url`, cut to 1000 characters like the captured values, so put no personal data in the key. A
   * throw or a value that is not a string is replaced by the path for that check, and a development
   * build says so once. Not called with `navigationCapture` off or after `destroy()`.
   * @default the path, `location.pathname`
   */
  pageKey?: (location: Location) => string;
  /**
   * Switches the collector's POST. When `false`, the collector still enriches records and drains
   * its queue but sends nothing. With application connectors it silences only the collector;
   * connectors are unaffected.
   * @default true
   */
  enabled?: boolean;
  /**
   * Enables or disables logs
   */
  verbose?: boolean; // TODO: make it configurable with Debug modal
  /**
   * Url send events to
   */
  url?: string;
  /**
   * Session duration in milliseconds
   * @default 30mins
   */
  sessionDuration?: number;
  /**
   * API version used when sending events
   */
  apiVersion?: number;
  /**
   * Switches the shipped collector on or off. Off means nothing is queued or drained.
   * @default true without connectors, false with connectors
   */
  collector?: boolean;
  /**
   * The catalog version: one short string, at most 32 characters, for every event the catalog
   * declares in this build. Each record made through `record()` carries it as
   * `context_catalog_version`; no other record does. A longer value is left off, and a development
   * build says so once.
   */
  catalogVersion?: string;
  /**
   * Called after the client has applied a denial or an identity reset that did not come from a
   * call in this tab: another tab's, found by a consent check or a consent write. `reason` is
   * `'consent-revoked'` for a denial, also when a reset came with it, and `'remote-reset'` for a
   * reset alone. It runs once per check or write, after connectors were told and outside the consent
   * gate's operations, so a call it makes into the client is an ordinary call. The client never
   * identifies the earlier user again by itself; whether to call `identify` is the application's
   * decision. Its result is not awaited. A throw, or a rejection of a promise it returns, is caught
   * and shows a development notice. Only a client with connectors whose consent gate is not locked
   * calls it.
   */
  onIdentityCleared?: (event: { reason: TelemetryIdentityClearedReason }) => unknown;
  /**
   * Called with the client's current report context, the value `reportContext()` returns, whenever
   * that value differs in `generation` or `page` from the value of the last call. The first call
   * comes inside `start()`, after the consent start pass, so no separate first read is needed. A
   * change is told outside the consent gate's operations: before the client call that caused it
   * returns, or, for a change the client applies on its own, at the end of the consent check or the
   * consent write that applied it. A call the callback makes on the client runs at once; the change
   * it causes is told after the callback returns. Every client calls it, also one whose
   * `acceptsReports()` is `false`. Nothing is called without a `window` or after `destroy()`. A
   * throw, or a rejection of a promise it returns, is caught and shows a development notice.
   */
  onReportContextChange?: (context: TelemetryReportContext) => void;
};

/** Why the client cleared the identity without a call in this tab: another tab's denial or reset. */
export type TelemetryIdentityClearedReason = 'consent-revoked' | 'remote-reset';

export type TelemetrySession = {
  id: string;
  lastActivity: number;
  startTime: number;
};

/**
 * A plugin's event logger. Returns `undefined` when the production build has no connector and
 * the collector is off: no record is built then.
 */
export type LogEvent = (...args: TelemetryLogEventParams) => TelemetryRecord | undefined;

export type TelemetryPluginOption = TelemetryPlugin | false | null | undefined;

export type TelemetryPlugin = {
  name: string;
  setup: (context: TelemetryPluginContext) => void;
};

export type TelemetryPluginContext = {
  config: TelemetryConfigNormalized;
  addHook: HooksManager['addHook'];
  logEvent: LogEvent;
  getSession: () => TelemetrySession | undefined;
  refreshSession: () => void;
  logger: TelemetryLoggerService;
};

export type TelemetryContext = {
  config: TelemetryConfigNormalized;
  hooks: TelemetryHooksService;
  logger: TelemetryLoggerService;
  /** The build-kind constant the client was created with. */
  buildKind: BuildKind;
  /** Reads the telemetry state and collector switch fixed at construction. */
  getTelemetryState: () => DerivedTelemetryState;
  /** Connector dispatch: state, handler depth and the record/signal entries. */
  dispatch: ConnectorDispatch;
  /**
   * The consent gate's stage: hands a record to the consent rules, which drop, hold or pass a frozen
   * copy. `generation` is the one the record was made in, `marked` the microfrontend mark and
   * `declared` the declared-call mark; they travel beside the record and are never fields of it.
   * Returns false when the record was dropped.
   */
  gateStage: (record: TelemetryRecord, generation: number, marked?: boolean, declared?: boolean) => boolean;
  /** The consent gate's current generation, read for each record the events manager builds. */
  generation: () => number;
  /** The dev inspector; a no-op in the production build. */
  inspector: Inspector;
  /** The internal path between the events manager, the navigation plugin and `reportContext()`. */
  pageLink: PageLink;
};
