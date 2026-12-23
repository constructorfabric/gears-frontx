// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-start-read:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-write:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-failing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-reentry:p2
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-other-tab:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-markers:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-e2e:p1
// @cpt-dod:cpt-frontx-telemetry-dod-consent-source-backup-check:p1

// The client's consent answer: the markers it last applied, its baseline, the time of its last
// consent check and the read at start. It is built only for a client with application connectors
// whose gate was not locked when the client was created. It holds the write line and the unsaved
// changes, the consent check and the entry for a message from another tab.
import type { Inspector } from '../inspector/inspector';
import type { TabMessageKind } from '../sync/tabSync';
import type { TelemetryLoggerService } from '../utils/logger';
import { pageTime } from '../utils/pageTime';
import type { TelemetryConsentSnapshot, TelemetryConsentSource, TelemetryConsentWriter } from '../utils/types';
import { getLocalStorageKey } from '../utils/utils';
import { newMarker } from '../utils/marker';
import { isThenable, readConsentSource } from './consentSource';
import type { IdentifierStore } from '../managers/identifierStore';
import type { ConsentChangeDeps, ConsentGate, ConsentGateAccessor, ConsentWriteRequest } from './consentGate';
import type { TelemetryConsentState } from './types';

// The consent check runs this often while the page runs.
const BACKUP_INTERVAL_MS = 1000;

// The least time between two failure logs and notices of one streak of failed writes, on the page's monotonic clock.
const WRITE_FAILED_INTERVAL_MS = 60_000;

const WRITE_FAILED_NOTICE =
  'A consent change could not be stored through consent.consentWriter; it stays in effect in this tab and is stored again at a later successful consent check.';

const WRITER_PROMISE_NOTICE =
  'consent.consentWriter returned a promise: the writer must store the snapshot synchronously, so a write that returns a promise counts as failed.';

/** The two markers the client last took as applied. */
export type AppliedMarkers = { revocation: string; reset: string };

/** What a write did inside the lock: the markers it read and the snapshot it stored, or the failure. */
type StoredWrite = { kind: 'stored'; read: AppliedMarkers; stored: TelemetryConsentSnapshot };
// A write refused inside the lock: it would store a state that is not denied over another tab's denial.
type RefusedWrite = { kind: 'refused'; read: TelemetryConsentSnapshot };
type LockedWrite =
  | StoredWrite
  | RefusedWrite
  | { kind: 'read-failed' | 'lock-failed'; error: unknown; writerPromise?: boolean }
  // The writer threw or returned a promise after the read inside the lock gave these markers.
  | { kind: 'store-failed'; error: unknown; writerPromise?: boolean; read: AppliedMarkers };

/** What the read at start left: the gate locked, or start going on to its start pass. */
export type StartReadResult = 'locked' | 'continue';

/** How one consent check differs from the usual one; the backup check and the page-hide pass pass these. */
export type CheckOptions = {
  /** False for the check inside destroy and for the page-hide pass: they do not wait for an outstanding write. */
  waitForWrite?: boolean;
  /** True for the check destroy runs before its page-hide pass: it runs although the client is destroyed. */
  duringDestroy?: boolean;
};

export type ConsentAnswer = {
  /** Reads the source once at start and gives the gate its set state, the lock or the baseline. */
  readAtStart: () => StartReadResult;
  /** The applied markers, or undefined while there is no baseline. */
  appliedMarkers: () => AppliedMarkers | undefined;
  /** The time on the page's monotonic clock of the last consent check, or undefined before any. */
  lastCheckTime: () => number | undefined;
  /**
   * Adds one change of this tab to the end of the write line, superseding every earlier change of its
   * kind that is unsaved or has not started; the write runs in a later task.
   */
  requestWrite: (request: ConsentWriteRequest) => void;
  /**
   * The count of other tabs' revocation markers this tab has learned. `setConsent` reads it when it
   * is called, and its write carries it, so a call made before the tab read a denial counts as made
   * before it, however long it waited in the gate's queue.
   */
  learnedCount: () => number;
  /** Whether a consent write of this tab is outstanding: asked for and not yet finished. */
  writeOutstanding: () => boolean;
  /** The changes of this tab whose write has not succeeded, oldest first. */
  unsavedChanges: () => readonly ConsentWriteRequest[];
  /**
   * The consent check: one read of the source compared with the applied markers. Gives true when
   * a snapshot was read and applied, false when nothing was read (closed, locked, destroyed, waiting
   * for a write, no result) or the read failed or was incomplete.
   */
  check: (options?: CheckOptions) => boolean;
  /** Starts the backup check: a timer of 1000 ms and the two page listeners. Nothing in a locked gate. */
  startBackup: () => void;
  /** Stops the backup check's timer and removes both listeners. */
  stopBackup: () => void;
  /** The client's entry for a message from another tab, of either kind: it runs the consent check. */
  messageRead: () => void;
};

