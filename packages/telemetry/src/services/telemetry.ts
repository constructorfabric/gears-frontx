// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-collector-unchanged:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-gate-tells-store:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-input-validation:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-only-with-connectors:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-open-before-store:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-received-reset:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-destroy:p1
// @cpt-flow:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1
// @cpt-flow:cpt-frontx-telemetry-flow-tab-sync-reset:p1
// @cpt-flow:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-option:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-start-read:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-missing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-other-tab:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-checks-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-checks-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-ordering:p1
// @cpt-flow:cpt-frontx-telemetry-flow-consent-source-start:p1
// @cpt-flow:cpt-frontx-telemetry-flow-consent-source-other-tab:p1
// @cpt-flow:cpt-frontx-telemetry-flow-consent-source-missing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-listeners:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-allowance:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-client-factory:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-record-path:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-checks-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-declared-events-catalog-version:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-different-user:p1
import { createEventsManager } from '../managers/events';
import { createPluginsManager } from '../managers/plugins';
import { createIdentifierStore } from '../managers/identifierStore';
import { createSessionManager } from '../managers/session';
import { createUserInfoManager } from '../managers/userInfo';
import { telemetryAppInfoPlugin } from '../plugins/appInfo';
import { autocapturePlugin } from '../plugins/autocapture/autocapture';
import { devicePlugin } from '../plugins/device';
import { createPageLink, currentPage, navigationPlugin } from '../plugins/navigation';
import { sessionPlugin } from '../plugins/session';
import type { CatalogName, TelemetryNoCatalog } from '../catalog/types';
import type {
  TelemetryData,
  TelemetryLogEventParams,
  TelemetryUserId,
} from '../utils/eventTypes';
import { createHooks, describeThrown } from '../utils/hooks';
import { createLogger } from '../utils/logger';
import type {
  TelemetryContext,
  TelemetryConfig,
  TelemetryPluginOption,
} from '../utils/types';
import {
  normalizeCatalogVersion,
  normalizeIdentityCleared,
  normalizeOptions,
  normalizeReportContextChange,
} from '../utils/utils';
import { BUILD_KIND, type BuildKind } from '../build-kind/kind';
import {
  createConsentGate,
  createGateStage,
  QUEUE_DRAIN_LIMIT,
  STALE_CHECK_MS,
  type ConsentWriteRequest,
  type IdentityDeps,
} from '../connectors/consentGate';
import type { TelemetryConsentState } from '../connectors/types';
import { newMarker } from '../utils/marker';
import { pageTime } from '../utils/pageTime';
import { createConnectorDispatch } from '../connectors/dispatch';
import { createConsentAnswer, type ConsentAnswer } from '../connectors/consentAnswer';
import { consentSourceUse, isThenable, lockNotice, type ConsentLockCause } from '../connectors/consentSource';
import { createInspector } from '../inspector/inspector';
import { createReceiverChecksState } from '../receiver/checks';
import { createReceiver } from '../receiver/receiver';
import type { TelemetryReportContext } from '../reporting/payload';
import { createErrorAllowance } from '../interaction/errorAllowance';
import { createErrorListeners } from '../interaction/errorListeners';
import { createInteractionRecorders } from '../interaction/recorders';
import { createShellFlowTracker } from '../flow/shell';
import { createTabSync } from '../sync/tabSync';
import { deriveTelemetryState } from './state';
import type { TelemetryService } from './types';

// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-silent-start:p1
// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-page-flush:p1
// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-destroy:p1
// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-shell-to-connector:p1
// @cpt-dod:cpt-frontx-telemetry-dod-declared-events-typed-record:p1

// @cpt-flow:cpt-frontx-telemetry-flow-event-collection-instrument:p1
// @cpt-algo:cpt-frontx-telemetry-algo-event-collection-start:p1
// @cpt-algo:cpt-frontx-telemetry-algo-event-collection-destroy:p1
// @cpt-state:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-single-use:p1
// @cpt-flow:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1
// @cpt-algo:cpt-frontx-telemetry-algo-connector-delivery-start:p1
// @cpt-algo:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1
// @cpt-flow:cpt-frontx-telemetry-flow-declared-events-shell-events:p1
// @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-create-client
// @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-write-shell-catalog
// @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-create-typed-client
export function createTelemetry<C extends object = TelemetryNoCatalog>(
  configRaw: TelemetryConfig<C>,
): TelemetryService<C> {
  // @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-create-typed-client
  // @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-write-shell-catalog
  // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-create-client
  // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-shell-creates-client
  // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-create
  return createTelemetryWithBuildKind(configRaw, BUILD_KIND);
  // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-create
  // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-shell-creates-client
  // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-create-client
}

