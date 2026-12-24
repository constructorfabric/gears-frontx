// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-no-delivery-before-grant:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-grant-releases-in-order:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-unset-counts-as-granted:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-hold-bound:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-holding-off:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-denial-drops:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-start-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-destroy-during-start:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-reset-identity:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-regrant-removal:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-identity-before-start:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-destroy-drop:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-same-state-passes-nothing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-serialized-operations:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-drop-before-copy:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-start-hint:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-queue-drain-limit:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-denied-end:p1
// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-gate-pass-through:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-mfe-limit:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-limit-notice:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-announce-consent:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-announce-reset:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-missing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-other-tab:p1
// @cpt-state:cpt-frontx-telemetry-state-consent-source-use:p1

// Consent gate. The pass-through stage hands each record to the consent rules, which drop,
// hold or pass one frozen copy according to the effective consent state.
import type { IdentifierStore } from '../managers/identifierStore';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryLoggerService } from '../utils/logger';
import type { TelemetryUserId } from '../utils/eventTypes';
import type { TelemetryConsentOptions, TelemetryContext } from '../utils/types';
import { pageTime } from '../utils/pageTime';
import type { Inspector } from '../inspector/inspector';
import { isConsentState } from './consentSource';
import type { TabMessageKind } from '../sync/tabSync';
import type { TelemetryConnector, TelemetryConsentState } from './types';
import { frozenCopy, setOwn } from './jsonLike';

// One held record: its frozen copy and its mark, kept inside the gate only.
type HeldItem = { copy: Readonly<TelemetryRecord>; marked: boolean };

// Internal: one gate's state, created per client. Not exported from src/index.ts.
export type ConsentGateState = {
  consent: TelemetryConsentState;
  options: Required<Pick<TelemetryConsentOptions, 'unsetCountsAsGranted' | 'holdWhileUnknown'>>;
  /** The one FIFO store of records waiting for an answer. */
  hold: HeldItem[];
  /** The identity supplied while consent was unknown, or a cleared identity a reset left there. */
  heldIdentity: { id: TelemetryUserId | undefined } | undefined;
  /** The latest identity supplied before the client started. */
  keptIdentity: { id: TelemetryUserId | undefined } | undefined;
  /** Raised on a deny, stays raised across denied to granted. */
  regrantMarker: boolean;
  /**
   * The time on the page's monotonic clock, `pageTime()`, at which the effective state last changed
   * from denied to granted or unknown; undefined while it never has. The receiver drops a reported entry produced
   * at or before it.
   */
  deniedEnd: number | undefined;
  /** The destroy second guard. */
  closed: boolean;
  /** One operation at a time. */
  busy: boolean;
  /** Operations that arrived while one was running. */
  queue: QueuedCall[];
};

// Internal accessor, for the gate's own tests and for the client's receiver; exported from this
// module only, never from src/index.ts.
export type ConsentGateAccessor = {
  shellLimitSize: () => number;
  mfeLimitSize: () => number;
  heldIdentity: () => ConsentGateState['heldIdentity'];
  keptIdentity: () => ConsentGateState['keptIdentity'];
  marker: () => boolean;
  queueSize: () => number;
  closed: () => boolean;
  /** The time the effective state last stopped being denied, or undefined while it never has. */
  deniedEnd: () => number | undefined;
};

const HOLD_LIMIT = 1000;
const MFE_LIMIT = 500;
// The most queued operations one outermost operation runs; the rest are dropped.
const QUEUE_DRAIN_LIMIT = 100;

// A setConsent, identify or resetIdentity call waiting for the running gate operation to end.
// `consent` is the state a queued setConsent asks for; identify and resetIdentity carry none.
type QueuedCall = { run: () => void; consent?: TelemetryConsentState };

// Where a consent state comes from: the application's own `setConsent` call in this tab, or the
// consent source, which the client reads on a consent message from another tab. A state from the
// source is not announced. A queued call carries its origin.
export type ConsentOrigin = 'own' | 'source';
const USER_FIELDS = [
  'context_user_id',
  'context_user_distinct_id',
  'context_user_email',
  'context_user_username',
  'context_user_first_name',
  'context_user_last_name',
] as const;

