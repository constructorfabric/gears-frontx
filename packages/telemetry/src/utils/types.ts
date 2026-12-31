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
   * Send a `page_view` on every path change, and stamp later records with the page they happened on.
   * With it off the navigation plugin is not registered and `window.history` is left unwrapped.
   * @default true
   */
  navigationCapture?: boolean;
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
};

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
   * copy. `generation` is the one the record was made in and `marked` the
   * microfrontend mark; both travel beside the record and are never fields of it. Returns false when
   * the record was dropped.
   */
  gateStage: (record: TelemetryRecord, generation: number, marked?: boolean) => boolean;
  /** The consent gate's current generation, read for each record the events manager builds. */
  generation: () => number;
  /** The dev inspector; a no-op in the production build. */
  inspector: Inspector;
};
