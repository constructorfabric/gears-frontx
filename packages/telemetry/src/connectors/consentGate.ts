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
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-deferred-check:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-drop-before-copy:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-start-hint:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-queue-drain-limit:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-scheduled-release:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-immediate-path:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-denial-between-connectors:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-page-hide-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-denied-end:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-pause:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-generations:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-generation-walk:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-different-user-walk:p1
// @cpt-dod:cpt-frontx-telemetry-dod-connector-delivery-gate-pass-through:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-mfe-limit:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-limit-notice:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-announce-consent:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-announce-reset:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-missing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-other-tab:p1
// @cpt-state:cpt-frontx-telemetry-state-consent-source-use:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-different-user:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-gate-data-cap:p1
// @cpt-flow:cpt-frontx-telemetry-flow-consent-gate-different-user:p1

// Consent gate. The pass-through stage hands each record to the consent rules, which drop,
// hold or pass one frozen copy according to the effective consent state.
import type { IdentifierStore, PauseEndRead } from '../managers/identifierStore';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryLoggerService } from '../utils/logger';
import type { TelemetryUserId } from '../utils/eventTypes';
import type { TelemetryConsentOptions, TelemetryContext } from '../utils/types';
import { newMarker } from '../utils/marker';
import { pageTime } from '../utils/pageTime';
import type { Inspector } from '../inspector/inspector';
import { shortenQuoted } from '../utils/noticeKeys';
import { isConsentState, type ConsentLockCause } from './consentSource';
import type { TelemetryConnector, TelemetryConsentState } from './types';
import { dataBytes, frozenCopy, MAX_DATA_BYTES, setOwn } from './jsonLike';
import { takeGeneration } from './pageGeneration';
import { createRelease, type ReleaseState } from './release';

// One held record: its frozen copy, its mark and the generation it was made in, kept inside the
// gate only. Dispatch passes the copy alone, so no connector receives the mark or the generation.
type HeldItem = { copy: Readonly<TelemetryRecord>; marked: boolean; generation: number };

// Internal: one gate's state, created per client. Not exported from src/index.ts.
export type ConsentGateState = {
  consent: TelemetryConsentState;
  options: Required<Pick<TelemetryConsentOptions, 'unsetCountsAsGranted' | 'holdWhileUnknown'>>;
  /** The one FIFO store of records waiting for an answer. */
  hold: HeldItem[];
  /** The identity supplied while consent was unknown. A reset leaves none: it passes the cleared identity at once. */
  heldIdentity: { id: TelemetryUserId } | undefined;
  /** The latest identity supplied before the client started, or during a pause. */
  keptIdentity: { id: TelemetryUserId } | undefined;
  /**
   * The generation, taken from the page's counter when the client is created. A reset the gate
   * applies and a change of the effective state to denied each take the next one, so no two clients
   * of one page load ever have the same; a record of another generation is never passed.
   */
  generation: number;
  /** Raised on a deny, stays raised across denied to granted. */
  regrantMarker: boolean;
  /**
   * The time on the page's monotonic clock, `pageTime()`, at which the gate last began to take
   * records after a time in which none could reach a connector later: the client's start, or the
   * effective state leaving denied, or leaving unknown with holding off. Undefined while there was
   * none. The receiver drops a reported entry produced at or before it.
   */
  deniedEnd: number | undefined;
  /** When the pause that runs started, on the same clock; undefined outside a pause. */
  pausedFrom: number | undefined;
  /**
   * The pauses that ended after `deniedEnd`, oldest first. A pause keeps the pending list, so the
   * receiver drops only the entries produced during one, not those produced before it.
   */
  pauses: { from: number; to: number }[];
  /** The destroy second guard. */
  closed: boolean;
  /**
   * Set while destroy runs its consent check and its page-hide pass: the client counts as closing,
   * not destroyed.
   */
  closing: boolean;
  /** Set from a `destroy()` a connector handler called until the running operation has ended. */
  leaving: boolean;
  /** True from a failed read of the consent source until the first successful read. */
  paused: boolean;
  /** True while connectors were told unknown by a pause and no consent change has run since. */
  toldUnknown: boolean;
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
  /** Whether a gate operation is running. */
  busy: () => boolean;
  /** The state of the release: idle, scheduled or running. */
  releaseState: () => ReleaseState;
  /** The kept denied-end time, or undefined while there is none. */
  deniedEnd: () => number | undefined;
  /** Whether a reported entry produced at `time` is one the gate would have dropped: the receiver's question. */
  madeWhileDropping: (time: number) => boolean;
  /** Why the gate is locked, or undefined while it is not. */
  lockCause: () => ConsentLockCause | undefined;
  /** The current generation: the events manager stamps it beside each record, a shell flow tracker reads it. */
  generation: () => number;
};

const HOLD_LIMIT = 1000;
const MFE_LIMIT = 500;
// The most ended pauses kept; past it the denied-end time moves to the end of the oldest one.
const PAUSE_LIMIT = 100;
// The most queued operations one outermost operation runs; the rest are dropped.
export const QUEUE_DRAIN_LIMIT = 100;
// The most deferred checks, and the most deferred page-hide passes, one outermost operation runs; later
// ones are dropped.
const DEFERRED_RUN_LIMIT = 100;
// The most records one release portion passes in one task.
const PORTION_SIZE = 100;
// A consent check older than this, on the page's monotonic clock, is stale before an immediate-path record
// and before a call that passes an identity or a consent change to connectors inside it.
export const STALE_CHECK_MS = 1000;
// The least time between two pause notices of one pause, on the page's monotonic clock.
const PAUSE_NOTICE_INTERVAL_MS = 60_000;
const PAUSE_NOTICE =
  'The consent source could not be read: consent is paused, connectors were told the state is unknown, and records are dropped until a read succeeds.';

// A setConsent, identify or resetIdentity call waiting for the running gate operation to end.
// `consent` is the state a queued setConsent asks for; identify and resetIdentity carry none.
// `kind` says what the call is. An identify of a user other than the known one waits as two calls:
// the reset it implies, of kind `reset`, and then the identify. Only calls of this tab wait: what the
// consent check or a write applies runs at once.
type QueuedCall = {
  run: () => void;
  kind: 'consent' | 'identify' | 'reset';
  consent?: TelemetryConsentState;
  /** Of an identify: whether the records made since carry another user, or none. */
  outdated?: () => boolean;
};

/** What a connector handler asked for that waits until the running operation has ended. */
export type DeferredWork = 'check' | 'pass' | 'destroy';

// Where a consent state comes from: the application's own `setConsent` call in this tab, the
// consent check (a state it read, `source`, or a denial it found this tab had missed,
// `missed-denial`). A state the check applies is not written or announced. A queued call carries
// its origin. A missed denial tells the identifier store `missedDenial()`, which makes a new pair
// for the page without removing the stored one, where every other change tells it the state.
export type ConsentOrigin = 'own' | 'source' | 'missed-denial';

/**
 * One change of this tab the client stores through the consent write. A reset made after start
 * carries its marker; a reset called before start has none, and the one write that follows the
 * start pass makes it. `askedByHandler` is whether a connector handler made the call,
 * `askedByReader` whether the consent source or the consent writer did while it ran, also when the call
 * then waited in the gate's queue: such a change is stored under the lock only. `revoke` is
 * set on a consent change that superseded a denial of this tab that was not written: its write makes
 * a new revocation marker as that denial's would have.
 */