// The building blocks of the gate, for tests only. They bypass the queue and the input
// validation, so the client never uses them.
export type ConsentGateTestHooks = {
  setState: (state: TelemetryConsentState) => void;
  effectiveState: () => TelemetryConsentState;
  holdAdd: (copy: Readonly<TelemetryRecord>, marked?: boolean) => void;
  heldRecords: () => readonly Readonly<TelemetryRecord>[];
  removeUserFields: (copy: Readonly<TelemetryRecord>) => Readonly<TelemetryRecord>;
  raise: () => void;
  lower: (identity: TelemetryUserId | undefined) => void;
  /** Runs a setConsent / identify / resetIdentity gate operation now, or queues it. */
  runQueued: (operation: () => void, consent?: TelemetryConsentState) => void;
  /** Sets the held identity directly. */
  holdIdentity: (identity: ConsentGateState['heldIdentity']) => void;
  /** Passes an identity change and lowers the re-grant marker when the identity is set. */
  passIdentity: (id: TelemetryUserId | undefined, deps: Pick<ConsentChangeDeps, 'dispatchIdentityChange'>) => void;
};

// The per-client gate closure: what the client uses. Internal: exported from this module only,
// never from src/index.ts.
export type ConsentGate = {
  accessor: ConsentGateAccessor;
  /** Returns false when the rules dropped the record, true when they passed or held it. */
  applyRules: (record: TelemetryRecord, deps: ConsentRulesDeps, marked?: boolean) => boolean;
  /** Marks the gate busy for a never-queued operation (record rules, start pass, destroy drop). */
  runBusy: (operation: () => void) => void;
  /** The consent change, run through the queue. A state read from the consent source comes in as `source`. */
  setConsent: (state: TelemetryConsentState, deps: ConsentChangeDeps, origin?: ConsentOrigin) => void;
  /**
   * Takes the consent source's answer at start as the set state. Nothing reaches a connector, the
   * identifier store or tab sync; the start pass that follows tells them the effective state.
   */
  takeSourceState: (state: TelemetryConsentState) => void;
  /** Stamps the identifier at once, then runs identity through the gate through the queue. */
  identify: (id: TelemetryUserId, deps: IdentityDeps) => void;
  /**
   * Clears the stamp at once, then runs the identity reset through the queue. A reset another
   * tab reports comes in as `received` and is not announced again.
   */
  resetIdentity: (deps: IdentityDeps, origin?: ResetOrigin) => void;
  /** The start-time pass of the effective state and the kept identity, run once after dispatch opens. */
  startPass: (deps: IdentityDeps) => void;
  /** Drops everything held, kept or queued and closes the gate; run once after dispatch closes. */
  destroyDrop: () => void;
  /** For tests only: bypasses the queue and the validation. */
  testHooks: ConsentGateTestHooks;
};

// Where an identity reset comes from: the application's own call in this tab, or a message from
// another tab. A queued call carries its origin.
export type ResetOrigin = 'own' | 'received';

// The shipped user-info manager's stamping operations, run at once and never queued.
export type UserInfoStamp = {
  identify: (id: TelemetryUserId) => void;
  clear: () => void;
};

// What the identity operations need: the consent change's needs plus the stamping.
export type IdentityDeps = ConsentChangeDeps & { userInfo: UserInfoStamp };

// What the consent change needs from the client besides the record rules' needs.
export type ConsentChangeDeps = ConsentRulesDeps & {
  dispatchConsentChange: (state: TelemetryConsentState) => void;
  dispatchIdentityChange: (id: TelemetryUserId | undefined) => void;
  isDispatchOpen: () => boolean;
};

// What the consent rules need from the client: dispatch, the shipped logger and its lifecycle.
export type ConsentRulesDeps = {
  dispatchRecord: (frozen: Readonly<TelemetryRecord>) => void;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  isDestroyed: () => boolean;
};

// The development hint the start pass shows when consent is not yet granted.
function startHint(effective: TelemetryConsentState, holdWhileUnknown: boolean): string {
  if (effective === 'unknown' && holdWhileUnknown) {
    return `consent is unknown: records for connectors wait in the hold (up to ${HOLD_LIMIT} of the shell's own records and up to ${MFE_LIMIT} microfrontend records) until setConsent('granted'); set consent.unsetCountsAsGranted to pass them at once`;
  }
  return `consent is ${effective}${effective === 'unknown' ? ' and holding is off' : ''}: records for connectors are dropped until setConsent('granted')`;
}