export function createConsentAnswer(params: {
  source: TelemetryConsentSource;
  writer: TelemetryConsentWriter;
  storagePrefix?: string;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  inspector: Pick<Inspector, 'notice'>;
  /** Tab sync's announce; it posts nothing for a change a connector handler asked for. */
  announce: (kind: TabMessageKind, askedByHandler: boolean) => void;
  gate: Pick<
    ConsentGate,
    | 'takeSourceState'
    | 'lock'
    | 'pause'
    | 'endPause'
    | 'isPaused'
    | 'effectiveState'
    | 'setConsent'
    | 'queuedOwnConsent'
    | 'settleHeldIdentity'
    | 'requestRelease'
  > & { accessor: Pick<ConsentGateAccessor, 'lockCause' | 'closed' | 'releaseState'> };
  /** Applies a reset the check found as a reset from another tab: not written and not announced. */
  resetFound: () => void;
  /**
   * The identifier store of a client with application connectors: it gets the current markers and
   * the settle of an own change. Absent in a client whose store does not follow consent.
   */
  identifierStore?: Pick<IdentifierStore, 'markers' | 'settle'>;
  /** Whether an own change of this tab waits outside the write line: a reset called before start. */
  ownPending?: () => boolean;
  /** What the gate's pause needs from the client; read when the read at start fails. */
  gateDeps: () => ConsentChangeDeps;
  isDestroyed: () => boolean;
}): ConsentAnswer {
  let applied: AppliedMarkers | undefined;
  let lastCheck: number | undefined;
  // The write line: the changes waiting for their turn, and whether one is running now.
  const line: ConsentWriteRequest[] = [];
  let running = false;
  // The write that holds the lock request now, from its request until it finished.
  let current: ConsentWriteRequest | undefined;
  let outstanding = 0;
  // The order in which the changes were asked for, so the check can tell those asked for while it applied from older ones.
  let requested = 0;
  const askedAt = new WeakMap<ConsentWriteRequest, number>();
  // Set when a check found a write outstanding and returned; the write that ends the wait runs it.
  let checkWaiting = false;
  // Set by a failed write that asked for a release: the check that release makes does not put the
  // unsaved change back on the line at once, or a write that keeps failing would loop through
  // releases and checks. The next check does.
  let skipRetryOnce = false;
  const unsaved: ConsentWriteRequest[] = [];
  // The changes a later own change of the same kind superseded: a failed one is not kept for another try.
  const superseded = new WeakSet<ConsentWriteRequest>();
  // Counts the revocation markers of other tabs this tab has learned, by a check or after a write's
  // lock; each change remembers the count it was asked under. A change asked before the tab learned
  // of another tab's denial never saw it, so its write stores nothing.
  let learnedDenials = 0;
  const askedUnder = new WeakMap<ConsentWriteRequest, number>();
  // A revocation marker read that differs from the applied one comes from another tab: this tab's
  // own changes of it are taken as applied as soon as they are stored.
  const learnRevocation = (read: AppliedMarkers): void => {
    if (applied !== undefined && read.revocation !== applied.revocation) {
      learnedDenials += 1;
    }
  };
  // The time of the last failure log and notice of the running streak of failed writes; undefined while none runs.
  let failNoticeAt: number | undefined;
  const lockName = getLocalStorageKey('consent', params.storagePrefix);

  // Whether an own change of this tab is still outstanding or unsaved: on the write line, the write
  // running now, an unsaved change, or a reset called before start that is not on the line yet.
  // The identifier store stays unsettled while one is.
  const ownOutstanding = (): boolean =>
    outstanding > 0 || current !== undefined || line.length > 0 || unsaved.length > 0 || params.ownPending?.() === true;

  // A write that could not read or store: logged with a development notice at the first failure of
  // a streak and then at most once a minute while it lasts, and the change stays unsaved for a later
  // try unless a later own change of its kind superseded it.
  const failWrite = (request: ConsentWriteRequest, error: unknown, writerPromise: boolean): void => {
    const now = pageTime();
    if (failNoticeAt === undefined || now - failNoticeAt >= WRITE_FAILED_INTERVAL_MS) {
      failNoticeAt = now;
      params.logger.logError('Telemetry: a consent change could not be stored.', error);
      params.inspector.notice(WRITE_FAILED_NOTICE);
      if (writerPromise) {
        params.inspector.notice(WRITER_PROMISE_NOTICE);
      }
    }
    if (!unsaved.includes(request) && !superseded.has(request)) {
      unsaved.push(request);
    }
  };

  // Set when a dropped change carried the marker obligation of an own denial it superseded before
  // that denial was written: the denial is then written in its place, see `replaceLostDenial`.
  let lostDenial = false;
  const noteDropped = (request: ConsentWriteRequest): void => {
    if (request.kind === 'consent' && request.revoke === true) {
      lostDenial = true;
    }
  };

  // Whether an own consent change asked for after the given point is live: unsaved, running or on the
  // line, and not superseded. A connector handler can ask for one while a missed reset or a missed
  // denial is applied; a state read before that call is then not applied over it.
  const ownAskedAfter = (asked: number): boolean =>
    [...unsaved, ...(current === undefined ? [] : [current]), ...line].some(
      (request) => request.kind === 'consent' && !superseded.has(request) && (askedAt.get(request) ?? 0) > asked,
    );

  // The state a write read, applied after the denial that write found. The denial's discard has
  // dropped every grant or unknown asked for before it, so an own consent change that is live here was
  // asked for after the read, by a connector handler, and stays in effect.
  const applyWriteState = (state: TelemetryConsentState): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-keep-later
    if (ownAskedAfter(0)) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-keep-later
    params.gate.setConsent(state, params.gateDeps(), 'source');
  };

  // An own denial that changed this tab's effective state always gets a revocation marker stored.
  // When a discard dropped the change that carried a superseded own denial's obligation, the tab
  // asks for an own denial write in its place, with a new revocation marker, and stays denied until
  // the user acts again. Returns whether it asked for one.
  const replaceLostDenial = (): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-denial
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-compare
    if (!lostDenial) {
      return false;
    }
    lostDenial = false;
    if (params.isDestroyed()) {
      return false;
    }
    params.gate.setConsent('denied', params.gateDeps(), 'own');
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-compare
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-denial
  };

  // An unsaved change the check drops: a missed denial discards an unsaved grant or unknown.
  const discardUnsaved = (drop: (request: ConsentWriteRequest) => boolean): void => {
    for (let index = unsaved.length - 1; index >= 0; index -= 1) {
      const request = unsaved[index] as ConsentWriteRequest;
      if (drop(request)) {
        noteDropped(request);
        unsaved.splice(index, 1);
      }
    }
  };

  // Puts every unsaved change back on the write line, ahead of any write asked for later, oldest
  // first. A change that is queued or running now is not put twice.
  const rewriteUnsaved = (): void => {
    const waiting = unsaved.filter((request) => request !== current && !line.includes(request));
    if (waiting.length === 0 || params.isDestroyed()) {
      return;
    }
    line.unshift(...waiting);
    outstanding += waiting.length;
    pump();
  };

  // Builds the snapshot a write stores from the one it read inside the lock.
  const buildNext = (request: ConsentWriteRequest, read: TelemetryConsentSnapshot): TelemetryConsentSnapshot =>
    request.kind === 'consent'
      ? {
          state: request.state,
          reset: read.reset,
          // A new revocation marker only when going into denied from a stored state that is not denied,
          // or for a change that superseded an unwritten denial of this tab, over such a state.
          revocation:
            (request.state === 'denied' || request.revoke === true) && read.state !== 'denied' ? newMarker() : read.revocation,
        }
      : { state: read.state, revocation: read.revocation, reset: request.marker ?? newMarker() };

  // Another tab's denial wins over a write of this tab: a state that is not denied is not stored when
  // the stored revocation marker differs from the one this tab applied, whatever state is stored, or
  // when the tab learned another tab's revocation marker after the change was asked for.
  const overOtherDenial = (request: ConsentWriteRequest, read: TelemetryConsentSnapshot): boolean =>
    request.kind === 'consent' &&
    request.state !== 'denied' &&
    applied !== undefined &&
    (read.revocation !== applied.revocation || (askedUnder.get(request) ?? learnedDenials) !== learnedDenials);

  // A reset marker that differs from the applied one: this tab missed a reset. Applied once, as a
  // reset from another tab, through the gate's identity reset; it is not written or announced. An
  // unsaved or outstanding reset of this tab is kept and still written, so its marker reaches the
  // other tabs: only a later own reset supersedes an own reset.
  const applyMissedReset = (read: AppliedMarkers): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-reset
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-reset
    if (applied !== undefined && read.reset !== applied.reset) {
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-own-pair
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-new-pair
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-record
      params.resetFound();
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-record
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-new-pair
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-own-pair
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-reset
      // The store takes the reset marker read as current once the reset made its new pair, so a gate
      // call that throws moves neither; the new pair is written at the handover of both markers.
      params.identifierStore?.markers({ reset: read.reset }, ownOutstanding());
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-reset
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-reset
  };

  // A revocation marker that differs from the applied one while the effective state is not
  // denied: this tab missed a denial and applies it, whatever state was read. An unsaved grant or
  // unknown of this tab is discarded. Returns whether it applied one.
  const applyMissedDenial = (read: AppliedMarkers): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-revocation
    if (applied === undefined || read.revocation === applied.revocation) {
      return false;
    }
    // Already denied: no new pair, but the store takes the revocation marker read before the state
    // read is applied, so a grant read next takes up no pair recorded under the earlier marker.
    if (params.gate.effectiveState() === 'denied') {
      params.identifierStore?.markers({ revocation: read.revocation }, ownOutstanding());
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-revocation
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-denial
    discardUnsaved((request) => request.kind === 'consent' && request.state !== 'denied');
    params.gate.setConsent('denied', params.gateDeps(), 'missed-denial');
    // The store takes the revocation marker read as current once the denial made its new pair, so a
    // gate call that throws moves neither.
    params.identifierStore?.markers({ revocation: read.revocation }, ownOutstanding());
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-denial
  };

  // A missed denial a check or a write applied: every own consent change that is not a denial and
  // was called before the tab learned of that denial is discarded, whether it is unsaved, waits on
  // the line, or is the write that waits for its lock now, which then stores nothing. None of them
  // saw the denial. The counter was raised before the denial was applied, so a change a handler
  // calls while it is applied is kept, on every path. A discarded change that carried a superseded
  // own denial's marker obligation is noted: that denial is written in its place, since the denial
  // found makes absent only the pairs from before it, not those made between it and the own denial.
  // The write running now is not dropped here: what happens to it is decided at its outcome.
  const discardAfterDenial = (): void => {
    const drop = (request: ConsentWriteRequest | undefined): request is ConsentWriteRequest =>
      request?.kind === 'consent' &&
      request.state !== 'denied' &&
      (askedUnder.get(request) ?? learnedDenials) < learnedDenials;
    if (drop(current)) {
      superseded.add(current);
    }
    for (let index = line.length - 1; index >= 0; index -= 1) {
      const queued = line[index];
      if (drop(queued)) {
        superseded.add(queued);
        noteDropped(queued);
        line.splice(index, 1);
        outstanding -= 1;
      }
    }
    discardUnsaved(drop);
  };

  // The steps after the lock for a write that stored its change. The lock is released already.
  const afterStored = (request: ConsentWriteRequest, outcome: StoredWrite): void => {
    const index = unsaved.indexOf(request);
    if (index >= 0) {
      unsaved.splice(index, 1);
    }
    failNoticeAt = undefined;
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-destroyed
    if (params.isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-baseline
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-write-baseline
    if (applied === undefined) {
      applied = outcome.read;
      params.identifierStore?.markers(outcome.read, ownOutstanding());
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-write-baseline
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-baseline
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-compare
    else {
      // A write of either kind applies a reset it found: a user identified in this tab after its own
      // reset call must not survive another tab's later reset. A reset write then keeps the marker
      // it stored as the applied one.
      applyMissedReset(outcome.read);
      // Another tab's denial wins: the tab applies it and discards its own older changes, then the
      // state this write stored, which a reset write read from the other tab; a consent write that
      // is not a denial never gets here with a changed marker, as it is refused inside the lock.
      learnRevocation(outcome.read);
      // A discard that dropped a superseded own denial's obligation writes that denial instead.
      if (applyMissedDenial(outcome.read)) {
        discardAfterDenial();
        if (!replaceLostDenial()) {
          applyWriteState(outcome.stored.state);
        }
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-compare
    // The store settles under the markers this write stored when no own change is left; otherwise
    // it only takes them as current.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-take
    applied = { revocation: outcome.stored.revocation, reset: outcome.stored.reset };
    if (ownOutstanding()) {
      params.identifierStore?.markers(applied, true);
    } else {
      params.identifierStore?.settle(applied);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-take
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-announce
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-announce
    params.announce(request.kind, request.askedByHandler);
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-announce
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-announce
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-announce
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-announce
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-run-check
    runWaitingCheck();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-run-check
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-schedule
    if (!params.isDestroyed()) {
      params.gate.requestRelease();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-schedule
  };

  // A write whose writer threw or returned a promise after its read inside the lock: what it read is
  // applied as the stored path applies it, a missed reset and a missed denial with the discard of the
  // own changes asked before it, and the markers read are taken as applied; the state it tried to
  // store is not applied. The failed change itself is not kept when the denial's discard drops it; a
  // failed own reset is always kept for another try.
  const applyFailedWriteRead = (request: ConsentWriteRequest, read: AppliedMarkers): void => {
    // The failed change itself stays unsaved unless a later own change superseded it or the
    // denial's discard dropped it, so it counts as outstanding for the store.
    const stillOwn = (): boolean => ownOutstanding() || !superseded.has(request);
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
    if (applied === undefined) {
      applied = read;
      params.identifierStore?.markers(read, stillOwn());
      return;
    }
    applyMissedReset(read);
    learnRevocation(read);
    if (applyMissedDenial(read)) {
      discardAfterDenial();
    }
    const droppedByDenial =
      request.kind === 'consent' &&
      request.state !== 'denied' &&
      (askedUnder.get(request) ?? learnedDenials) < learnedDenials;
    if (droppedByDenial) {
      superseded.add(request);
      noteDropped(request);
    }
    // A dropped change that carried a superseded own denial's obligation: that denial is written instead.
    replaceLostDenial();
    applied = read;
    params.identifierStore?.markers(read, stillOwn());
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
  };

  // The steps after the lock for a write that could not read or store, or whose lock request
  // failed. The lock is released already. The destroyed client shows nothing and keeps nothing.
  const afterFailed = (
    request: ConsentWriteRequest,
    error: unknown,
    writerPromise: boolean,
    read?: AppliedMarkers,
  ): void => {
    if (params.isDestroyed()) {
      return;
    }
    if (read !== undefined) {
      applyFailedWriteRead(request, read);
    }
    failWrite(request, error, writerPromise);
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-run-check
    runWaitingCheck();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-run-check
    if (params.isDestroyed()) {
      return;
    }
    params.gate.requestRelease();
    skipRetryOnce = params.gate.accessor.releaseState() !== 'idle';
  };

  // The steps after the lock for a write refused over another tab's denial. Nothing was stored, so
  // nothing is announced; the change is dropped, and the tab applies the reset and the denial it
  // missed and then the state read, as the consent check does, and takes the markers read as applied.
  const afterRefused = (request: ConsentWriteRequest, outcome: RefusedWrite): void => {
    const index = unsaved.indexOf(request);
    if (index >= 0) {
      unsaved.splice(index, 1);
    }
    if (params.isDestroyed()) {
      return;
    }
    const read: AppliedMarkers = { revocation: outcome.read.revocation, reset: outcome.read.reset };
    // The refused change is dropped: if it carried a superseded own denial's obligation, that
    // denial is written in its place and the tab stays denied.
    noteDropped(request);
    applyMissedReset(read);
    learnRevocation(read);
    // The tab applies the denial it missed and then the state read, as the consent check does.
    if (applyMissedDenial(read)) {
      discardAfterDenial();
      if (!replaceLostDenial()) {
        applyWriteState(outcome.read.state);
      }
    }
    replaceLostDenial();
    // The store takes the markers read; with no own change left it settles under them, which is how
    // a store whose last own changes were discarded for another tab's denial settles.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
    applied = read;
    params.identifierStore?.markers(read, ownOutstanding());
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
    runWaitingCheck();
  };

  // The work inside the lock: read, build, store, and nothing else. It makes no network call, runs
  // no connector handler and applies nothing; it returns what happened, and the steps after the
  // lock act on that once the lock is released.
  const insideLock = (request: ConsentWriteRequest): LockedWrite => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-read
    // A write after destroy still reads: the read skips its destroyed step.
    const read = readConsentSource(params.source, { isDestroyed: () => false });
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-read
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-read-failed
    if (read?.kind !== 'snapshot') {
      return {
        kind: 'read-failed',
        error: new Error(read?.kind === 'incomplete' ? 'the consent source returned an incomplete snapshot' : 'the consent source could not be read'),
      };
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-read-failed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
    if (overOtherDenial(request, read.snapshot)) {
      return { kind: 'refused', read: read.snapshot };
    }
    const next = buildNext(request, read.snapshot);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store
    let returned: unknown;
    try {
      returned = params.writer(next);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
    } catch (error) {
      return { kind: 'store-failed', error, read: { revocation: read.snapshot.revocation, reset: read.snapshot.reset } };
    }
    // The writer stores synchronously: one that returns a promise counts as failed, and the
    // promise's rejection is handled so nothing is left unhandled.
    if (isThenable(returned)) {
      try {
        returned.then(undefined, () => undefined);
      } catch {
        // A thenable whose `then` throws has no rejection to handle.
      }
      return {
        kind: 'store-failed',
        error: new Error('consent.consentWriter returned a promise; it must store synchronously'),
        writerPromise: true,
        read: { revocation: read.snapshot.revocation, reset: read.snapshot.reset },
      };
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
    return { kind: 'stored', read: { revocation: read.snapshot.revocation, reset: read.snapshot.reset }, stored: next };
  };

  // One write, from its lock request to the end of the steps after the lock. The lock is held only
  // while `insideLock` runs; the steps after it run once the lock request has settled, in the
  // continuation of its promise. The next write on the line requests its lock after them.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-write:p1
  const startWrite = (request: ConsentWriteRequest): void => {
    current = request;
    const afterLock = (outcome: LockedWrite): void => {
      try {
        // The lock was released when the callback returned.
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-release
        current = undefined;
        outstanding -= 1;
        // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-release
        if (outcome.kind === 'stored') {
          afterStored(request, outcome);
        } else if (outcome.kind === 'refused') {
          afterRefused(request, outcome);
        } else {
          afterFailed(
            request,
            outcome.error,
            outcome.writerPromise === true,
            outcome.kind === 'store-failed' ? outcome.read : undefined,
          );
        }
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-return
        return;
        // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-return
      } finally {
        running = false;
        pump();
      }
    };
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-lock
    try {
      void navigator.locks
        .request(lockName, { mode: 'exclusive' }, (): LockedWrite => insideLock(request))
        .then(afterLock, (error: unknown) => afterLock({ kind: 'lock-failed', error }))
        .then(undefined, (error: unknown) => params.logger.logError('Telemetry: a step after a consent write failed.', error));
    } catch (error) {
      afterLock({ kind: 'lock-failed', error });
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-lock
  };

  // A consent check that found a write outstanding runs once no write is left outstanding.
  const runWaitingCheck = (): void => {
    if (checkWaiting && outstanding === 0) {
      checkWaiting = false;
      check();
    }
  };

  // Starts the first write of the line when none is running.
  const pump = (): void => {
    if (running) {
      return;
    }
    const next = line.shift();
    if (next === undefined) {
      return;
    }
    running = true;
    startWrite(next);
  };

  // A later own change supersedes every earlier own change of its kind that is unsaved, or on the
  // line and not yet started: none of them is written. A write that has started runs to its end, and
  // if it fails it is not kept for another try. A consent change that supersedes an unwritten
  // denial carries its new revocation marker, so the other tabs still find the denial.
  const supersede = (request: ConsentWriteRequest): ConsentWriteRequest => {
    let revoke = false;
    // Whether a change this one replaces unwritten was the application's own: then this one is announced.
    let announce = false;
    const mark = (earlier: ConsentWriteRequest | undefined, removed: boolean): boolean => {
      if (earlier?.kind !== request.kind) {
        return false;
      }
      if (earlier.kind === 'consent' && (earlier.state === 'denied' || earlier.revoke === true)) {
        revoke = true;
      }
      if (removed && !earlier.askedByHandler) {
        announce = true;
      }
      superseded.add(earlier);
      return true;
    };
    // The running write is not stopped; marked, it is not kept for another try when it fails.
    mark(current, false);
    for (let index = line.length - 1; index >= 0; index -= 1) {
      if (mark(line[index], true)) {
        line.splice(index, 1);
        outstanding -= 1;
      }
    }
    for (let index = unsaved.length - 1; index >= 0; index -= 1) {
      if (mark(unsaved[index], true)) {
        unsaved.splice(index, 1);
      }
    }
    let result = request;
    if (revoke && result.kind === 'consent' && result.state !== 'denied') {
      result = { ...result, revoke: true };
    }
    if (announce && result.askedByHandler) {
      result = { ...result, askedByHandler: false };
    }
    return result;
  };

  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-queue
  const requestWrite = (asked: ConsentWriteRequest): void => {
    const request = supersede(asked);
    requested += 1;
    askedAt.set(request, requested);
    askedUnder.set(request, (request.kind === 'consent' ? request.askedUnder : undefined) ?? learnedDenials);
    outstanding += 1;
    line.push(request);
    pump();
  };
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-queue

  // The read at start, after the channel open and before the consent start pass. Nothing reaches a
  // connector, the identifier store or tab sync here, and nothing is written or announced. A throw
  // from the gate reaches the caller of `start()`; the read itself never throws.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-start-read:p1
  const readAtStart = (): StartReadResult => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-read
    const result = readConsentSource(params.source, { isDestroyed: params.isDestroyed });
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-read
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-destroyed
    if (result === undefined) {
      return 'continue';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-note-time
    lastCheck = pageTime();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-note-time
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-check-no-markers
    if (result.kind === 'incomplete') {
      // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-locked-at-start
      params.gate.lock('incomplete-snapshot');
      // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-locked-at-start
      return 'locked';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-check-no-markers
    // A failed read starts the client paused: no baseline until the first successful read.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-check-failed
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-no-baseline
    if (result.kind === 'failed') {
      params.gate.pause(params.gateDeps());
      return 'continue';
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-no-baseline
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-check-failed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-give-gate
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-read
    params.gate.takeSourceState(result.snapshot.state);
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-read
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-give-gate
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-baseline
    applied = { revocation: result.snapshot.revocation, reset: result.snapshot.reset };
    params.identifierStore?.markers(applied, ownOutstanding());
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-baseline
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-return
    return 'continue';
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-return
  };

  // The consent check: one read of the source and the comparison of its markers with the applied
  // markers. It applies a missed reset, a missed denial and then the state read, takes the markers
  // read as applied and never writes or announces what it applies. It never throws for a failed
  // read; a throw from the gate reaches the caller.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-check:p1
  function check(options: CheckOptions = {}): boolean {
    const deps = params.gateDeps();
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-closed
    if (
      params.gate.accessor.lockCause() !== undefined ||
      params.gate.accessor.closed() ||
      (params.isDestroyed() && options.duringDestroy !== true)
    ) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-wait-write
    if (options.waitForWrite !== false && outstanding > 0) {
      checkWaiting = true;
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-wait-write
    checkWaiting = false;
    const skipRetry = skipRetryOnce;
    skipRetryOnce = false;
    // An own consent call a connector handler made before this check waits in the gate's queue, not
    // on the write line, and what this check applies runs after that call. Noted before the read: a
    // call the source itself makes while it runs is older than the state read, which is applied after it.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-note-queued
    let queuedOwn = params.gate.queuedOwnConsent();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-note-queued
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-read
    const result = readConsentSource(params.source, {
      isDestroyed: options.duringDestroy === true ? () => false : params.isDestroyed,
    });
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-read
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-note-time
    lastCheck = pageTime();
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-note-time
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-destroyed
    if (result === undefined) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-failed
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-no-baseline-again
    if (result.kind !== 'snapshot') {
      params.gate.pause(deps);
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-no-baseline-again
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-failed
    const read = result.snapshot;
    // What a consent call the source made while it ran asked for is older than the read: the read is applied after it.
    const askedBeforeRead = requested;
    const markers: AppliedMarkers = { revocation: read.revocation, reset: read.reset };
    const before = applied;
    const unchanged = before === undefined || (before.revocation === markers.revocation && before.reset === markers.reset);
    // The state of this tab's own consent change that is not stored yet, or undefined when there is
    // none. It is a change waiting in the gate's queue, which is later than every other and supersedes
    // them when it runs, an unsaved change, or one in flight: a change a connector handler asked for
    // while this check applied a reset or a denial, and, in a check that did not wait for an
    // outstanding write, every one still outstanding. At most one of the last two is live, as a later
    // one supersedes it; a change superseded, or discarded for another tab's denial, is no change of
    // this tab.
    const ownState = (): TelemetryConsentState | undefined => {
      if (queuedOwn !== undefined) {
        return queuedOwn;
      }
      const inFlight = [...(current === undefined ? [] : [current]), ...line].filter(
        (request) => options.waitForWrite === false || (askedAt.get(request) ?? 0) > askedBeforeRead,
      );
      for (const request of [...unsaved, ...inFlight]) {
        if (request.kind === 'consent' && !superseded.has(request)) {
          return request.state;
        }
      }
      return undefined;
    };
    // The first successful read after a pause ends it. The gate and the identifier store are told the
    // state the steps below leave in force, never a state read that this tab's own change replaces.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-end-pause
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-end
    const wasPaused = params.gate.isPaused();
    if (wasPaused) {
      const own = ownState();
      const inForce = own !== undefined && (unchanged || own === 'denied') ? own : read.state;
      params.gate.endPause(inForce, { answer: read.state, markers });
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-end
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-end-pause
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-first-baseline
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-first-baseline
    if (before === undefined) {
      applied = markers;
      params.identifierStore?.markers(markers, ownOutstanding());
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-first-baseline
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-first-baseline
    else {
      applyMissedReset(markers);
      learnRevocation(markers);
      if (applyMissedDenial(markers)) {
        discardAfterDenial();
      }
      // A dropped change that carried a superseded own denial's obligation: that denial is written
      // instead, and as an own denial, on the line or waiting in the gate's queue, it keeps the tab
      // denied below.
      if (replaceLostDenial()) {
        queuedOwn = params.gate.queuedOwnConsent();
      }
    }
    // The state read is applied last. A consent change of this tab that is unsaved or waits in the
    // gate's queue, with unchanged markers, or such a denial, is kept and replaces the state read; an
    // unsaved one is written again ahead of later writes. So is a change of any state a connector
    // handler asked for while this check applied a reset or a denial: it is later than the read. A reset of this tab that is unsaved or
    // outstanding hides no state: with only resets waiting the state read is applied, and an unsaved
    // reset is written again.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-state
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-message
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end-apply
    const kept = ownState();
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-keep-unsaved
    if (kept !== undefined && unchanged) {
      // A grant or unknown set during the pause takes effect now.
      if (wasPaused) {
        params.gate.setConsent(kept, deps, 'source');
      }
      if (!skipRetry) {
        rewriteUnsaved();
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-keep-unsaved
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-keep-unsaved-denial
    else if (kept === 'denied' || ownAskedAfter(askedBeforeRead)) {
      if (!skipRetry) {
        rewriteUnsaved();
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-keep-unsaved-denial
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-read
    else {
      params.gate.setConsent(read.state, deps, 'source');
      if (unchanged && unsaved.length > 0 && !skipRetry) {
        rewriteUnsaved();
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-read
    // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end-apply
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-message
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-state
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-pause-identity
    if (wasPaused) {
      params.gate.settleHeldIdentity(deps);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-pause-identity
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-take-markers
    applied = markers;
    params.identifierStore?.markers(markers, ownOutstanding());
    // Records a portion left pending after a check that failed or threw are released once a check
    // succeeds; the gate schedules nothing unless records are pending, consent is effectively granted,
    // the gate is not paused and no write of this tab is outstanding.
    if (!params.isDestroyed()) {
      params.gate.requestRelease();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-take-markers
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-return
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-return
  }

  // The client's entry for a message from another tab, of either kind: the kind makes no
  // difference, the message sets no state and resets no identity by itself, and it only makes the
  // tab run the consent check. Tab sync's receipt check already returns for a destroyed client.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-message-read:p1
  const messageRead = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-read
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-apply
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-read
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-read-source
    check();
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-read-source
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-read
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-apply
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-read
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-destroyed
    if (params.isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-destroyed
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-return
    // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-return
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-message-read:p1:inst-mr-return
  };

  // The backup check's timer and listeners; undefined while it is not running.
  let backup: { timer: ReturnType<typeof setInterval>; onVisibility: () => void; onPageShow: () => void } | undefined;

  // One run of the consent check for the backup check; a throw from the gate is logged and ends nothing.
  const backupRun = (): void => {
    try {
      check();
    } catch (error) {
      params.logger.logError('Telemetry: the backup consent check failed.', error);
    }
  };

  // The backup check: the consent check once a second while the page runs, and when it runs again.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-backup-check:p1
  const startBackup = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-check-locked
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-write
    if (backup !== undefined || params.gate.accessor.lockCause() !== undefined || params.isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-no-write
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-check-locked
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-start
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-tick
    const timer = setInterval(backupRun, BACKUP_INTERVAL_MS);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-tick
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-start
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-resume
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        backupRun();
      }
    };
    const onPageShow = (): void => backupRun();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-resume
    backup = { timer, onVisibility, onPageShow };
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-return
  };

  const stopBackup = (): void => {
    if (backup === undefined) {
      return;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-stop
    clearInterval(backup.timer);
    document.removeEventListener('visibilitychange', backup.onVisibility);
    window.removeEventListener('pageshow', backup.onPageShow);
    backup = undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-backup-check:p1:inst-bk-stop
  };

  return {
    check,
    startBackup,
    stopBackup,
    messageRead,
    readAtStart,
    appliedMarkers: () => applied,
    lastCheckTime: () => lastCheck,
    requestWrite,
    learnedCount: () => learnedDenials,
    writeOutstanding: () => outstanding > 0,
    unsavedChanges: () => [...unsaved],
  };
}