export type ConsentWriteRequest =
  | { kind: 'consent'; state: TelemetryConsentState; askedByHandler: boolean; askedByReader?: boolean; revoke?: boolean }
  | { kind: 'reset'; marker: string | undefined; askedByHandler: boolean; askedByReader?: boolean };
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
  /** Sets the paused flag directly, without the pause's other effects. */
  setPaused: (paused: boolean) => void;
  effectiveState: () => TelemetryConsentState;
  /** Adds a copy to the pending list, with the generation to keep beside it (the current one when omitted). */
  holdAdd: (copy: Readonly<TelemetryRecord>, marked?: boolean, generation?: number) => void;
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
  /**
   * `busyOnArrival` says whether a gate operation was running when the record arrived, read before
   * the stage marks the gate busy, or the consent check before the record did not succeed; the
   * immediate path needs neither. `generation` is the one the record was made in, carried beside it.
   * Returns true when the record was passed at once or held, false when it was dropped on arrival.
   */
  applyRules: (
    record: TelemetryRecord,
    deps: ConsentRulesDeps,
    generation: number,
    marked?: boolean,
    busyOnArrival?: boolean,
    /** The declared-call mark: the record was made through a declared call, so the data cap applies. */
    declared?: boolean,
  ) => boolean;
  /** Marks the gate busy for a never-queued operation (record rules, start pass, destroy drop). */
  runBusy: (operation: () => void) => void;
  /** The consent change, run through the queue. A state the consent check applies comes in as `source` or `missed-denial`. */
  setConsent: (
    state: TelemetryConsentState,
    deps: ConsentChangeDeps,
    origin?: ConsentOrigin,
    askedByHandler?: boolean,
    /** Whether the consent source or the consent writer made the call while it ran. */
    askedByReader?: boolean,
  ) => void;
  /** The state the last `setConsent` call waiting in the queue asks for, or undefined when none waits. */
  queuedOwnConsent: () => TelemetryConsentState | undefined;
  /**
   * Drops every waiting `setConsent` call that asks for a grant or unknown, and every waiting
   * `identify`: none of them saw the denial the client has just learned. A dropped call never runs,
   * so connectors hear nothing of it.
   */
  discardQueued: () => void;
  /**
   * Runs a consent check, or the steps of a write after its lock, as one gate operation: what the
   * steps apply is applied at once, and a call a connector handler makes meanwhile waits until they
   * have ended.
   */
  asOperation: (steps: () => void) => void;
  /**
   * Whether a gate operation runs, so that a check, a page-hide pass or the rest of destroy has to
   * wait for its end; it then runs once, through `runDeferred`: a check before the next waiting call, a
   * pass and its flush once no call waits.
   */
  defer: (what: DeferredWork) => boolean;
  /**
   * Takes the consent source's answer at start as the set state. Nothing reaches a connector, the
   * identifier store or tab sync; the start pass that follows tells them the effective state.
   */
  takeSourceState: (state: TelemetryConsentState) => void;
  /** Locks the gate for the client's life: every read of the effective state gives denied from here on. */
  lock: (cause: ConsentLockCause) => void;
  /**
   * Stamps the identifier at once, then runs identity through the gate through the queue. An
   * identifier other than the known user's is the application's own reset followed by the identify;
   * `askedByHandler` says whether a connector handler made the call, so that reset is not announced.
   */
  identify: (id: TelemetryUserId, deps: IdentityDeps, askedByHandler?: boolean, askedByReader?: boolean) => void;
  /**
   * Clears the stamp at once, then runs the identity reset through the queue. A reset the
   * consent check found comes in as `found`: it is not written and not announced.
   */
  resetIdentity: (deps: IdentityDeps, origin?: ResetOrigin, askedByHandler?: boolean, askedByReader?: boolean) => void;
  /** The start-time pass of the effective state and the kept identity, run once after dispatch opens. */
  startPass: (deps: IdentityDeps) => void;
  /** Drops everything held, kept or queued and closes the gate; run once after dispatch closes. */
  destroyDrop: () => void;
  /**
   * A read of the consent source failed: pauses the gate, or counts as one more failure of the
   * pause that runs. A locked or closed gate does nothing.
   */
  pause: (deps: ConsentChangeDeps) => void;
  /**
   * The first successful read after a failure: ends the pause and tells the identifier store.
   * `inForce` is the state the consent check leaves in force: this tab's own consent change that is
   * not stored yet when the check keeps it, else the state read. `read` is the answer and the two
   * markers read, which a store that has not started takes before its first mode. The check applies
   * the state itself afterwards. Does nothing when the gate is not paused.
   */
  endPause: (inForce: TelemetryConsentState, read?: PauseEndRead) => void;
  /** Whether the gate is paused. */
  isPaused: () => boolean;
  /** Whether destroy runs its consent check, the calls that wait and its last page-hide pass now. */
  isClosing: () => boolean;
  /** The effective consent state: denied for a locked gate, else the set state counted as `unsetCountsAsGranted` says. */
  effectiveState: () => TelemetryConsentState;
  /**
   * Handles the identity kept during a pause under the effective state, as the start pass handles
   * a kept identity: passed under a grant, held while unknown, dropped when denied.
   */
  settleHeldIdentity: (deps: ConsentChangeDeps) => void;
  /** Schedules a release when records are pending and the state allows one; for the client's consent write and pause. */
  requestRelease: () => void;
  /**
   * The page-hide pass: passes every pending record under a grant in this task. With `closing` the
   * client counts as closing, so only a queued denial or reset stops it.
   */
  pageHidePass: (deps: ConsentChangeDeps, options: { closing: boolean; readOk?: boolean }) => void;
  /**
   * Runs destroy's consent check and its page-hide pass with the client counting as closing, so a
   * denial or a reset that check finds is applied although the client is destroyed.
   */
  whileClosing: (run: () => void) => void;
  /**
   * Runs the calls waiting for the running gate operation now, in arrival order. Destroy uses it
   * after its consent check when it was called from a connector handler, so a denial or a reset the
   * check found reaches connectors before the client closes and its queue is dropped.
   */
  drainQueued: () => void;
  /**
   * Runs `call` once no gate operation runs: now when the gate is idle, else right after the
   * outermost running operation has ended and its queue has been drained.
   */
  whenIdle: (call: () => void) => void;
  /** For tests only: bypasses the queue and the validation. */
  testHooks: ConsentGateTestHooks;
};

// Where an identity reset comes from: the application's own call in this tab, or the consent
// check that found a changed reset marker. A queued call carries its origin.
export type ResetOrigin = 'own' | 'found';

// The shipped user-info manager's stamping operations, run at once and never queued.
export type UserInfoStamp = {
  identify: (id: TelemetryUserId) => void;
  clear: () => void;
  /** The identifier the manager stamps now, if any. */
  current?: () => TelemetryUserId | undefined;
};

// What the identity operations need: the consent change's needs plus the stamping.
export type IdentityDeps = ConsentChangeDeps & { userInfo: UserInfoStamp };

// What the consent change needs from the client besides the record rules' needs.
export type ConsentChangeDeps = ConsentRulesDeps & {
  dispatchConsentChange: (state: TelemetryConsentState) => void;
  /** `stillOpen` is asked before each further connector; false stops the identity change there. */
  dispatchIdentityChange: (id: TelemetryUserId | undefined, stillOpen?: () => boolean) => void;
  isDispatchOpen: () => boolean;
};