export function createConsentGate(params: {
  consent?: TelemetryConsentOptions;
  inspector: Pick<Inspector, 'notice'>;
  /** Whether any connector has a record handler; the start pass hints at consent only then. */
  hasRecordHandler?: boolean;
  /** The identifier store of a client with application connectors; absent otherwise. */
  identifierStore?: Pick<IdentifierStore, 'start' | 'consentState' | 'resetIdentity' | 'destroy'>;
  /** Tab sync's announce, in a client with application connectors; absent otherwise. */
  announce?: (kind: TabMessageKind) => void;
  /** A client with application connectors and no consent source: the effective state is denied for life. */
  locked?: boolean;
  /**
   * Told of every denial the gate applies, in a client with application connectors; absent otherwise,
   * since consent does not govern the shipped collector. The client then ends the open flow attempts
   * and clears the page view later records name.
   */
  onDenial?: () => void;
}): ConsentGate {
  const state: ConsentGateState = {
    consent: 'unknown',
    options: {
      // Only exactly true turns the first on and only exactly false turns the second off.
      unsetCountsAsGranted: params.consent?.unsetCountsAsGranted === true,
      holdWhileUnknown: params.consent?.holdWhileUnknown !== false,
    },
    hold: [],
    heldIdentity: undefined,
    keptIdentity: undefined,
    regrantMarker: false,
    deniedEnd: undefined,
    closed: false,
    busy: false,
    queue: [],
  };
  const locked = params.locked === true;
  let noticeShown = false;
  let drainNoticeShown = false;
  // @cpt-state:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1
  // The limit-notice state: ARMED (false) or SHOWN (true); one per gate, initial ARMED.
  let mfeNoticeShown = false;

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1
  const effectiveState = (): TelemetryConsentState => {
    // A locked gate is denied whatever is set and whatever `unsetCountsAsGranted` says.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-lock
    if (locked) {
      return 'denied';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-lock
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1:inst-eff-return-set
    if (state.consent === 'granted' || state.consent === 'denied') {
      return state.consent;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1:inst-eff-return-set
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1:inst-eff-unset-granted
    if (state.options.unsetCountsAsGranted) {
      return 'granted';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1:inst-eff-unset-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1:inst-eff-return-unknown
    return 'unknown';
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1:inst-eff-return-unknown
  };

  // @cpt-state:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1
  const raise = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1:inst-rm-raise
    state.regrantMarker = true;
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1:inst-rm-raise
  };
  const lower = (identity: TelemetryUserId | undefined): void => {
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1:inst-rm-stay
    if (identity === undefined) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1:inst-rm-stay
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1:inst-rm-lower
    state.regrantMarker = false;
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-regrant-marker:p1:inst-rm-lower
  };

  const setState = (next: TelemetryConsentState): void => {
    state.consent = next;
  };

  // Keeps the time a denial ended: run after every change of the set state, with the effective
  // state before it. A locked gate is denied for life, so it never keeps one.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1
  const noteDeniedEnd = (before: TelemetryConsentState): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-check
    if (before === 'denied' && effectiveState() !== 'denied') {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-keep
      state.deniedEnd = pageTime();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-keep
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-check
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-return
  };

  const shellSize = (): number => state.hold.filter((item) => !item.marked).length;

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-hold:p1
  const holdAdd = (copy: Readonly<TelemetryRecord>, marked = false): void => {
    // @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1
    if (marked) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-check-full
      if (state.hold.filter((item) => item.marked).length >= MFE_LIMIT) {
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-evict-oldest
        state.hold.splice(
          state.hold.findIndex((item) => item.marked),
          1,
        );
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-evict-oldest
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-check-notice
        // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1:inst-ln-quiet
        const quiet = mfeNoticeShown;
        // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1:inst-ln-quiet
        if (!quiet) {
          // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1:inst-ln-show
          mfeNoticeShown = true;
          // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1:inst-ln-show
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-notice
          params.inspector.notice(
            `consent hold's microfrontend limit of ${MFE_LIMIT} records is full; the oldest microfrontend records are being dropped`,
          );
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-notice
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-check-notice
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-check-full
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-add
      state.hold.push({ copy, marked: true });
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-add
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-return
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit:p1:inst-ml-return
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-check-full
    if (shellSize() >= HOLD_LIMIT) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-evict-oldest
      state.hold.splice(
        state.hold.findIndex((item) => !item.marked),
        1,
      );
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-evict-oldest
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-check-notice
      if (!noticeShown) {
        noticeShown = true;
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-notice
        params.inspector.notice(
          `consent hold is full (${HOLD_LIMIT} records); the oldest held records are being dropped`,
        );
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-notice
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-check-notice
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-check-full
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-add
    state.hold.push({ copy, marked: false });
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-add
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-return
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1
  // `always` is for a reset, which removes the fields from held records whatever the marker says.
  const removeUserFields = (
    copy: Readonly<TelemetryRecord>,
    always = false,
  ): Readonly<TelemetryRecord> => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-check-marker
    if (!always && !state.regrantMarker) {
      return copy;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-check-marker
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-build
    const removed = new Set<string>(USER_FIELDS);
    const rebuilt: Record<string, unknown> = {};
    for (const key of Object.keys(copy)) {
      if (!removed.has(key)) {
        setOwn(rebuilt, key, (copy as Record<string, unknown>)[key]);
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-build
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-freeze
    Object.freeze(rebuilt);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-freeze
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-return
    return rebuilt as Readonly<TelemetryRecord>;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-return
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1
  const applyRules = (record: TelemetryRecord, deps: ConsentRulesDeps, marked = false): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-closed
    if (state.closed) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-read-state
    const effective = effectiveState();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-read-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-drop
    if (effective === 'denied' || (effective === 'unknown' && !state.options.holdWhileUnknown)) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-drop
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-return-dropped
      return false;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-return-dropped
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-drop
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-drop
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-copy
    const copy = frozenCopy(record, deps.logger);
    if (copy === undefined) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-copy
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-strip
    const received = removeUserFields(copy);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-strip
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-granted
    if (effective === 'granted') {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pass
      deps.dispatchRecord(received);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pass
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-hold
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-hold
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-rules
      holdAdd(received, marked);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-rules
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-hold
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-hold
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-return
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-return
  };

  // Marks the gate busy for an operation that is never queued (applying the rules to a record,
  // the start pass, the destroy drop). Nested inside a running operation it simply runs; as the
  // outermost operation it drains the queue once it ends, also when an operation threw, and then
  // rethrows the first error so the caller still sees it.
  const lastQueued = (matches: (call: QueuedCall) => boolean): QueuedCall | undefined => {
    let found: QueuedCall | undefined;
    for (const call of state.queue) {
      if (matches(call)) {
        found = call;
      }
    }
    return found;
  };

  const runBusy = (operation: () => void): void => {
    if (state.busy) {
      operation();
      return;
    }
    let firstError: { error: unknown } | undefined;
    const attempt = (run: () => void): void => {
      try {
        run();
      } catch (error) {
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-remember-throw
        firstError ??= { error };
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-remember-throw
      }
    };
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run
    state.busy = true;
    attempt(operation);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-each-queued
    let ran = 0;
    while (state.queue.length > 0) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-limit
      if (ran >= QUEUE_DRAIN_LIMIT) {
        const lastConsentChange = lastQueued((call) => call.consent !== undefined);
        state.queue = [];
        if (!drainNoticeShown) {
          drainNoticeShown = true;
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-notice
          params.inspector.notice(
            'connector handlers keep calling setConsent, identify or resetIdentity; the remaining queued calls were dropped',
          );
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-notice
        }
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-last-consent
        if (lastConsentChange) {
          attempt(lastConsentChange.run);
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-denial
          let denial = lastQueued((call) => call.consent === 'denied');
          // The release of the kept grant stopped for a waiting unknown state, so that change runs
          // too: dropped, it would leave the records put back in the hold under a granted state.
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-unknown
          if (!denial && lastConsentChange.consent === 'granted' && grantEndWaiting()) {
            const unknown = lastQueued((call) => call.consent === 'unknown');
            state.queue = [];
            if (unknown) {
              attempt(unknown.run);
            }
            denial = lastQueued((call) => call.consent === 'denied');
          }
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-unknown
          state.queue = [];
          if (denial) {
            attempt(denial.run);
            state.queue = [];
          }
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-denial
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-last-consent
        break;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-limit
      ran += 1;
      const next = state.queue.shift() as QueuedCall;
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-queued
      attempt(next.run);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-queued
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-each-queued
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-return
    state.busy = false;
    if (firstError) {
      throw firstError.error;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-return
  };

  // Whether a handler has asked, during the running operation, for a consent change that ends the
  // grant. An unknown state that counts as granted ends nothing, and neither does an invalid value.
  const grantEndWaiting = (): boolean =>
    state.queue.some(
      ({ consent }) => consent === 'denied' || (consent === 'unknown' && !state.options.unsetCountsAsGranted),
    );

  // Runs a setConsent, identify or resetIdentity gate operation now, or queues it while another
  // gate operation runs. The non-gate parts (identify stamping, stamp clear) stay with the caller.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1
  const runQueued = (operation: () => void, consent?: TelemetryConsentState): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-busy
    if (state.busy) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-enqueue
      state.queue.push({ run: operation, consent });
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-enqueue
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-busy
    runBusy(operation);
  };

  const passIdentity = (
    id: TelemetryUserId | undefined,
    deps: Pick<ConsentChangeDeps, 'dispatchIdentityChange'>,
  ): void => {
    // An identity put back in the hold when a release stopped is older than this one.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-replace-held
    state.heldIdentity = undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-replace-held
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-pass
    deps.dispatchIdentityChange(id);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-pass
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-lower-marker
    lower(id);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-lower-marker
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1
  // @cpt-flow:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1
  // @cpt-state:cpt-frontx-telemetry-state-consent-gate-consent-state:p1
  const consentChange = (next: TelemetryConsentState, deps: ConsentChangeDeps, origin: ConsentOrigin): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-destroyed
    if (deps.isDestroyed() || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-valid
    if (!isConsentState(next)) {
      deps.logger.logError('Telemetry: setConsent ignored, not a consent state', next);
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-valid
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-update
    const before = effectiveState();
    setState(next);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-update
    // Told on every valid call, also when the effective state stays the same, and before any
    // connector hears of a change: a state that is not granted, set again, removes both keys again.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-tell-store
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-store-follows
    // Only a change to denied is a denial: it alone has the store make a new pair.
    const denial = before !== 'denied' && effectiveState() === 'denied';
    params.identifierStore?.consentState(effectiveState(), denial);
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-store-follows
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-tell-store
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-denial
    if (denial) {
      params.onDenial?.();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-denial
    // Every valid call of the application's own is announced, after the store has acted and before
    // the comparison, so a call that leaves the effective state the same is announced too. A state
    // read from the consent source is not announced: another tab reported that change.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-announce
    if (origin === 'own') {
      params.announce?.('consent');
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-announce
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-announce
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-announce
    // A locked gate stays denied, so a call there passes nothing to connectors.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-same
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-set-consent
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-locked
    const after = effectiveState();
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-same-state
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-granted-unknown
    if (after === before) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-granted-unknown
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-same-state
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-locked
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-set-consent
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-same
    // Kept before any connector hears of the change, so a report a handler passes in meets it.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-denied-end
    noteDeniedEnd(before);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-denied-end
    // @cpt-begin:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1:inst-ln-rearm
    if (before === 'unknown') {
      mfeNoticeShown = false;
    }
    // @cpt-end:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1:inst-ln-rearm
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-pass-state
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-granted-denied
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-denied-unknown
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-change-call
    deps.dispatchConsentChange(after);
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-change-call
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-denied-unknown
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-granted-denied
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-pass-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-granted
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-granted
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-denied-granted
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-check-granted
    if (after === 'granted') {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-snapshot
      const records = state.hold;
      const identity = state.heldIdentity;
      state.hold = [];
      state.heldIdentity = undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-snapshot
      // A handler told of the grant asked for consent to end: the identity goes back in the hold, as
      // the records below do.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-identity-waiting
      if (grantEndWaiting()) {
        state.heldIdentity = identity;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-identity-waiting
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-release-identity
      else if (identity !== undefined) {
        passIdentity(identity.id, deps);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-release-identity
      // The connector may start its own sending after the consent change and the identity.
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-may-send
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-each-held
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index].copy;
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-destroyed
        if (deps.isDestroyed()) {
          break;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-destroyed
        // A handler that received an earlier record asked for consent to end: the rest go back to
        // the hold, where the waiting change drops them (denied) or leaves them waiting (unknown).
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-consent-waiting
        if (grantEndWaiting()) {
          state.hold = records.slice(index);
          break;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-consent-waiting
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-pass-held
        deps.dispatchRecord(record);
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-pass-held
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-each-held
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-may-send
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-check-granted
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-denied-granted
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-granted
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-denied
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-denied
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-check-denied
    else if (after === 'denied') {
      // The connector clears whatever it holds for its backend on this change.
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-must-stop
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-drop-held
      state.hold = [];
      state.heldIdentity = undefined;
      state.keptIdentity = undefined;
      raise();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-drop-held
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-must-stop
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-check-denied
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-denied
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-denied
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-return
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-return
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-return
  };

  const setConsent = (next: TelemetryConsentState, deps: ConsentChangeDeps, origin: ConsentOrigin = 'own'): void =>
    // An invalid value asks for no state, so past the drain limit it never replaces the last real one.
    runQueued(() => consentChange(next, deps, origin), isConsentState(next) ? next : undefined);

  // The consent source's answer at start becomes the set state and nothing else happens here: the
  // start pass that follows tells the store and every connector the effective state once. An
  // answer that makes the effective state denied raises the re-grant marker, as a denial set
  // through `setConsent` does; the start pass drops the kept identity, and the hold is empty
  // until then. A denial set before start that the answer ends still counts as ended, at this time.
  const takeSourceState = (next: TelemetryConsentState): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-give-gate
    if (state.closed) {
      return;
    }
    const before = effectiveState();
    setState(next);
    if (before !== 'denied' && effectiveState() === 'denied') {
      raise();
      params.onDenial?.();
    }
    noteDeniedEnd(before);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-give-gate
  };

  // The one place an identity change is passed: a set identity lowers the re-grant marker,
  // a cleared one never does.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1
  const identityThroughGate = (id: TelemetryUserId, deps: IdentityDeps): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-closed
    if (deps.isDestroyed() || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-keep-before-start
    if (!deps.isDispatchOpen()) {
      if (effectiveState() !== 'denied') {
        state.keptIdentity = { id };
      }
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-keep-before-start
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-read-state
    const effective = effectiveState();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-read-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-granted
    if (effective === 'granted') {
      passIdentity(id, deps);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-unknown
    else if (effective === 'unknown') {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-hold
      state.heldIdentity = { id };
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-hold
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-unknown
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-denied
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-drop
      state.heldIdentity = undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-drop
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-denied
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-return
  };

  const identify = (id: TelemetryUserId, deps: IdentityDeps): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-shipped-stamp
    deps.userInfo.identify(id);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-shipped-stamp
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
    runQueued(() => identityThroughGate(id, deps));
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1
  const identityReset = (deps: IdentityDeps, origin: ResetOrigin): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-closed
    if (deps.isDestroyed() || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-strip-held
    state.hold = state.hold.map((held) => ({ copy: removeUserFields(held.copy, true), marked: held.marked }));
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-strip-held
    // Before start the store remembers the reset and applies it at start, before it reads anything.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-replace-identifiers
    params.identifierStore?.resetIdentity();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-replace-identifiers
    // The application's own reset is announced once the store has replaced the pair. A reset
    // another tab reports is not announced again.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-announce
    if (origin === 'own') {
      params.announce?.('reset');
    }
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-announce
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-announce
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-before-start
    if (!deps.isDispatchOpen()) {
      state.keptIdentity = undefined;
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-before-start
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-read-state
    const effective = effectiveState();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-read-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-granted
    if (effective === 'granted') {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-pass-cleared
      passIdentity(undefined, deps);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-pass-cleared
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-unknown
    else if (effective === 'unknown') {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-hold-cleared
      state.heldIdentity = { id: undefined };
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-hold-cleared
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-unknown
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-denied
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-nothing
      state.heldIdentity = undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-nothing
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-denied
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-return
  };

  const resetIdentity = (deps: IdentityDeps, origin: ResetOrigin = 'own'): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
    deps.userInfo.clear();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
    runQueued(() => identityReset(deps, origin));
  };

  // The start-time pass, run once at the start attach point right after dispatch opens. A
  // connector's consent handler may destroy the client, so the pass checks after each step that
  // calls connectors. Handler calls to setConsent / identify / resetIdentity are queued by runBusy.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1
  const startPass = (deps: IdentityDeps): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-closed
    if (deps.isDestroyed() || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-closed
    runBusy(() => {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-read-state
      const effective = effectiveState();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-read-state
      // The store takes its first mode before any connector is called and before a plugin reads
      // either identifier.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-tell-store
      params.identifierStore?.start(effective);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-tell-store
      // A locked gate is denied from construction, so no change of state reports its denial.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-locked-denial
      if (locked) {
        params.onDenial?.();
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-locked-denial
      // A locked gate shows no hint: the client's lock notice is its only notice about consent.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-hint
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-hint
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start-pass
      if (params.hasRecordHandler && effective !== 'granted' && !locked) {
        // @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-start-notice
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-hint-notice
        params.inspector.notice(startHint(effective, state.options.holdWhileUnknown));
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-hint-notice
        // @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-start-notice
      }
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start-pass
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-hint
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-hint
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-pass
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-start-call
      deps.dispatchConsentChange(effective);
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-start-call
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-pass
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-destroyed-after-state
      if (deps.isDestroyed()) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-destroyed-after-state
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-kept
      const kept = state.keptIdentity;
      state.keptIdentity = undefined;
      if (kept !== undefined) {
        // The waiting change drops the identity (denied) or leaves it held (unknown).
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-waiting
        if (effective === 'granted' && grantEndWaiting()) {
          state.heldIdentity = kept;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-waiting
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-granted
        else if (effective === 'granted') {
          passIdentity(kept.id, deps);
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-granted
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-unknown
        else if (effective === 'unknown') {
          state.heldIdentity = kept;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-unknown
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-denied
        else {
          state.heldIdentity = undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-kept-denied
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-kept
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-destroyed-after-kept
      if (deps.isDestroyed()) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-destroyed-after-kept
    });
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-return
  };

  // The destroy drop, run at the destroy attach point right after dispatch closes.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1
  const destroyDrop = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-drop-all
    state.hold = [];
    state.heldIdentity = undefined;
    state.keptIdentity = undefined;
    state.queue = [];
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-drop-all
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-close-store
    params.identifierStore?.destroy();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-close-store
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-close
    state.closed = true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-close
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-return
  };

  return {
    startPass,
    destroyDrop,
    applyRules,
    runBusy,
    setConsent,
    takeSourceState,
    identify,
    resetIdentity,
    accessor: {
      shellLimitSize: shellSize,
      mfeLimitSize: () => state.hold.filter((item) => item.marked).length,
      heldIdentity: () => state.heldIdentity,
      keptIdentity: () => state.keptIdentity,
      marker: () => state.regrantMarker,
      queueSize: () => state.queue.length,
      closed: () => state.closed,
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-read
      deniedEnd: () => state.deniedEnd,
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-read
    },
    testHooks: {
      setState,
      effectiveState,
      holdAdd,
      heldRecords: () => state.hold.map((item) => item.copy),
      removeUserFields,
      raise,
      lower,
      runQueued,
      holdIdentity: (identity) => {
        state.heldIdentity = identity;
      },
      passIdentity,
    },
  };
}

// The client's gate stage. Connectors are fixed at construction, so whether any of them has a
// record handler is worked out once here rather than for every record. The record then goes to
// the gate's consent rules, which copy it only when it is passed or held.
export function createGateStage(
  connectors: readonly TelemetryConnector[],
  dispatchRecord: (frozen: Readonly<TelemetryRecord>) => void,
  logger: Pick<TelemetryLoggerService, 'logError'>,
  gate: ConsentGate,
  isDestroyed: () => boolean,
): TelemetryContext['gateStage'] {
  const hasRecordHandler = connectors.some((connector) => !!connector.onRecord);
  const rules = (record: TelemetryRecord, marked?: boolean) => {
    let kept = false;
    gate.runBusy(() => {
      kept = gate.applyRules(record, { dispatchRecord, logger, isDestroyed }, marked);
    });
    return kept;
  };
  return (record, marked = false) => passThroughRecord(record, rules, hasRecordHandler, marked);
}

// Returns false only when the consent rules dropped the record.
// @cpt-algo:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1
export function passThroughRecord<T extends object>(
  data: T,
  applyRules: (record: T, marked?: boolean) => boolean,
  hasRecordHandler = true,
  marked = false,
): boolean {
  // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1:inst-skip-without-record-handlers
  if (!hasRecordHandler) {
    return true;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1:inst-skip-without-record-handlers
  // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1:inst-pass-at-once
  const kept = applyRules(data, marked);
  // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1:inst-pass-at-once
  // @cpt-begin:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1:inst-return-passed
  return kept;
  // @cpt-end:cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through:p1:inst-return-passed
}