export function createTelemetryWithBuildKind<C extends object = TelemetryNoCatalog>(
  configRaw: TelemetryConfig<C>,
  buildKind: BuildKind,
): TelemetryService<C> {
  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-normalize-config
  const config = normalizeOptions(configRaw);
  const hooks = createHooks();
  const logger = createLogger(config);
  // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-fix-state
  // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-derive-at-construction
  const telemetryState = deriveTelemetryState({
    connectors: config.connectors,
    collector: config.collector,
    deliveryEnabled: config.enabled,
    buildKind,
  });
  // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-derive-at-construction
  // The record path's pieces are built before the events manager that uses them.
  const dispatch = createConnectorDispatch(config.connectors);
  // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-fix-state
  const inspector = createInspector(buildKind);
  // Read once, when the client is created, and kept for its life: the version records made through
  // the typed record call carry. A string over 32 characters is left off with one notice.
  const catalogVersion = normalizeCatalogVersion(configRaw.catalogVersion);
  // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-too-long
  if (catalogVersion.tooLong && buildKind === 'development') {
    inspector.notice('The catalogVersion option is over its 32-character limit and is left off the records.');
  }
  // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-too-long
  // Decided once: the consent source to read, or a locked gate for a client with application
  // connectors and no source. Tab sync and the gate are built knowing which.
  const sourceUse = consentSourceUse(config.connectors, configRaw.consent);
  // The consent options are read from the supplied config; the gate applies the defaults
  // (`unsetCountsAsGranted` false, `holdWhileUnknown` true).
  // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-create-client
  // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-init-gate
  // Built here and silent until start: it reads and writes nothing in browser storage yet. Only a
  // client with application connectors has its store follow the consent gate.
  // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-create
  const identifierStore = createIdentifierStore({
    config,
    logger,
    followsConsent: config.connectors.length > 0,
  });
  // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-create
  // Tab sync exists only in a client with application connectors. It opens no channel and posts
  // nothing until start; the gate gets its announce at construction.
  // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-create
  const tabSync =
    config.connectors.length > 0
      ? createTabSync({
          storagePrefix: config.storagePrefix,
          logger,
          inspector,
          isDestroyed,
          messageRead: () => consentAnswer?.messageRead(),
          locked: sourceUse.locked,
        })
      : undefined;
  // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-create
  // Dispatch opens before the consent source is read, so what the source does while it runs at
  // start would meet a state its own answer is about to replace, and connectors that have not
  // been told a state yet. Until the consent start pass is reached, a record is kept from
  // connectors, and the gate handles a consent or identity call as one made before start.
  let startPassReached = false;
  const gate = createConsentGate({
    consent: configRaw.consent,
    identifierStore: identifierStore.followsConsent ? identifierStore : undefined,
    requestWrite: requestConsentWrite,
    inspector,
    hasRecordHandler: config.connectors.some((connector) => !!connector.onRecord),
    applicationConnectors: config.connectors.length > 0,
    lockCause: sourceUse.locked ? sourceUse.cause : undefined,
    // The consent check before each release portion and in the page-hide pass. A throw from the
    // gate while it applies what it read is logged here and counts as a failed read: the portion or
    // the pass passes nothing.
    checkConsent: (options) => {
      try {
        return consentAnswer?.check(options) ?? true;
      } catch (error) {
        logger.logError('Telemetry: the consent check failed inside the consent gate.', error);
        return false;
      }
    },
    writeOutstanding: () => consentAnswer?.writeOutstanding() ?? false,
    readerRuns: () => consentAnswer?.readerRuns() ?? false,
    // What a connector handler asked for while a gate operation ran, once that operation has ended.
    runDeferred: (what) => {
      if (what === 'destroy') {
        destroyConnectors();
      } else if (what === 'pass') {
        runPageHidePass(false);
      } else if (what === 'flush') {
        gate.runBusy(dispatch.requestFlush);
      } else {
        consentAnswer?.runDeferredCheck();
      }
    },
  });
  // The consent answer: the applied markers, the baseline, the time of the last check and the read
  // at start. Only a client that is not locked when it is created has one.
  const consentAnswer: ConsentAnswer | undefined =
    sourceUse.source === undefined || sourceUse.writer === undefined
      ? undefined
      : createConsentAnswer({
          source: sourceUse.source,
          writer: sourceUse.writer,
          storagePrefix: config.storagePrefix,
          logger,
          inspector,
          announce: (kind, askedByHandler) => tabSync?.announce(kind, askedByHandler),
          gate,
          gateDeps: () => gateDeps,
          // A reset the check found enters the gate's queue marked as found: not written or announced.
          resetFound: () => gate.resetIdentity(gateDeps, 'found'),
          // The store gets the current markers and the settle of an own change from the consent
          // answer; a reset called before start is an own change not yet on the write line.
          identifierStore: identifierStore.followsConsent ? identifierStore : undefined,
          ownPending: () => resetBeforeStart,
          isDestroyed,
          onIdentityCleared: normalizeIdentityCleared(configRaw.onIdentityCleared),
          // The callback runs outside every gate operation.
          whenIdle: (call) => gate.whenIdle(call),
          tellContextAfter,
        });
  // Set when `resetIdentity()` was called before start: one flag however many calls there were.
  let resetBeforeStart = false;
  // Counts the calls that deny, except the ones the consent source or the writer makes while it runs,
  // so a call whose own stale check led to one knows of it.
  let ownDenials = 0;
  // The application's report-context callback, and the value it was last given: undefined until
  // `start()` has run the consent start pass, and nothing is told before that.
  const onReportContextChange = normalizeReportContextChange(configRaw.onReportContextChange);
  let toldContext: TelemetryReportContext | undefined;
  let tellingContext = false;
  let contextNoticeShown = false;
  // Whether the client was started when it was destroyed; a client that never started reads nothing.
  let destroyedAfterStart = false;
  // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-init-gate
  // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-create-client
  const context: TelemetryContext = {
    config,
    hooks,
    logger,
    buildKind,
    getTelemetryState: () => telemetryState,
    dispatch,
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-deliver-record
    // The gate reads the client's lifecycle, destroyed from the moment `destroy()` begins.
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-record-events
    gateStage: keptUntilStartPass(createGateStage(config.connectors, dispatch.dispatchRecord, logger, gate, isDestroyed, () => consentAnswer)),
    // The gate's generation, which every client keeps, one without application connectors included.
    generation: gate.accessor.generation,
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-record-events
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-deliver-record
    inspector,
    // The navigation plugin's current page view and a microfrontend record's page reference; no
    // public method and no other plugin reaches it.
    // It reads the gate's generation, so a reset or an applied denial clears the page reference.
    pageLink: createPageLink(gate.accessor.generation, contextMayHaveChanged),
  };
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-normalize-config
  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-construct-managers
  const sessionManager = createSessionManager(identifierStore);
  const eventsManager = createEventsManager(context);
  const userInfoManager = createUserInfoManager(context);
  const pluginsManager = createPluginsManager(context, sessionManager, eventsManager);
  // The two error allowances, kept for the client's life: the shell's own error events, and error
  // entries from every microfrontend through the receiver. Neither counts the other's events.
  const shellAllowance = createErrorAllowance();
  const mfeAllowance = createErrorAllowance();
  // Exactly when the events manager's record path drops a record or builds none: without a `window`,
  // after its teardown closed it, or while a connector handler runs. Destroy hooks run before that
  // teardown, so a record they make is still delivered, to every connector, and passes the
  // allowance. An error event or entry dropped here uses none.
  const recordWillBeDropped = () =>
    typeof window === 'undefined' || eventsManager.isClosed() || dispatch.getDepth() > 0;
  // One set of receiver check state per client: the claims and the once-per-key notice lists.
  const receiveReportChecked = createReceiver({
    checks: createReceiverChecksState({
      shellNamespace: typeof configRaw.namespace === 'string' ? configRaw.namespace : undefined,
      inspector,
      logger,
      buildKind,
    }),
    logger,
    isDestroyed,
    record: (call, mark) => {
      const made = eventsManager.record([call], 'new', mark);
      return made !== undefined && !eventsManager.wasDropped(made);
    },
    // Read for each entry: an entry of another generation is dropped.
    generation: gate.accessor.generation,
    requestFlush: () => passThenFlush(),
    drainNow: () => eventsManager.drainNow(),
    mfeAllowance,
    recordWillBeDropped,
    // Only a client with application connectors drops a reported entry made while the gate dropped
    // records. The rule concerns what reaches connectors, so a collector-only client has no such drop.
    madeWhileDropping: config.connectors.length > 0 ? gate.accessor.madeWhileDropping : undefined,
  });
  const recorders = createInteractionRecorders({
    logger,
    allowance: shellAllowance,
    recordWillBeDropped,
    record: (name, data) => {
      eventsManager.record([name, data], 'new');
    },
  });
  const errorListeners = createErrorListeners({
    hasApplicationConnectors: config.connectors.length > 0,
    reportError: recorders.reportError,
    logger,
  });
  const rootApi: TelemetryService<C> = {
    plugin,
    start,
    destroy,
    logEvent,
    record,
    identify,
    setConsent,
    resetIdentity,
    // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-create-client
    acceptsReports,
    // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-report-context
    reportContext,
    // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-report-context
    // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-create-client
    receiveReport,
    recordDialogOpened: recorders.recordDialogOpened,
    recordDialogClosed: recorders.recordDialogClosed,
    recordAction: recorders.recordAction,
    reportError: recorders.reportError,
    createFlowTracker,
    getRecords,
    buildKind,
  };
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-construct-managers
  // Starts CREATED: no listener installed and no plugin set up until `start()` runs.
  let lifecycle: 'created' | 'started' | 'destroyed' = 'created';
  // Application code that `start()` calls may call `destroy()`: the consent source and writer, a
  // connector handler, a plugin's setup or a hook. Read through a function so the check is
  // not narrowed away by the `lifecycle = 'started'` assignment in `start()`.
  const destroyedDuringStart = () => lifecycle === 'destroyed';
  // What the gate's consent and identity operations need from the client. `userInfo` is the
  // shipped user-info manager, whose stamping runs at once and is never queued.
  const gateDeps: IdentityDeps = {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-calls-before-start
    dispatchRecord: fromStartPass(dispatch.dispatchRecord),
    dispatchConsentChange: fromStartPass(dispatch.dispatchConsentChange),
    dispatchIdentityChange: fromStartPass(dispatch.dispatchIdentityChange),
    isDispatchOpen: () => startPassReached && dispatch.getState() === 'OPEN',
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-calls-before-start
    logger,
    isDestroyed,
    userInfo: userInfoManager,
  };

  // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-return-connected
  return rootApi;
  // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-return-connected

  // The gate reads the client's lifecycle, destroyed from the moment `destroy()` begins: the
  // lifecycle is set to DESTROYED right after destroy's shipped guards, before any teardown step.
  // Calls `call` only once start has reached the consent start pass; before that it does nothing,
  // as dispatch does while it waits.
  function fromStartPass<Args extends unknown[]>(call: (...args: Args) => void): (...args: Args) => void {
    return (...args) => {
      if (startPassReached) {
        call(...args);
      }
    };
  }
  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-keep-records
  function keptUntilStartPass(stage: TelemetryContext['gateStage']): TelemetryContext['gateStage'] {
    return (record, generation, marked, declared) => startPassReached && stage(record, generation, marked, declared);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-keep-records

  function isDestroyed() {
    return lifecycle === 'destroyed';
  }

  // Before or after start, as any record call; the record path applies its own rules to each record.
  // @cpt-flow:cpt-frontx-telemetry-flow-flow-events-shell:p1
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-create
  function createFlowTracker(declaration: unknown) {
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-create
    return createShellFlowTracker(declaration, {
      logger,
      // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-build
      // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-deliver
      record: (name, data) => eventsManager.record([name, data as TelemetryData], 'new'),
      // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-deliver
      // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-build
      // The gate's generation: a reset or a denial the client applies ends an attempt opened before it.
      // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-inject
      generation: gate.accessor.generation,
      // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-inject
    });
  }

  // The development inspector's record list for this client; `[]` in the production build.
  function getRecords() {
    return inspector.getRecords();
  }

  // The shell's report handler calls this; the receipt never throws and returns nothing.
  // @cpt-flow:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1
  // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-call
  function receiveReport(payload: unknown): void {
    // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-no-window
    if (typeof window === 'undefined') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-no-window
    receiveReportChecked(payload);
    // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-return
  }
  // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-call

  // Both values as they stand, read on each call: no rule for the lifecycle, a locked or
  // paused gate or a missing `window`.
  // @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-report-context:p1
  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1
  function reportContext(): TelemetryReportContext {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-generation
    const generation = gate.accessor.generation();
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-generation
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-page
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-no-navigation
    const page = config.navigationCapture ? currentPage(context.pageLink) : null;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-no-navigation
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-page
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-return
    return { generation, page };
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-return
  }

  function contextCallbackFailed(error: unknown): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-notice
    logger.logError('Telemetry: the onReportContextChange callback failed.', error);
    inspector.notice(`The onReportContextChange callback threw: ${describeThrown(error)}`);
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-notice
  }

  // Gives the application the current report context when it differs from the one last given. A
  // change the callback itself causes finds `tellingContext` set and is told by the loop once the
  // callback has returned; a callback that causes one every time is stopped at the queue's limit.
  // @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-context-change:p1
  // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1
  function tellReportContext(first = false): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-check-told
    if (onReportContextChange === undefined || tellingContext || (toldContext === undefined && !first)) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-check-told
    tellingContext = true;
    try {
      for (let calls = 0; ; calls += 1) {
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-check-client
        if (typeof window === 'undefined' || isDestroyed()) {
          return;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-check-client
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-compare
        const current = reportContext();
        if (current.generation === toldContext?.generation && current.page === toldContext.page) {
          return;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-compare
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-limit
        if (calls >= QUEUE_DRAIN_LIMIT) {
          if (!contextNoticeShown) {
            contextNoticeShown = true;
            inspector.notice(
              'the onReportContextChange callback keeps changing the report context; the last value waits for the next change',
            );
          }
          return;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-limit
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-call
        // Kept apart from the object the callback gets, which it may change.
        toldContext = { ...current };
        try {
          // Not awaited; a rejection of a promise it returns is caught as a throw is.
          const result: unknown = onReportContextChange(current);
          if (isThenable(result)) {
            (result as PromiseLike<unknown>).then(undefined, contextCallbackFailed);
          }
        } catch (error) {
          contextCallbackFailed(error);
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-call
      }
    } finally {
      tellingContext = false;
    }
  }

  // After an own call and after a page view: at once outside every gate operation. A call a
  // connector handler makes waits in the gate's queue, so its change is told once the gate is idle. A
  // consent check and the steps of a consent write are one operation each, so a reset and a denial one
  // of them applies are told once, after both.
  function contextMayHaveChanged(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-wait-gate
    if (gate.accessor.busy()) {
      gate.whenIdle(() => tellReportContext());
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-wait-gate
    tellReportContext();
  }

  // It runs also when a step threw, since the change was applied by then.
  function tellContextAfter<T>(steps: () => T): T {
    try {
      return steps();
    } finally {
      contextMayHaveChanged();
    }
  }

  // @cpt-flow:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1
  // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-read-accepts-reports
  function acceptsReports() {
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-return-fixed-value
    return telemetryState.acceptsReports;
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-return-fixed-value
  }
  // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-accepts-reports:p1:inst-read-accepts-reports

  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-log-event
  function logEvent(...args: TelemetryLogEventParams) {
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-record-event
    // @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-untyped-still-works
    eventsManager.logEvent(...args);
    // @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-untyped-still-works
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-record-event
  }
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-log-event

  // The typed record call. Its types are checked by `TelemetryRecordEvent`; at runtime it is a
  // new-surface hand-off that never reaches the caller with a value, a promise or an error.
  // @cpt-algo:cpt-frontx-telemetry-algo-declared-events-typed-record:p1
  // @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-record-declared-event
  function record(name: CatalogName<C>, data: unknown): undefined {
    // Only a cast gets here: an object would be taken for a whole record, mark fields included.
    // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-refuse-name-type
    if (typeof name !== 'string') {
      logger.logError('Telemetry: record() refused, the event name is not a string.');
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-refuse-name-type
    // @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-run-typed-record
    // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-try-typed-record
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-pass-to-events-manager
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-run-record-handoff
      // The record path applies the identifier and the trigger time after the catalog version.
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-stamp
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-return
      eventsManager.record(
        catalogVersion.version === undefined
          ? [name, data as TelemetryData]
          : [{ name, data: data as TelemetryData, context_catalog_version: catalogVersion.version }],
        'new',
      );
      // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-return
      // @cpt-end:cpt-frontx-telemetry-algo-declared-events-catalog-version:p1:inst-cv-stamp
      // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-run-record-handoff
      // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-pass-to-events-manager
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-catch-typed-record
    } catch (error) {
      // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-report-internal-failure
      logger.logError('Telemetry: recording a declared event failed inside the package.', error);
      // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-report-internal-failure
    }
    // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-catch-typed-record
    // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-try-typed-record
    // @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-run-typed-record
    // @cpt-begin:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-return-to-caller
    // @cpt-begin:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-return-nothing
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-declared-events-typed-record:p1:inst-return-nothing
    // @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-return-to-caller
  }
  // @cpt-end:cpt-frontx-telemetry-flow-declared-events-shell-events:p1:inst-record-declared-event

  // The stale check before a call that can pass something to connectors inside it: an `identify`,
  // which passes the identity at once under a grant, and a `setConsent` that is not a denial, which
  // passes its state and a held identity. When the last consent check is more than one second old,
  // the check runs first, so a denial or a reset another tab stored is applied before anything
  // further reaches a connector. It runs under the conditions of the stale check before a record:
  // after start, outside every gate operation, so a call a connector handler makes waits for it no
  // more than a queued call, in a gate that is not closed or paused, and while no consent write of
  // this tab is outstanding, since the check waits for that write. A throw from the gate is logged
  // and the call goes on.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1
  function checkIfStale(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1:inst-scc-conditions
    if (
      consentAnswer === undefined ||
      !gateDeps.isDispatchOpen() ||
      gate.accessor.busy() ||
      gate.accessor.closed() ||
      gate.isPaused() ||
      consentAnswer.writeOutstanding() ||
      pageTime() - (consentAnswer.lastCheckTime() ?? Number.NEGATIVE_INFINITY) <= STALE_CHECK_MS
    ) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1:inst-scc-conditions
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1:inst-scc-check
    try {
      consentAnswer.check();
    } catch (error) {
      logger.logError('Telemetry: the consent check before a call failed inside the consent gate.', error);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1:inst-scc-check
  }

  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-identify-user
  // @cpt-flow:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1
  function identify(newUserId: TelemetryUserId) {
    // A client shared by server requests would carry one request's user into the next.
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-no-window
    if (typeof window === 'undefined') {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-no-window

    // The gate stamps the identifier through the user-info manager at once, as shipped, then
    // runs its identity rule through the queue; an identifier other than the known user's is first
    // an own reset, stored and announced as `resetIdentity()` is unless a connector handler made the
    // call. A gate failure is logged, never thrown.
    try {
      checkIfStale();
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-identify-stamp
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-identify-gate
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-write
      gate.identify(newUserId, gateDeps, dispatch.getDepth() > 0, consentAnswer?.readerRuns());
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-write
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-identify-gate
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-identify-stamp
    } catch (error) {
      logger.logError('Telemetry: identify failed inside the consent gate.', error);
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-own-call
    contextMayHaveChanged();
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-own-call
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-return
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-return
    return rootApi;
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-return
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-return
  }
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-identify-user

  // Clears the identity: the stamp at once, the gate's reset rule through the queue. Returns
  // nothing and never throws.
  function resetIdentity(): void {
    // Before the gate: a reset called before start is kept, and a later start would store it.
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-no-window
    if (typeof window === 'undefined') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-no-window

    try {
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-reset
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-call
      gate.resetIdentity(gateDeps, 'own', dispatch.getDepth() > 0, consentAnswer?.readerRuns());
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-call
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-reset
    } catch (error) {
      logger.logError('Telemetry: resetIdentity failed inside the consent gate.', error);
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-own-call
    contextMayHaveChanged();
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-own-call
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-return
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-return
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-return
  }

  // The client's entry for the consent write. A reset called before start has no marker yet: it
  // only sets the one flag, and `postPending` stores it after the start pass.
  function requestConsentWrite(request: ConsentWriteRequest): void {
    if (consentAnswer === undefined) {
      return;
    }
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-before-start
    if (request.kind === 'reset' && request.marker === undefined) {
      resetBeforeStart = true;
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-before-start
    consentAnswer.requestWrite(request);
  }

  // The step after the start pass: makes the one reset marker of the resets called before start and
  // stores the reset through the consent write, at once and then under the lock, which then
  // announces it. When the start pass threw nothing called before start is written.
  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1
  function postPending(startPassThrew: boolean): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-closed
    if (isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-take
    const resetCalled = resetBeforeStart;
    resetBeforeStart = false;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-take
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-threw
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-drop-pending
    if (startPassThrew) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-drop-pending
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-threw
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-each
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-post-pending
    if (resetCalled) {
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-post
      // The one reset marker is made here, so the write stores the reset at once, before it asks for
      // its lock, as a reset called after start is; a marker that cannot be made here is made by the
      // write under the lock.
      let marker: string | undefined;
      try {
        marker = newMarker();
      } catch {
        marker = undefined;
      }
      consentAnswer?.requestWrite({ kind: 'reset', marker, askedByHandler: false });
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-post
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-post-pending
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-each
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-return
  }

  // The lock notice, development build only, once per client: at start for a gate locked when the
  // client was created, and at the read at start for an incomplete snapshot.
  function showLockNotice(cause: ConsentLockCause): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-notice
    if (buildKind === 'development') {
      inspector.notice(lockNotice(cause));
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-notice
  }

  // Sets the application's consent answer. Returns nothing and never throws; a value that is not
  // a consent state is logged and ignored by the gate.
  // @cpt-flow:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1
  function setConsent(state: TelemetryConsentState): void {
    // A client shared by server requests would carry one request's answer into the next.
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-no-window
    if (typeof window === 'undefined') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-no-window

    try {
      // A grant the source or the writer asks for while it helps to store a denial or a reset answers the
      // state from before that change, and so does an unknown for a denial.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-store-at-call:p1:inst-ac-answer
      if (consentAnswer?.answersStoreAtCall(state)) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-store-at-call:p1:inst-ac-answer
      // A grant or unknown counts as called before a denial its own stale check learned of: the call
      // is discarded, as any such change is, and the tab takes the state the check read. Nothing is
      // stored for the discarded call. The user makes a new call for a later grant to stand. A denial a
      // connector handler or the callback asks for on hearing what that check found is a later call, so
      // it discards the grant or unknown too.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1:inst-scc-discard
      if (state !== 'denied') {
        const learned = consentAnswer?.learnedCount();
        const denials = ownDenials;
        checkIfStale();
        if ((consentAnswer !== undefined && consentAnswer.learnedCount() !== learned) || ownDenials !== denials) {
          return;
        }
      } else if (!consentAnswer?.readerRuns()) {
        ownDenials += 1;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-stale-call-check:p1:inst-scc-discard
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-ask-user
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-call-set-consent
      // A grant set here before `start()` is replaced by the consent source's answer at start.
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-set-before-start
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-call
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-before-start
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-store-then-call
      gate.setConsent(state, gateDeps, 'own', dispatch.getDepth() > 0, consentAnswer?.readerRuns());
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-store-then-call
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-before-start
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-call
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-set-before-start
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-call-set-consent
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-ask-user
    } catch (error) {
      logger.logError('Telemetry: setConsent failed inside the consent gate.', error);
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-own-call
    contextMayHaveChanged();
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-own-call
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-return
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-return
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-return
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-return
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-return
  }

  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-start-client
  function start() {
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-start-client
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-shipped-start-guards
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-guard-window
    // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-check-window
    if (typeof window === 'undefined') {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-unstarted
      // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-no-window-noop
      return rootApi;
      // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-no-window-noop
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-unstarted
    }
    // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-check-window
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-guard-window

    // A client is single-use by design. `destroy()` leaves the registered hooks in place, so a
    // `start()` after `start()` or after `destroy()` would set every plugin up again, duplicating
    // its `event` hook and its listeners. Build a new client instead of restarting this one.
    // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-check-started
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-guard-restart
    // @cpt-begin:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-started-to-started
    if (lifecycle === 'started') {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-log-restart-refused
      // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-refuse-restart
      logger.logError('Telemetry is already started; build a new client instead of restarting.');
      // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-refuse-restart
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-log-restart-refused
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-already-started
      return rootApi;
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-already-started
    }
    // @cpt-end:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-started-to-started
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-guard-restart
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-guard-destroyed
    // @cpt-begin:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-destroyed-terminal
    if (lifecycle === 'destroyed') {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-log-destroyed-refused
      // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-refuse-restart
      logger.logError('Telemetry has been destroyed; build a new client instead of restarting.');
      // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-refuse-restart
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-log-destroyed-refused
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-destroyed-unchanged
      return rootApi;
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-destroyed-unchanged
    }
    // @cpt-end:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-destroyed-terminal
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-guard-destroyed
    // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-check-started

    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-set-started
    // @cpt-begin:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-created-to-started
    lifecycle = 'started';
    // @cpt-end:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-created-to-started
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-set-started
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-shipped-start-guards

    // A production build with nothing to deliver to captures nothing: no dispatch, plugin,
    // listener, session refresh, storage write or start hook. DELIVERY_SUPPRESSED is not silent.
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-check-silent-start
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-prod-no-connector
    if (buildKind === 'production' && telemetryState.state === 'WITHOUT_CONNECTOR') {
      // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-return-silent-start
      // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-capture-nothing
      // Its `reportContext()` answers as any client's does, so the application is told the value.
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-first
      tellReportContext(true);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-first
      return rootApi;
      // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-capture-nothing
      // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-return-silent-start
    }
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-prod-no-connector
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-check-silent-start

    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-check-dev-notices
    if (buildKind === 'development') {
      // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-show-state-notice
      // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-check-no-connector-setup
      // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-check-dev-no-connector
      if (telemetryState.state === 'WITHOUT_CONNECTOR') {
        // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-show-records-and-notice
        inspector.notice(
          'No connector is configured and the collector is off: records are shown here and nothing is sent.',
        );
        // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-show-records-and-notice
        // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-check-dev-no-connector
        // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-check-no-connector-setup
        // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-connector-setup
        // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-check-collector-beside
      } else if (telemetryState.collectorSwitchIgnored) {
        // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-collector-beside-connectors
        inspector.notice(
          'The collector switch is ignored: a client with application connectors does not use the collector.',
        );
        // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-collector-beside-connectors
      }
      // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-check-collector-beside
      // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-connector-setup
      // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-show-state-notice
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-check-dev-notices

    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-open-dispatch
    dispatch.open();
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-open-dispatch

    // The channel is open before the source is read and before the start pass, in which the
    // identifier store first reads browser storage: a change another tab makes from here on
    // arrives as a message. A locked client opens no channel and shows the lock notice instead.
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-open
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-skip-channel
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start
    if (sourceUse.locked) {
      showLockNotice(sourceUse.cause);
    } else {
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-open
      tabSync?.open();
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-open
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-skip-channel
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-open
    // The read at start, then the consent start pass: every connector learns the effective state
    // once, then any identity kept before start is handled by it. The source or a connector may
    // destroy the client meanwhile; the start pass then returns at once.
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-start-pass
    try {
      // A returning user's stored grant is read here, so the identifier store starts in browser
      // storage and keeps the stored identifiers; it replaces any state set before start.
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-read
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-set-before-start
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-read
      if (consentAnswer?.readAtStart() === 'locked') {
        // The read at start locked the gate: tab sync closes the channel it opened, the lock notice
        // names the cause, and start goes on to the start pass of a locked gate.
        // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start-markers
        // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-lock-at-start
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-close-channel
        // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-locked-at-start
        tabSync?.close();
        // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-locked-at-start
        // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-close-channel
        // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-lock-at-start
        showLockNotice('incomplete-snapshot');
        // @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start-markers
      }
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-read
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-set-before-start
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-read
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-start-client
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-start-pass
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-run-start-pass
      startPassReached = true;
      gate.startPass(gateDeps);
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-run-start-pass
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-start-pass
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-start-client
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-start-pass
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-start-pass-threw
    } catch (error) {
      // What was asked for before the pass ended is dropped, and the same error reaches the caller.
      if (gate.accessor.lockCause() === undefined) {
        postPending(true);
      }
      // Once the start pass was reached, dispatch is open and the gate passes records by its state,
      // so the client still delivers: it gets its backup check and its page-lifecycle listeners, as
      // after a start hook that throws. A throw before that point, in the read at start, leaves a
      // client whose records never reach the gate, so it gets neither.
      if (startPassReached && !destroyedDuringStart()) {
        consentAnswer?.startBackup();
        installPageListeners();
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-first
        tellReportContext(true);
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-first
      }
      throw error;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-start-pass-threw
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-destroyed-after-state
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-destroyed-in-pass
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-destroyed-in-pass
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-destroyed-after-state
    // The backup check starts once the start pass has run, so a start hook that throws later still
    // leaves a client that checks. A locked gate starts nothing.
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-backup
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-backup
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-backup
    consentAnswer?.startBackup();
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-backup
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-backup
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-backup
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-post-pending
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-go-on
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-skip-channel
    if (gate.accessor.lockCause() === undefined) {
      postPending(false);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-skip-channel
    // Storing a reset called before start runs the consent source and the writer, and either may
    // destroy the client: the listeners below would then outlive the teardown.
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-go-on
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-post-pending
    // The first call, once the shipped start steps have run: a microfrontend that records and flushes
    // inside the callback then has its record enriched as every other record is, after the session
    // start event. Also when a plugin's set-up or a start hook throws, before the error reaches the
    // caller, and never once a step has destroyed the client.
    try {
      return runStartSteps();
    } finally {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-first
      tellReportContext(true);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-first
    }
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-start-client
  }

  // The shipped start steps of a client that delivers, after the consent start pass: the listeners,
  // the plugins, the session and the start hooks. Each step stops once the client is destroyed.
  function runStartSteps(): typeof rootApi {
    // Installed before the shipped start steps, so a start hook that throws still leaves them.
    installPageListeners();
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-install
    errorListeners.install();
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-install

    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-shipped-start-steps
    // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-start-collection
    // The built-ins are registered after anything the caller registered, so a caller plugin using
    // a built-in name is the one that gets replaced. This is why those names are reserved — for a
    // built-in that registers: one switched off here occupies no name, so a caller plugin under it
    // survives and is set up.
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-register-builtins
    plugin(
      sessionPlugin(),
      devicePlugin(identifierStore),
      config.navigationCapture && navigationPlugin(context.pageLink, eventsManager.wasDropped, inspector.notice),
      telemetryAppInfoPlugin(),
      autocapturePlugin(),
    );
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-register-builtins
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-start-session
    sessionManager.start();
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-start-session
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-start-events
    eventsManager.start();
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-start-events
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-setup-plugins
    pluginsManager.setup(destroyedDuringStart);
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-setup-plugins
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-refresh-session
    sessionManager.refreshSession();
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-refresh-session
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    if (destroyedDuringStart()) {
      return rootApi;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-call-start-hooks
    // Every start hook runs and the first error is rethrown after the loop, as `callHooksSync`
    // does, except that a client destroyed by a connector handler calls no further start hook.
    let startHookError: unknown = undefined;
    for (const startHook of hooks.getHooks('start')) {
      // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
      if (destroyedDuringStart()) {
        break;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-stop-if-destroyed
      try {
        startHook();
      } catch (e: unknown) {
        startHookError ??= e;
      }
    }
    if (startHookError) {
      throw startHookError instanceof Error ? startHookError : new Error(String(startHookError));
    }
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-call-start-hooks
    // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-start-collection
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-shipped-start-steps
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-return-started-client
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-started
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-return
    return rootApi;
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-start:p1:inst-st-return
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-start:p1:inst-return-started
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-return-started-client
  }

  // The page-lifecycle listeners of the flush; added once per started client and removed by destroy.
  function installPageListeners(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-install-page-listeners
    document.addEventListener('visibilitychange', handlePageVisibility);
    window.addEventListener('pagehide', handlePageHide);
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-start:p1:inst-install-page-listeners
  }

  // The gate's page-hide pass, which never throws: a failure is logged and the flush still follows.
  function runPageHidePass(closing: boolean, readOk?: boolean): void {
    try {
      gate.pageHidePass(gateDeps, { closing, readOk });
    } catch (error) {
      logger.logError('Telemetry: the page-hide pass failed inside the consent gate.', error);
    }
  }

  // The page-hide pass, then dispatch's flush request, in the same task.
  function runPassThenFlush(): void {
    runPageHidePass(false);
    gate.runBusy(dispatch.requestFlush);
  }

  // Asked for by a connector handler, or by the consent source while a check reads it, both wait for the
  // running gate operation, a flush included, and for the calls that wait, so connectors hear of those
  // before the flush. While the source or the writer runs inside a write's lock no gate operation runs
  // and no call waits: the pass has no read to go by, and only the flush runs, at once. A client that is
  // being destroyed makes its last pass and flush by itself.
  function passThenFlush(): void {
    if (isDestroyed()) {
      return;
    }
    // An error of a consent or identity call that waited behind the flush ends here: the caller is the
    // page's listener.
    try {
      if (gate.defer('pass')) {
        return;
      }
      if (consentAnswer?.readerRuns()) {
        gate.runBusy(dispatch.requestFlush);
      } else {
        runPassThenFlush();
      }
    } catch (error) {
      logger.logError('Telemetry: a call that waited for the flush failed inside the consent gate.', error);
    }
  }

  // Page-lifecycle flush: synchronous inside the event's handler, never followed by a shutdown.
  // The shipped forced collector drain on the page becoming hidden is a separate listener.
  function handlePageVisibility() {
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-flush-on-page-hide
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-check-visibility-trigger
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-check-page-hidden
    if (document.visibilityState !== 'hidden') {
      // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-return-page-visible
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-return-page-visible
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-check-page-hidden
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-flush-on-hidden
    passThenFlush();
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-flush-on-hidden
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-check-visibility-trigger
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-flush-on-page-hide
  }

  function handlePageHide() {
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-check-pagehide-trigger
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-flush-on-pagehide
    passThenFlush();
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-flush-on-pagehide
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-check-pagehide-trigger
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-return-page-flush
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-page-flush:p1:inst-return-page-flush
  }
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-start-client

  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-register-plugins
  function plugin(...newPlugins: TelemetryPluginOption[]) {
    if (typeof window === 'undefined') {
      return rootApi;
    }

    pluginsManager.plugin(...newPlugins);
    return rootApi;
  }
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-register-plugins

  // Runs the calls that wait in the gate while the client closes. A failure is logged, never thrown.
  function runWaitingCalls(): void {
    try {
      gate.drainQueued();
    } catch (error) {
      logger.logError('Telemetry: a waiting consent or identity call failed inside destroy.', error);
    }
  }

  // The connector steps of destroy, from its consent check to its last teardown step.
  function destroyConnectors(): void {
    dispatch.goOn();
    gate.whileClosing(() => {
      let destroyRead = true;
      if (destroyedAfterStart && consentAnswer !== undefined) {
        try {
          destroyRead = consentAnswer.check({ waitForWrite: false, duringDestroy: true });
        } catch (error) {
          logger.logError('Telemetry: the consent check failed inside destroy.', error);
          destroyRead = false;
        }
      }
      // Destroy called from a connector handler: the calls that waited in the gate before it run now,
      // before the pass and before the queue is dropped, and a denial or a reset a handler asked for
      // during the pass runs right after it. Otherwise the check and the pass have run such calls.
      runWaitingCalls();
      runPageHidePass(true, destroyRead);
      runWaitingCalls();
    });
    // A client that never started has dispatch WAITING, so these signals reach no connector. Each is a
    // gate operation, so what a handler asks for waits until every connector has been called.
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-destroy-flush
    gate.runBusy(dispatch.dispatchFlush);
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-destroy-flush
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-destroy-shutdown
    gate.runBusy(dispatch.dispatchShutdown);
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-destroy-shutdown
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-close-dispatch
    dispatch.close();
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-close-dispatch
    // The consent destroy drop: nothing held, kept or queued survives, and the gate closes.
    gate.destroyDrop();
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-remove-page-listeners
    document.removeEventListener('visibilitychange', handlePageVisibility);
    window.removeEventListener('pagehide', handlePageHide);
    // The last teardown step; it runs also when a destroy hook or the final send threw.
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-remove
    errorListeners.remove();
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-remove
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-remove-page-listeners
  }

  // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-destroy-client
  // @cpt-begin:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-started-to-destroyed
  // @cpt-begin:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-created-to-destroyed
  function destroy() {
    // @cpt-begin:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-destroy-client
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-guard-window-destroy
    if (typeof window === 'undefined') {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-return-no-teardown
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-return-no-teardown
    }
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-guard-window-destroy

    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-guard-repeat-destroy
    // @cpt-begin:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-destroyed-repeat-destroy
    if (lifecycle === 'destroyed') {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-return-already-destroyed
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-return-already-destroyed
    }
    // @cpt-end:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-destroyed-repeat-destroy
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-guard-repeat-destroy

    // Set before teardown runs, so a `start()` or `destroy()` called from a teardown hook is
    // refused rather than run partway through. Records still reach the queue until the events
    // manager's own teardown has delivered it.
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-set-destroyed
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-destroyed
    const wasStarted = lifecycle === 'started';
    lifecycle = 'destroyed';
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-destroyed
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-set-destroyed

    // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-teardown-order
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-detach-session
    sessionManager.destroy();
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-detach-session
    // The events manager goes last because its destroy flushes: a plugin's `destroy` hook may log
    // a parting event, and it has to reach the queue before the final send. It runs even when a
    // hook throws, because the client is already DESTROYED: no later `destroy()` would reach the
    // events manager, and its listener and pending send would outlive the teardown. The hook's
    // error is rethrown afterwards, so it still reaches the caller.
    let hookFailure: { error: unknown } | undefined;
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-call-destroy-hooks
      hooks.callHooksSync('destroy');
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-call-destroy-hooks
    } catch (error) {
      hookFailure = { error };
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-teardown-events-last
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-return-destroyed
    // @cpt-begin:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-teardown-complete
    // A failed final send is held, like a hook's error, so the connector steps below still run.
    let sendFailure: { error: unknown } | undefined;
    try {
      eventsManager.destroy();
    } catch (drainError) {
      // While a hook's error is on its way to the caller, a failed final send is only logged, so
      // it cannot replace the hook's error.
      if (hookFailure) {
        logger.logError('Telemetry: the final send failed after a teardown hook threw.', drainError);
      } else {
        sendFailure = { error: drainError };
      }
    }

    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-attach-after-shipped-teardown
    // The channel closes first among the steps destroy adds, before any connector is asked to flush.
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-close
    tabSync?.close();
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-close
    // The backup check stops right after the channel closes. One consent check that does not wait
    // for an outstanding write runs as the check before the last page-hide pass, which runs before
    // the connectors are flushed. The client counts as closing from before that check until the pass
    // has ended, so a denial or a reset the check finds is applied. A check that throws counts as a
    // failed read, and the pass then passes nothing. A client that never started reads nothing.
    consentAnswer?.stopBackup();
    destroyedAfterStart = wasStarted;
    // Called from a connector handler, the steps below wait for the gate operation that called the
    // handler to end, so the check finds nothing halfway; no connector is called until then.
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-destroy-in-handler
    if (gate.defer('destroy')) {
      dispatch.holdBack();
    } else {
      destroyConnectors();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-destroy-in-handler
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-attach-after-shipped-teardown

    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-check-held-hook-error
    if (hookFailure) {
      // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-hook-error-reaches-caller
      throw hookFailure.error;
      // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-hook-error-reaches-caller
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-check-held-hook-error
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-check-held-send-error
    if (sendFailure) {
      // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-send-error-reaches-caller
      throw sendFailure.error;
      // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-send-error-reaches-caller
    }
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-check-held-send-error
    // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-return-torn-down
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-return
    // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-destroy:p1:inst-return-torn-down
    // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-teardown-complete
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-return-destroyed
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-teardown-events-last
    // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-teardown-order
    // @cpt-end:cpt-frontx-telemetry-flow-connector-delivery-connect-backend:p1:inst-destroy-client
  }
  // @cpt-end:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-created-to-destroyed
  // @cpt-end:cpt-frontx-telemetry-state-event-collection-client-lifecycle:p2:inst-started-to-destroyed
  // @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-destroy-client
}
// @cpt-end:cpt-frontx-telemetry-flow-event-collection-instrument:p1:inst-create-client