// What the consent rules need from the client: dispatch, the shipped logger and its lifecycle.
export type ConsentRulesDeps = {
  /** `stillOpen` is asked after each connector's record handler; false stops the record before the next connector. */
  dispatchRecord: (frozen: Readonly<TelemetryRecord>, stillOpen?: () => boolean) => void;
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
  /**
   * False for a client without application connectors: consent does not govern its collector, so a
   * denial there starts no generation. A reset still does. Absent counts as true.
   */
  applicationConnectors?: boolean;
  /** The identifier store of a client with application connectors; absent otherwise. */
  identifierStore?: Pick<IdentifierStore, 'start' | 'consentState' | 'missedDenial' | 'resetIdentity' | 'destroy' | 'pause' | 'endPause'>;
  /** The client's entry for the consent write, in a client with application connectors; absent otherwise. */
  requestWrite?: (change: ConsentWriteRequest) => void;
  /** Set for a client with application connectors that lacks a source, a writer or Web Locks: the effective state is denied for life. */
  lockCause?: ConsentLockCause;
  /**
   * The client's consent check; run before each release portion and in the page-hide pass. Gives
   * true when a snapshot was read, false when the read failed, was incomplete or gave no result.
   */
  checkConsent?: (options?: { waitForWrite?: boolean }) => boolean;
  /** Whether a consent write of this tab is outstanding. */
  writeOutstanding?: () => boolean;
  /** Whether the consent source or the consent writer runs now, so a call made now is one of theirs. */
  readerRuns?: () => boolean;
  /** Runs what `defer` kept, and the flush that follows a page-hide pass it kept. */
  runDeferred?: (what: DeferredWork | 'flush') => void;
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
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-create
    generation: takeGeneration(),
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-create
    regrantMarker: false,
    deniedEnd: undefined,
    pausedFrom: undefined,
    pauses: [],
    closed: false,
    closing: false,
    leaving: false,
    paused: false,
    toldUnknown: false,
    busy: false,
    queue: [],
  };
  // The lock is decided when the client is created and once more at the read at start; once set it stays.
  let lockedBy: ConsentLockCause | undefined = params.lockCause;
  const isLocked = (): boolean => lockedBy !== undefined;
  // Destroyed, as the client's lifecycle says, except while destroy runs its consent check and its
  // page-hide pass: the client counts as closing then, and destroyed counts only after the pass has ended.
  const gone = (deps: Pick<ConsentRulesDeps, 'isDestroyed'>): boolean => deps.isDestroyed() && !state.closing;
  const outstanding = (): boolean => params.writeOutstanding?.() ?? false;
  // The deps of the latest operation that could schedule a release, kept for the portion it posts.
  let releaseDeps: ConsentRulesDeps | undefined;
  // Set when a record joined the pending list while an operation ran; the outermost end schedules.
  let releaseWanted = false;
  // What a connector handler asked for that waits for the running operation to end.
  // A pass asks for a check too, which runs before the calls that wait; the pass itself runs after them,
  // and its flush after the calls its own handlers make.
  const deferred = { check: false, pass: false, flush: false, destroy: false };
  // Whether the consent check of a page-hide pass runs now.
  let passReads = false;
  const dropDeferred = (): void => {
    deferred.check = false;
    deferred.pass = false;
    deferred.flush = false;
    deferred.destroy = false;
  };
  // True while the client's own steps run inside an operation: a consent check, the steps of a write
  // or deferred work. False while a connector is told of one of them, so a handler's calls wait.
  let ownSteps = false;
  let noticeShown = false;
  // The time of the last pause notice, on the monotonic clock; undefined outside a pause.
  let lastPauseNotice: number | undefined;
  // True for a client whose read at start failed, until its first successful read.
  let startedPaused = false;
  let drainNoticeShown = false;
  // @cpt-state:cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice:p1
  // The limit-notice state: ARMED (false) or SHOWN (true); one per gate, initial ARMED.
  let mfeNoticeShown = false;
  // Calls waiting for the gate to become idle, run at the end of the outermost operation.
  let idleCalls: (() => void)[] = [];

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-effective-state:p1
  const effectiveState = (): TelemetryConsentState => {
    // A locked gate is denied whatever is set and whatever `unsetCountsAsGranted` says.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-lock
    if (isLocked()) {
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

  // The effective state a set state would give, for the state in force at the end of a pause.
  const effectiveFor = (set: TelemetryConsentState): TelemetryConsentState =>
    set === 'unknown' && state.options.unsetCountsAsGranted ? 'granted' : set;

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

  // Whether the consent rules drop every record in an effective state, outside a pause.
  const drops = (effective: TelemetryConsentState): boolean =>
    effective === 'denied' || (effective === 'unknown' && !state.options.holdWhileUnknown);

  // The pauses that ended before this time say nothing it does not.
  const keepDeniedEnd = (): void => {
    state.deniedEnd = pageTime();
    state.pauses = [];
  };

  // Keeps the time the gate began to take records again: run after every change of the set state,
  // with the effective state before it. A locked gate is denied for life, so it never keeps one.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1
  const noteDeniedEnd = (before: TelemetryConsentState): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-check
    if (drops(before) && !drops(effectiveState())) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-keep
      keepDeniedEnd();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-keep
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-check
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-return
  };

  // Both times are whole milliseconds of one clock. An entry of the same millisecond as an edge may
  // have been made on either side of it, so it counts as made while records were dropped.
  const madeWhileDropping = (time: number): boolean =>
    (state.deniedEnd !== undefined && time <= state.deniedEnd) ||
    state.pauses.some(({ from, to }) => time >= from && time <= to);

  // The generation: read for each record the events manager builds and by a shell flow tracker,
  // and started anew by a reset the gate applies and by a change of the effective state to denied.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-generation:p1
  const currentGeneration = (): number => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-read
    return state.generation;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-read
  };
  const startGeneration = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-raise
    state.generation = takeGeneration();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-raise
    // Every pending record, in both limits, is dropped without being passed, and a scheduled portion
    // finds the list empty. No portion and no page-hide pass runs now: this is an operation of its own.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-empty
    state.hold = [];
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-empty
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-generation:p1:inst-gen-return
  };

  const shellSize = (): number => state.hold.filter((item) => !item.marked).length;

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-hold:p1
  const holdAdd = (copy: Readonly<TelemetryRecord>, marked: boolean, generation: number): void => {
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
      state.hold.push({ copy, marked: true, generation });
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
    // The generation stays beside the copy, so a release portion and the page-hide pass compare it.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-add
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-record-generation:p1:inst-rgen-keep
    state.hold.push({ copy, marked: false, generation });
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-record-generation:p1:inst-rgen-keep
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-add
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-hold:p1:inst-hold-return
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1
  const removeUserFields = (copy: Readonly<TelemetryRecord>): Readonly<TelemetryRecord> => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-regrant-removal:p1:inst-rg-check-marker
    if (!state.regrantMarker) {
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

  // The data cap on a record from a declared call, measured on the frozen copy the rules just made,
  // as the receiver measures a microfrontend entry. A record without the mark is not measured.
  // Returns false when the copy is dropped.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1
  const withinDataCap = (copy: Readonly<TelemetryRecord>, declared: boolean): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-check-mark
    if (!declared) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-skip
      return true;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-skip
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-check-mark
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-measure
    const bytes = dataBytes(copy.data);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-measure
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-check-over
    if (bytes > MAX_DATA_BYTES) {
      // Neither passed nor kept pending.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-drop
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-notice
      params.inspector.notice(
        `the record "${shortenQuoted(copy.name)}" was dropped: its data is over ${MAX_DATA_BYTES} bytes`,
      );
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-notice
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-drop
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-return-dropped
      return false;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-return-dropped
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-check-over
    // Data of exactly 2048 bytes goes on.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-go-on
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-return
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-return
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-go-on
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1
  const applyRules = (
    record: TelemetryRecord,
    deps: ConsentRulesDeps,
    generation: number,
    marked = false,
    busyOnArrival = false,
    declared = false,
  ): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-closed
    if (state.closed) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-read-state
    const effective = effectiveState();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-read-state
    // After the stale check the stage ran: a record made before a reset or a denial that check
    // applied carries an older generation and is dropped here, uncopied.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-generation
    if (generation !== currentGeneration()) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-generation
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-paused
    if (state.paused) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-paused
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-drop
    if (drops(effective)) {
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
    // Only a record the rules then pass or keep pending is measured: every drop above returned first.
    if (!withinDataCap(copy, declared)) {
      return false;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-strip
    const received = removeUserFields(copy);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-strip
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-granted
    if (effective === 'granted') {
      // The connector contract promises neither a handler inside the recording call nor a later task.
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-no-promise
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pass
      if (state.hold.length === 0 && !busyOnArrival && !outstanding()) {
        deps.dispatchRecord(received, () => deliveryOpen());
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pass
        // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-no-promise
      } else {
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pending-behind
        holdAdd(received, marked, generation);
        releaseDeps = deps;
        if (state.busy) {
          releaseWanted = true;
        } else {
          scheduleRelease();
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pending-behind
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-hold
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-hold
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-rules
      holdAdd(received, marked, generation);
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-rules
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-hold
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-check-hold
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-return
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-return
  };

  // Runs a call that waits in the queue, or part of the running operation, as the operation it is:
  // what a connector handler asks for meanwhile waits.
  const runNested = (operation: () => void): void => {
    const own = ownSteps;
    ownSteps = false;
    try {
      operation();
    } finally {
      ownSteps = own;
    }
  };

  // Of the calls left at the queue's limit, the last denial and the last reset, in that order, then the
  // last consent change, then the last identify the calls after it leave in force, so connectors end on
  // the identity records carry: the stamp moved at each call. For that the calls are walked in order,
  // with the consent state each would leave: a reset and a denial drop every identify asked before
  // them, and one asked while the state was denied is dropped, as each call would do on its own. After
  // such a denial the re-grant marker keeps the user fields off later records. The kept identify waits
  // in the queue as any call does, so a denial or a reset that comes before it runs drops it too.
  const keepAtLimit = (calls: readonly QueuedCall[]): QueuedCall[] => {
    let identity: QueuedCall | undefined;
    let asOf = effectiveState();
    for (const call of calls) {
      if (call.kind === 'identify') {
        identity = asOf === 'denied' ? undefined : call;
      } else if (call.kind === 'reset' || call.consent === 'denied') {
        identity = undefined;
      }
      asOf = call.consent ?? asOf;
    }
    const last = (matches: (call: QueuedCall) => boolean): QueuedCall | undefined => calls.filter(matches).pop();
    const kept = new Set([
      last((call) => call.consent === 'denied'),
      last((call) => call.kind === 'reset'),
      last((call) => call.consent !== undefined),
      identity,
    ]);
    return [...kept].filter((call): call is QueuedCall => call !== undefined);
  };

  // Past the limit, what is left of the queue once a kept call or a deferred check has run: `older` are
  // the kept calls that still wait, everything else was asked for meanwhile. A denial among that is
  // newer than every kept grant, unknown and identify and takes their place; under a grant, whichever call or
  // check it came from, so does the last change to unknown, or the held identity and the pending
  // records would wait under a granted state. Every other call is dropped.
  const trimPastLimit = (older: ReadonlySet<QueuedCall>): void => {
    const asked = state.queue.filter((call) => !older.has(call));
    // A reset or an identify of another user asked for meanwhile is dropped with the rest, but the stamp
    // moved at its call: a kept identify of a user the records carry no more is dropped too.
    const waiting = state.queue.filter((call) => older.has(call) && call.outdated?.() !== true);
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-denial
    const denial = asked.filter((call) => call.consent === 'denied').pop();
    if (denial !== undefined) {
      state.queue = [denial, ...waiting.filter((call) => call.kind === 'reset')];
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-denial
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-unknown
    const unknown = asked.filter((call) => call.consent === 'unknown').pop();
    const endsGrant = unknown !== undefined && effectiveState() === 'granted' && !state.options.unsetCountsAsGranted;
    state.queue = endsGrant ? [unknown, ...waiting.filter((call) => call.kind !== 'consent')] : waiting;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-unknown
  };

  // One after the other: a callback that starts a gate operation of its own does not run the next one
  // inside it. A callback that adds one every time is stopped at the queue's limit; the last one waits
  // until the next gate operation has ended.
  let idleRuns = false;
  const runIdleCalls = (): void => {
    if (idleRuns) {
      return;
    }
    idleRuns = true;
    try {
      for (let left = idleCalls.length + QUEUE_DRAIN_LIMIT; !state.busy && left > 0 && idleCalls.length > 0; left -= 1) {
        (idleCalls.shift() as () => void)();
      }
    } finally {
      idleRuns = false;
    }
  };
  const whenIdle = (call: () => void): void => {
    idleCalls.push(call);
    runIdleCalls();
  };

  // Marks the gate busy for an operation that is never queued (applying the rules to a record,
  // the start pass, the destroy drop). Nested inside a running operation it simply runs; as the
  // outermost operation it runs what was deferred until it ended and drains the queue, also when an
  // operation threw, and then rethrows the first error so the caller still sees it.
  const runBusy = (operation: () => void): void => {
    if (state.busy) {
      runNested(operation);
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
    // What a handler asked for, between the operation that has ended and the next waiting call. A check
    // runs at once, also the one of a page-hide pass; the pass and its flush wait until no call waits, so
    // connectors hear of every call before they are asked to flush. Handlers of these can ask again, at
    // most `DEFERRED_RUN_LIMIT` times each for a check and a pass; the rest of destroy always runs, with
    // a pass and a flush of its own.
    let checks = 0;
    let passes = 0;
    const runStep = (step: () => void): void => {
      ownSteps = true;
      attempt(step);
      ownSteps = false;
    };
    const runDeferred = (): void => {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-deferred
      for (;;) {
        const idle = state.queue.length === 0;
        if (deferred.destroy) {
          dropDeferred();
          state.leaving = false;
          runStep(() => params.runDeferred?.('destroy'));
        } else if (deferred.pass && idle) {
          deferred.pass = false;
          deferred.check = false;
          if (passes < DEFERRED_RUN_LIMIT) {
            passes += 1;
            deferred.flush = true;
            runStep(() => params.runDeferred?.('pass'));
          }
        } else if (deferred.check) {
          deferred.check = false;
          if (checks < DEFERRED_RUN_LIMIT) {
            checks += 1;
            runStep(() => (deferred.pass ? void checkForPass() : params.runDeferred?.('check')));
          }
        } else if (deferred.flush && idle) {
          deferred.flush = false;
          runStep(() => params.runDeferred?.('flush'));
        } else {
          return;
        }
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-deferred
    };
    // Between two waiting calls, and once none is left. Past the queue's limit the calls these make are
    // cut to the ones the limit keeps; when that leaves none, what waited for them runs too.
    let pastLimit = false;
    const betweenCalls = (): void => {
      do {
        const waiting = new Set(state.queue);
        runDeferred();
        if (pastLimit) {
          trimPastLimit(waiting);
        }
      } while (state.queue.length === 0 && (deferred.check || deferred.pass || deferred.flush || deferred.destroy));
    };
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run
      state.busy = true;
      attempt(operation);
      betweenCalls();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-each-queued
      let ran = 0;
      while (state.queue.length > 0) {
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-limit
        if (!pastLimit && ran >= QUEUE_DRAIN_LIMIT) {
          pastLimit = true;
          if (!drainNoticeShown) {
            drainNoticeShown = true;
            // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-notice
            attempt(() =>
              params.inspector.notice(
                'connector handlers keep calling setConsent, identify or resetIdentity; the remaining queued calls were dropped',
              ),
            );
            // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-notice
          }
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-last-consent
          state.queue = keepAtLimit(state.queue);
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-limit-last-consent
          // Only invalid values, or an identify asked while denied, were left.
          if (state.queue.length === 0) {
            betweenCalls();
            continue;
          }
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-limit
        ran += 1;
        const next = state.queue.shift() as QueuedCall;
        const older = new Set(state.queue);
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-queued
        attempt(next.run);
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-queued
        if (pastLimit) {
          trimPastLimit(older);
        }
        betweenCalls();
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-each-queued
    } finally {
      // Whatever happens above, the gate takes the next call.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-return
      state.busy = false;
      state.leaving = false;
      ownSteps = false;
      dropDeferred();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-return
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-return
    // A record that joined the pending list during the operation schedules the release now.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pending-behind
    if (releaseWanted) {
      releaseWanted = false;
      scheduleRelease();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-pending-behind
    // What waited for the gate to be idle runs now, outside every gate operation; it catches its own errors.
    runIdleCalls();
    if (firstError) {
      throw firstError.error;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-return
  };

  const defer = (what: DeferredWork): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-defer-check
    if (!state.busy) {
      return false;
    }
    // The last pass of a closing client covers a check or a pass a handler asks for.
    if (what === 'destroy') {
      state.leaving = true;
    } else if (state.closing || state.leaving || state.closed) {
      return true;
    } else if (passReads && params.readerRuns?.() === true) {
      // The source hides the page while the check of a pass reads it: that pass and its flush follow. A
      // source that does so in every read would otherwise ask for a pass in the read of each pass.
      return true;
    }
    deferred[what] = true;
    if (what === 'pass') {
      deferred.check = true;
    }
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-defer-check
  };

  const asOperation = (steps: () => void): void => {
    const run = (): void => {
      ownSteps = true;
      try {
        steps();
      } finally {
        ownSteps = false;
      }
    };
    if (state.busy) {
      const own = ownSteps;
      run();
      ownSteps = own;
      return;
    }
    runBusy(run);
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
  const enqueueOrRun = (operation: () => void, meta: Omit<QueuedCall, 'run'>): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-busy
    // The consent check and the steps of a write apply what they found at once, as part of the
    // operation they are; a call the consent source makes while the check reads it is applied so too,
    // unless older calls wait: it is the latest of them, so it runs behind them.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-own-steps
    const byReader = params.readerRuns?.() === true;
    const asked = state.busy && (!ownSteps || byReader);
    const waits = asked && (!ownSteps || state.queue.length > 0);
    // Once a handler called destroy, a call is ignored until destroy's own steps run. While those
    // steps close the client, only a denial and a reset still count.
    if (asked && (state.leaving || (state.closing && meta.kind !== 'reset' && meta.consent !== 'denied'))) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-own-steps
    if (waits) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-enqueue
      state.queue.push({ run: () => runNested(operation), ...meta });
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-enqueue
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-check-busy
    runBusy(operation);
  };
  const runQueued = (operation: () => void, consent?: TelemetryConsentState): void =>
    enqueueOrRun(operation, { kind: consent === undefined ? 'identify' : 'consent', consent });

  // Passes an identity change. A set identity stops before the next connector once delivery closes,
  // as a record does, and then stays held for the call that closed it: a denial or a reset drops it,
  // unknown keeps it for the next grant, another identity replaces it. A cleared identity carries no
  // identity and always reaches every connector.
  const passIdentity = (
    id: TelemetryUserId | undefined,
    deps: Pick<ConsentChangeDeps, 'dispatchIdentityChange'>,
  ): void => {
    let stopped = false;
    const stillOpen =
      id === undefined
        ? undefined
        : (): boolean => {
            stopped = !deliveryOpen();
            return !stopped;
          };
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-pass
    deps.dispatchIdentityChange(id, stillOpen);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-pass
    if (stopped && id !== undefined) {
      state.heldIdentity = { id };
      return;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-lower-marker
    lower(id);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-lower-marker
  };

  // A held or kept identity is passed only while delivery is open, as `deliveryOpen` decides for a
  // record; otherwise it stays held for the call that closed delivery.
  const passOrHold = (identity: { id: TelemetryUserId }, deps: Pick<ConsentChangeDeps, 'dispatchIdentityChange'>): void => {
    if (deliveryOpen()) {
      passIdentity(identity.id, deps);
    } else {
      state.heldIdentity = identity;
    }
  };

  // Asks the client for the consent write of an own `setConsent` call made after start, in a gate
  // that is not locked. A call before start is replaced by the read at start and is not written.
  const askConsentWrite = (
    next: TelemetryConsentState,
    deps: ConsentChangeDeps,
    origin: ConsentOrigin,
    askedByHandler: boolean,
    askedByReader: boolean | undefined,
  ): void => {
    if (origin === 'own' && !isLocked() && deps.isDispatchOpen()) {
      params.requestWrite?.({ kind: 'consent', state: next, askedByHandler, askedByReader });
    }
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1
  // @cpt-flow:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1
  // @cpt-state:cpt-frontx-telemetry-state-consent-gate-consent-state:p1
  const consentChange = (
    next: TelemetryConsentState,
    deps: ConsentChangeDeps,
    origin: ConsentOrigin,
    askedByHandler: boolean,
    askedByReader: boolean | undefined,
  ): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-destroyed
    if (gone(deps) || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-valid
    if (!isConsentState(next)) {
      deps.logger.logError('Telemetry: setConsent ignored, not a consent state', next);
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-valid
    // A grant or unknown waits for the end of the pause as the tab-set state: it is asked for as a
    // consent write, and the consent check that ends the pause finds it there. The identifier store
    // learns an own change was made, so it stays unsettled until the change is stored. A denial goes
    // on at once and in full.
    // An own change is a call of this tab made after start, in a locked gate too, which never stores it.
    const own = origin === 'own' && deps.isDispatchOpen();
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-paused
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-denial
    if (state.paused && next !== 'denied') {
      askConsentWrite(next, deps, origin, askedByHandler, askedByReader);
      if (own) {
        params.identifierStore?.consentState(effectiveState(), { origin: 'own', denial: false, fromGranted: false });
      }
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-denial
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-paused
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-update
    // Connectors that a pause told unknown count as having unknown before this call.
    const effectiveBefore = effectiveState();
    const before = state.toldUnknown ? 'unknown' : effectiveBefore;
    state.toldUnknown = false;
    setState(next);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-update
    // A change of the effective state to denied starts a new generation, which empties the pending
    // list, before the store is told, the write is asked for and any connector hears of it: set here,
    // set during a pause, asked for by a connector handler, or a missed denial the check applied.
    // A grant, unknown and a denial that leaves the effective state as it is start none, and so does
    // any denial in a client without application connectors, whose collector consent does not govern.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-new-generation
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-denied
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-granted-denied
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-denial
    if (params.applicationConnectors !== false && effectiveBefore !== 'denied' && effectiveState() === 'denied') {
      startGeneration();
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-denial
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-granted-denied
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-denied
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-new-generation
    // Told for every own call, a granted state set again included, and for every state read that
    // changes the effective state or is not granted, before any connector hears of a change; a
    // granted state read again tells nothing. With the state goes whether the call is a denial, a
    // change of the effective state to denied, so only then does the store make a new pair, whether
    // it is an own change, and whether it moved the effective state away from granted.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-tell-store
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-store-follows
    const told = effectiveState();
    const denial = effectiveBefore !== 'denied' && told === 'denied';
    if (origin === 'missed-denial' && told === 'denied') {
      params.identifierStore?.missedDenial();
    } else if (own || told !== effectiveBefore || told !== 'granted') {
      params.identifierStore?.consentState(told, {
        origin: own ? 'own' : 'read',
        denial,
        fromGranted: effectiveBefore === 'granted' && told !== 'granted',
      });
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-store-follows
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-tell-store
    // Every valid call of the application's own, made after start, is asked for as a consent write,
    // after the store has acted and before the comparison, so a call that leaves the effective state
    // the same is written too. A state read from the consent source is not written.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-write
    askConsentWrite(next, deps, origin, askedByHandler, askedByReader);
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-write
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-announce
    // Kept before any connector hears of the change, so a report a handler passes in meets it,
    // and before the comparison: a denial set before start can end after a pause at start told
    // connectors unknown, also in unknown, which passes nothing to them. With holding off, a change
    // from unknown to granted is kept too.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-denied-end
    noteDeniedEnd(effectiveBefore);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-denied-end
    // A locked gate stays denied, so a call there passes nothing to connectors.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-same
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-set-consent
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-locked
    const after = effectiveState();
    // With holding off a change to unknown empties the list, also when a pause told connectors unknown
    // before it, so the comparison below finds no change: a later grant passes none of those records.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-unknown-stop
    if (after === 'unknown' && !state.options.holdWhileUnknown) {
      state.hold = [];
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-unknown-stop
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
      // A handler that received the change asked for consent to end: the waiting change runs next
      // and drops the list and the held identity (denied) or keeps them (unknown).
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-consent-waiting
      if (grantEndWaiting()) {
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-identity-waiting
        return;
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-identity-waiting
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-consent-waiting
      // The held identity leaves the gate before it is passed; the pending records stay in the list.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-snapshot
      const identity = state.heldIdentity;
      state.heldIdentity = undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-snapshot
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-release-identity
      if (identity !== undefined) {
        passOrHold(identity, deps);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-release-identity
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-destroyed
      if (gone(deps)) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-destroyed
      // The connector may start its own sending after the consent change and the identity. No
      // record is passed inside this call: the release passes them in later tasks.
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-may-send
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-release
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-each-held
      releaseDeps = deps;
      scheduleRelease();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-each-held
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-set-consent:p1:inst-set-release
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
      // The pending list is already empty: the new generation emptied it.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-drop-held
      state.heldIdentity = undefined;
      state.keptIdentity = undefined;
      raise();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-drop-held
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-must-stop
      // A scheduled portion is cancelled; a running portion or pass ends at once through delivery open.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-release
      release.cancel();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-stop-release
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-check-denied
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-consent-state:p1:inst-cs-unknown-denied
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-denied
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-unknown
    else {
      // The release stops; the list stays pending, or is empty already when holding is off.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-unknown-stop
      release.cancel();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-unknown-stop
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-check-unknown
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-return
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-return
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-return
  };

  // Delivery open between connectors: dispatch asks after each record handler returns. Closed when a
  // queued call asks for a consent change that ends the grant or resets the identity, the reset an
  // identify of a different user implies included, or destroy was called from a handler of the running
  // operation. No denial, reset or pause is applied meanwhile: a call and a consent check wait for the
  // operation to end. Inside destroy's page-hide pass (`closing`) only a queued denial or reset closes
  // it. A destroyed client alone does not: a record a destroy hook made reaches every connector.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1
  const deliveryOpen = (closing = false): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1:inst-do-check-waiting
    const waiting = state.queue.some((call) => call.kind === 'reset' || call.consent === 'denied');
    if (waiting || (!closing && grantEndWaiting())) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1:inst-do-check-waiting
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1:inst-do-check-destroyed
    // A destroy called from a handler ends the operation; its last pass passes the rest.
    if (state.leaving) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1:inst-do-check-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1:inst-do-return
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-delivery-open:p1:inst-do-return
  };

  // Whether a release may run now: consent is effectively granted, the gate is not paused and no
  // consent write of this tab is outstanding.
  const releaseAllowed = (): boolean => effectiveState() === 'granted' && !state.paused && !outstanding();

  // Schedules a release when records are pending and the state allows one.
  const scheduleRelease = (): void => {
    if (state.closed || state.hold.length === 0 || !releaseAllowed()) {
      return;
    }
    release.schedule();
  };

  // One portion, run in the task the posted message arrives in. It never throws: an error from the
  // operation or from a queued call is logged, and the release goes on by its state.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-release:p1
  const runPortion = (): 'more' | 'done' => {
    const deps = releaseDeps;
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-closed
    if (deps === undefined || state.closed || gone(deps)) {
      return 'done';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-consent
    const readOk = params.checkConsent?.() ?? true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-consent
    // The check may have ended the client or the gate.
    if (state.closed || gone(deps)) {
      return 'done';
    }
    // A check that read nothing, failed or threw passes nothing; a failed read has paused the gate.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-state
    if (!readOk || !releaseAllowed()) {
      return 'done';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-state
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-busy
      runBusy(() => {
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-busy
        // Counts the records taken off the list: one of an older generation that is dropped counts too.
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-each
        for (let taken = 0; taken < PORTION_SIZE && state.hold.length > 0; taken += 1) {
          // Asked before each record, the first included: a call waiting since before the portion,
          // or one a handler made during the last record, ends the portion before it takes one more.
          if (state.closed || !deliveryOpen()) {
            break;
          }
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-take
          const item = state.hold.shift() as HeldItem;
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-take
          // A second guard: every new generation empties the list, so only the test hook places an
          // older record here.
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-skip-older
          if (item.generation !== currentGeneration()) {
            continue;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-skip-older
          // Each pending record is passed as it was when the gate received it.
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-pass
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-pass-held
          deps.dispatchRecord(item.copy, () => deliveryOpen());
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-consent-change:p1:inst-chg-pass-held
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-pass
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-stop-closed
          if (state.closed || !deliveryOpen()) {
            break;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-stop-closed
          // A check a handler asked for runs before the next record; the release then goes on by the state.
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-stop-check
          if (deferred.check || deferred.pass || deferred.destroy) {
            break;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-stop-check
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-each
      });
    } catch (error) {
      deps.logger.logError('Telemetry: a release portion failed inside the consent gate.', error);
    }
    // The gate is not busy again and a call a handler made has run.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-end
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-next
    const more = !state.closed && !gone(deps) && state.hold.length > 0 && releaseAllowed();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-next
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-end
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-return
    return more ? 'more' : 'done';
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-return
  };
  const release = createRelease({ run: runPortion });

  // The consent check of a page-hide pass. It does not wait for a write of this tab that is outstanding.
  const checkForPass = (): boolean => {
    passReads = true;
    try {
      if (outstanding()) {
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-write-outstanding
        return params.checkConsent?.({ waitForWrite: false }) ?? true;
        // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-write-outstanding
      }
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-check
      return params.checkConsent?.() ?? true;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-check
    } finally {
      passReads = false;
    }
  };

  // The page-hide pass, run in the page-hide handlers and once inside destroy.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1
  const pageHidePass = (deps: ConsentChangeDeps, options: { closing: boolean; readOk?: boolean }): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-check-closed
    if (state.closed || isLocked()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-check-closed
    // Inside destroy the client has already run its check (`readOk` says how it went); otherwise the
    // pass reads now, without waiting for a write of this tab that is outstanding.
    const readOk = options.closing ? (options.readOk ?? true) : checkForPass();
    // Inside destroy the client already counts as closing from before its check (`whileClosing`).
    const wasClosing = state.closing;
    state.closing = wasClosing || options.closing;
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-pass
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-check-read
      if (!readOk) {
        // The read failed, was incomplete or gave no result: nothing passes; the flush request still follows.
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-check-read
      // A pass inside a running gate operation, such as destroy called from a connector handler,
      // passes nothing while a reset or a consent change that ends the grant waits in the queue.
      const stopWaiting = grantEndWaiting() || state.queue.some((call) => call.kind === 'reset');
      if (effectiveState() === 'granted' && !state.paused && !stopWaiting) {
        runBusy(() => {
          for (let passed = 0; passed < HOLD_LIMIT + MFE_LIMIT && state.hold.length > 0; passed += 1) {
            if (state.closed || !deliveryOpen(options.closing)) {
              break;
            }
            const item = state.hold.shift() as HeldItem;
            // A record of an older generation is dropped, as step `inst-rel-skip-older` drops it.
            if (item.generation !== currentGeneration()) {
              continue;
            }
            deps.dispatchRecord(item.copy, () => deliveryOpen(options.closing));
            if (state.closed || !deliveryOpen(options.closing)) {
              break;
            }
          }
        });
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-pass
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-nothing
      else {
        // Consent is unknown or the gate is paused: nothing passes and the list stays as it is.
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-nothing
    } finally {
      state.closing = wasClosing;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-page-hide-pass:p1:inst-ph-return
  };

  const showPauseNotice = (): void => {
    lastPauseNotice = pageTime();
    params.inspector.notice(PAUSE_NOTICE);
  };

  // A failed read of the consent source, at start or on a consent check.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-pause:p1
  // @cpt-state:cpt-frontx-telemetry-state-consent-gate-pause:p1
  const pause = (deps: ConsentChangeDeps): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-check-closed
    if (state.closed || isLocked()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-again
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-again
    if (state.paused) {
      if (lastPauseNotice === undefined || pageTime() - lastPauseNotice >= PAUSE_NOTICE_INTERVAL_MS) {
        showPauseNotice();
      }
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-again
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-again
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-start
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-pause
    const before = effectiveState();
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-mark
    state.paused = true;
    state.pausedFrom = pageTime();
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-pause
    release.cancel();
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-pause
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-mark
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-tell-store
    params.identifierStore?.pause();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-tell-store
    // At start the start pass tells connectors unknown, so nothing is passed here; a pause that
    // starts while the state is denied tells connectors nothing.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-pass-unknown
    if (deps.isDispatchOpen() && before !== 'denied') {
      state.toldUnknown = true;
      runBusy(() => deps.dispatchConsentChange('unknown'));
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-pass-unknown
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-notice
    showPauseNotice();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-notice
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-pause
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-start
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-return
  };

  // The first successful read after a failure. The caller, the consent check, decides the state in
  // force and applies it after this call: this tab's own consent change that is not stored yet, when
  // the check keeps it, and otherwise the state read. The store is told that state, never a state
  // read that an own change replaces. An identity kept during the pause waits as the held identity
  // for the state in force, and is dropped when that state is a denial.
  const endPause = (inForce: TelemetryConsentState, read?: PauseEndRead): void => {
    if (state.closed || !state.paused) {
      return;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-keep-period
    if (state.pausedFrom !== undefined) {
      state.pauses.push({ from: state.pausedFrom, to: pageTime() });
      state.pausedFrom = undefined;
      if (state.pauses.length > PAUSE_LIMIT) {
        state.deniedEnd = state.pauses.shift()?.to;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-keep-period
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end
    state.paused = false;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end
    const effective = effectiveFor(inForce);
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end-store
    params.identifierStore?.endPause(effective, read);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end-store
    lastPauseNotice = undefined;
    if (state.keptIdentity !== undefined) {
      state.heldIdentity = effective === 'denied' ? undefined : state.keptIdentity;
      state.keptIdentity = undefined;
    }
    if (startedPaused) {
      startedPaused = false;
      if (params.hasRecordHandler && effective !== 'granted') {
        params.inspector.notice(startHint(effective, state.options.holdWhileUnknown));
      }
    }
  };

  const queuedOwnConsent = (): TelemetryConsentState | undefined =>
    state.queue.filter((call) => call.consent !== undefined).pop()?.consent;

  const discardQueued = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-discard-older
    state.queue = state.queue.filter(
      (call) => call.kind !== 'identify' && call.consent !== 'granted' && call.consent !== 'unknown',
    );
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-discard-older
  };

  const setConsent = (
    next: TelemetryConsentState,
    deps: ConsentChangeDeps,
    origin: ConsentOrigin = 'own',
    askedByHandler = false,
    askedByReader?: boolean,
  ): void => {
    const run = (): void => {
      // A call of this tab that waits when a state read is applied decides: the state read is skipped.
      // One a denial just learned discards waits no more.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-skip-read
      if (origin === 'source' && queuedOwnConsent() !== undefined) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-skip-read
      consentChange(next, deps, origin, askedByHandler, askedByReader);
    };
    // An invalid value asks for no state, so past the drain limit it never replaces the last real one.
    enqueueOrRun(run, {
      kind: 'consent',
      consent: isConsentState(next) ? next : undefined,
    });
  };

  // The identity kept during a pause, handled under the effective state after the pause ended.
  const settleHeldIdentity = (deps: ConsentChangeDeps): void => {
    if (gone(deps) || state.closed || state.paused) {
      return;
    }
    runBusy(() => {
      const held = state.heldIdentity;
      const effective = effectiveState();
      if (held === undefined) {
        return;
      }
      if (effective === 'granted') {
        state.heldIdentity = undefined;
        passOrHold(held, deps);
      } else if (effective === 'denied') {
        state.heldIdentity = undefined;
      }
    });
  };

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
    }
    noteDeniedEnd(before);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-give-gate
  };

  // Locks the gate at the read at start, when the source returned an incomplete snapshot. Nothing
  // reaches a connector here; the start pass that follows tells every connector denied once.
  const lock = (cause: ConsentLockCause): void => {
    lockedBy ??= cause;
  };

  // The one place an identity change is passed: a set identity lowers the re-grant marker,
  // a cleared one never does.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1
  const identityThroughGate = (id: TelemetryUserId, deps: IdentityDeps): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-closed
    if (gone(deps) || state.closed) {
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
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-paused
    if (state.paused) {
      state.keptIdentity = { id };
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-paused
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-read-state
    const effective = effectiveState();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-read-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-check-granted
    if (effective === 'granted') {
      // This identity replaces one still held; it too waits while delivery is closed.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-replace-held
      state.heldIdentity = undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-replace-held
      passOrHold({ id }, deps);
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

  // An identify of a user other than the known one is the application's own reset followed by the
  // identify. The known user is the stamp at the call, which every earlier call, queued or not, has
  // already moved; two identifiers are the same user only when they are strictly equal. A destroyed
  // client takes no reset from it.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-different-user:p1
  const identify = (id: TelemetryUserId, deps: IdentityDeps, askedByHandler = false, askedByReader?: boolean): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-read-known
    const known = deps.userInfo.current?.();
    const outdated = (): boolean => deps.userInfo.current !== undefined && deps.userInfo.current() !== id;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-read-known
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-check-same
    if (known === undefined || known === id || gone(deps) || state.closing || state.closed) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-not-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-shipped-stamp
      deps.userInfo.identify(id);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-through-gate:p1:inst-idg-shipped-stamp
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
      enqueueOrRun(() => identityThroughGate(id, deps), { kind: 'identify', outdated });
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-not-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-return-same
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-return-same
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-check-same
    // The inspector of the production build shows nothing.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-notice
    params.inspector.notice('identify was called with a user other than the identified one; it was taken as resetIdentity() followed by identify');
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-notice
    // At the call and never queued: a record built from here on carries `id`, never the earlier user.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-restamp
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-call
    deps.userInfo.clear();
    deps.userInfo.identify(id);
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-call
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-restamp
    // The reset, as the application's own `resetIdentity()`, and then the identify. Queued behind a
    // running operation they wait as two calls, so the reset closes delivery and counts as a reset at
    // the queue's limit; otherwise they run in one operation, so a call a connector handler makes
    // during the reset waits until both have run.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-queue
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-queue-rules
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-run
    const reset = (): void => identityReset(deps, 'own', askedByHandler, askedByReader);
    const identity = (): void => identityThroughGate(id, deps);
    if (state.busy) {
      enqueueOrRun(reset, { kind: 'reset' });
      enqueueOrRun(identity, { kind: 'identify', outdated });
    } else {
      runBusy(() => {
        reset();
        identity();
      });
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-different-user:p1:inst-du-run
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-queue-rules
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-queue
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-different-user:p1:inst-du-return
  };

  // A reset carries no identity, so after start the gate passes it whatever the consent state, also
  // during a pause; no consent state keeps a cleared identity back for a later grant. A locked gate
  // passes nothing.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1
  const identityReset = (
    deps: IdentityDeps,
    origin: ResetOrigin,
    askedByHandler: boolean,
    askedByReader: boolean | undefined,
  ): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-closed
    if (gone(deps) || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-closed
    // The marker of an own reset after start is made before anything changes, so a failure to make
    // it leaves the gate, the store and the held identity as they were.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-make-marker
    const writeReset = origin === 'own' && !isLocked() && params.requestWrite !== undefined;
    const marker = writeReset && deps.isDispatchOpen() ? newMarker() : undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-make-marker
    // In every consent state, during a pause, before start and in a locked gate: a record made
    // before the reset is never passed, with the next user's identity or without one.
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-reset
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-strip-held
    startGeneration();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-strip-held
    // An identity kept during a pause belongs to the user this reset ends: it never reaches a connector.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-drop-kept
    state.keptIdentity = undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-drop-kept
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-hold-cleared
    state.heldIdentity = undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-hold-cleared
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-reset
    // The store learns whether the reset is the application's own, which leaves it unsettled until
    // the reset is stored, also one called before start. Before start the store remembers the reset
    // and applies it at start, before it reads anything.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-replace-identifiers
    params.identifierStore?.resetIdentity(origin);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-replace-identifiers
    // The application's own reset is asked for as a consent write once the store has replaced the
    // pair; a reset another tab reports is not written. After start the write carries the marker made
    // above; before start the client only keeps one flag, and its one write makes the marker.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-reset-write
    if (writeReset) {
      params.requestWrite?.({ kind: 'reset', marker, askedByHandler, askedByReader });
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-identify-reset:p1:inst-idr-reset-write
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-announce
    // Connectors cannot have received a set identity before start, so nothing is passed for it, at
    // the call or at the start pass.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-before-start
    if (!deps.isDispatchOpen()) {
      state.keptIdentity = undefined;
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-before-start
    // Only the lock decides; the effective state and the pause make no difference.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-read-state
    const locked = isLocked();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-read-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-granted
    if (!locked) {
      // A cleared identity change has no `stillOpen`: it reaches every connector, inside the
      // operation that applies the reset.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-pass-cleared
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-cleared-call
      // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-reset
      passIdentity(undefined, deps);
      // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-reset
      // @cpt-end:cpt-frontx-telemetry-flow-consent-gate-connector-reads:p1:inst-cr-cleared-call
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-pass-cleared
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-denied
      // The held identity stays empty under unknown and denied alike, so a grant after the reset
      // passes no identity change; an identify a handler made meanwhile waits in the queue.
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-denied
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-unknown
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-nothing
      // A locked gate's connectors receive no identity change after the start pass.
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-nothing
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-check-unknown
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-identity-reset:p1:inst-rst-return
  };

  const resetIdentity = (
    deps: IdentityDeps,
    origin: ResetOrigin = 'own',
    askedByHandler = false,
    askedByReader?: boolean,
  ): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
    deps.userInfo.clear();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-operation-queue:p1:inst-q-run-stamp
    // The stamp of a user identified before another tab's reset was found is cleared with it, so an
    // identify that still waits is dropped: connectors would end on a user no record carries.
    if (origin === 'found') {
      state.queue = state.queue.filter((call) => call.kind !== 'identify');
    }
    enqueueOrRun(() => identityReset(deps, origin, askedByHandler, askedByReader), { kind: 'reset' });
  };

  // The start-time pass, run once at the start attach point right after dispatch opens. A
  // connector's consent handler may destroy the client, so the pass checks after each step that
  // calls connectors. Handler calls to setConsent / identify / resetIdentity are queued by runBusy.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1
  const startPass = (deps: IdentityDeps): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-closed
    if (gone(deps) || state.closed) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-closed
    // Until here every record was kept from connectors, whatever the consent state.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-keep-time
    if (!isLocked()) {
      keepDeniedEnd();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-keep-time
    releaseDeps = deps;
    runBusy(() => {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-read-state
      const read = effectiveState();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-read-state
      // A client whose read at start failed starts paused: unknown is the state below, and the
      // store's first mode and the start hint wait for the first successful read.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-paused
      const startsPaused = state.paused;
      const effective = startsPaused ? 'unknown' : read;
      if (startsPaused) {
        startedPaused = true;
        state.toldUnknown = true;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-paused
      // The store takes its first mode before any connector is called and before a plugin reads
      // either identifier.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-tell-store
      if (!startsPaused) {
        params.identifierStore?.start(effective, state.consent);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-tell-store
      // The channel a release posts on, opened by a client with application connectors whose gate is not locked.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-open-channel
      if (!isLocked() && params.hasRecordHandler !== false) {
        release.open();
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-open-channel
      // A locked gate shows no hint: the client's lock notice is its only notice about consent.
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-start-pass:p1:inst-sp-check-hint
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-hint
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-missing:p1:inst-ms-start-pass
      if (params.hasRecordHandler && effective !== 'granted' && !isLocked() && !startsPaused) {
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
      if (gone(deps)) {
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
          passOrHold(kept, deps);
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
      if (gone(deps)) {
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
    releaseDeps = undefined;
    releaseWanted = false;
    idleCalls = [];
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-drop-all
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-cancel-release
    release.cancel();
    release.close();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-destroy-drop:p1:inst-dd-cancel-release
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
    requestRelease: scheduleRelease,
    pageHidePass,
    // Each call runs as `runBusy` runs a queued call: one that throws does not stop the rest, and the
    // first error reaches the caller once the queue is empty.
    drainQueued: () => {
      let firstError: { error: unknown } | undefined;
      for (let ran = 0; state.queue.length > 0 && ran < QUEUE_DRAIN_LIMIT; ran += 1) {
        try {
          (state.queue.shift() as QueuedCall).run();
        } catch (error) {
          firstError ??= { error };
        }
      }
      // Past the limit, what the queue keeps past its limit runs once, so no denial or reset is lost.
      const kept = keepAtLimit(state.queue);
      state.queue = [];
      for (const call of kept) {
        try {
          call.run();
        } catch (error) {
          firstError ??= { error };
        }
      }
      if (firstError) {
        throw firstError.error;
      }
    },
    whileClosing: (run) => {
      const wasClosing = state.closing;
      state.closing = true;
      try {
        run();
      } finally {
        state.closing = wasClosing;
      }
    },
    whenIdle,
    pause,
    endPause,
    isPaused: () => state.paused,
    isClosing: () => state.closing,
    effectiveState,
    settleHeldIdentity,
    applyRules,
    runBusy,
    setConsent,
    queuedOwnConsent,
    discardQueued,
    asOperation,
    defer,
    takeSourceState,
    lock,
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
      busy: () => state.busy,
      releaseState: () => release.state(),
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-read
      deniedEnd: () => state.deniedEnd,
      madeWhileDropping,
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-denied-end:p1:inst-de-read
      lockCause: () => lockedBy,
      generation: currentGeneration,
    },
    testHooks: {
      setState,
      setPaused: (paused) => {
        state.paused = paused;
      },
      effectiveState,
      holdAdd: (copy, marked = false, generation = state.generation) => holdAdd(copy, marked, generation),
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
  dispatchRecord: (frozen: Readonly<TelemetryRecord>, stillOpen?: () => boolean) => void,
  logger: Pick<TelemetryLoggerService, 'logError'>,
  gate: ConsentGate,
  isDestroyed: () => boolean,
  /** The client's consent answer, for the stale check before a record on the immediate path. */
  staleCheck?: () => { lastCheckTime: () => number | undefined; writeOutstanding: () => boolean; check: () => boolean } | undefined,
): TelemetryContext['gateStage'] {
  const hasRecordHandler = connectors.some((connector) => !!connector.onRecord);
  // The generation the record was made in, its microfrontend mark and its declared-call mark travel
  // beside it, never as fields of it, so the frozen copy a connector receives carries none of them.
  const rules = (record: TelemetryRecord, generation: number, marked?: boolean, declared?: boolean): boolean => {
    // The stale check runs before the gate is marked busy: the record would pass at once under a
    // grant, and the last check is more than a second old, so the check runs first and the rules
    // then read the effective state again.
    // A check that read nothing, failed or threw keeps the record off the immediate path: a failed
    // read has paused the gate, which drops it, and otherwise it joins the pending list, which the
    // release passes only after a check that succeeds.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-stale-check
    let checkFailed = false;
    const answer = staleCheck?.();
    if (
      answer !== undefined &&
      !gate.accessor.busy() &&
      !gate.accessor.closed() &&
      !gate.isPaused() &&
      gate.effectiveState() === 'granted' &&
      gate.accessor.shellLimitSize() + gate.accessor.mfeLimitSize() === 0 &&
      !answer.writeOutstanding() &&
      pageTime() - (answer.lastCheckTime() ?? Number.NEGATIVE_INFINITY) > STALE_CHECK_MS
    ) {
      try {
        checkFailed = !answer.check();
      } catch (error) {
        logger.logError('Telemetry: the consent check before a record failed inside the consent gate.', error);
        checkFailed = true;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-apply-rules:p1:inst-rules-stale-check
    // Read before the stage marks the gate busy: the immediate path needs an idle gate and a check that succeeded.
    const busyOnArrival = gate.accessor.busy() || checkFailed;
    // Whether the rules kept the record, passed at once or held, or dropped it on arrival.
    let kept = false;
    gate.runBusy(() => {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-carry
      kept = gate.applyRules(record, { dispatchRecord, logger, isDestroyed }, generation, marked, busyOnArrival, declared);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-data-cap:p1:inst-cap-carry
    });
    return kept;
  };
  return (record, generation, marked = false, declared = false) =>
    passThroughRecord(record, (r, m) => rules(r, generation, m, declared), hasRecordHandler, marked);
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
