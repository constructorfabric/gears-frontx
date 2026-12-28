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

/**
 * What a write did inside the lock: the snapshot it read and the one it stored, or the failure.
 * `unchanged` is set when the stored answer held the change already: the writer was not called.
 */
type StoredWrite = { kind: 'stored'; read: TelemetryConsentSnapshot; stored: TelemetryConsentSnapshot; unchanged?: true };
// A write refused inside the lock: it would store a state that is not denied over another tab's denial.
type RefusedWrite = { kind: 'refused'; read: TelemetryConsentSnapshot };
type LockedWrite =
  | StoredWrite
  | RefusedWrite
  | { kind: 'read-failed' | 'lock-failed'; error: unknown; writerPromise?: boolean }
  // The writer threw or returned a promise after the read inside the lock gave this snapshot.
  | { kind: 'store-failed'; error: unknown; writerPromise?: boolean; read: TelemetryConsentSnapshot };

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
   * The count of other tabs' revocation markers this tab has learned. `setConsent` compares it before
   * and after its stale check: a grant or unknown whose own check learned of a denial is refused.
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
  /** Runs the check a connector handler asked for, once the gate operation has ended; it never throws. */
  runDeferredCheck: () => void;
  /** Whether the consent source or the consent writer runs now. */
  readerRuns: () => boolean;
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
    | 'discardQueued'
    | 'asOperation'
    | 'defer'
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
  // The changes the stored answer holds, whose steps after the lock may still have to run. A change
  // that supersedes one of them carries no new revocation marker for it.
  const held = new WeakSet<ConsentWriteRequest>();
  // Counts the revocation markers of other tabs this tab has learned, by a check or after a write's
  // lock; each change remembers the count it was asked under. A change asked before the tab learned
  // of another tab's denial never saw it, so its write stores nothing.
  let learnedDenials = 0;
  const askedUnder = new WeakMap<ConsentWriteRequest, number>();
  // The revocation markers this tab knows as denials: the ones it made, and the ones of other tabs it
  // learned. The marker it took as its baseline is not one of them. An own denial over a stored denial
  // makes a marker only over a marker not in here, so tabs that repeat each other's denial, or a
  // subscriber that repeats this tab's, make at most one marker for each baseline and come to rest.
  const knownDenials = new Set<string>();
  // The changes the consent source or the consent writer asked for while it ran.
  const askedByReader = new WeakSet<ConsentWriteRequest>();
  const newDenialMarker = (): string => {
    const marker = newMarker();
    knownDenials.add(marker);
    return marker;
  };
  // The tab learns another tab's denial: a grant, an unknown or an identify that waits in the gate's
  // queue never saw it and is dropped there. Done before the denial is applied, so a change a
  // connector handler asks for on hearing the denial is kept.
  const learnDenial = (): void => {
    learnedDenials += 1;
    params.gate.discardQueued();
  };
  // The time of the last failure log and notice of the running streak of failed writes; undefined while none runs.
  let failNoticeAt: number | undefined;
  const lockName = getLocalStorageKey('consent', params.storagePrefix);
  // How many calls into the consent source or the consent writer run now.
  let readerDepth = 0;
  const readSource = (deps: { isDestroyed: () => boolean }) => {
    readerDepth += 1;
    try {
      return readConsentSource(params.source, deps);
    } finally {
      readerDepth -= 1;
    }
  };
  const callWriter = (next: TelemetryConsentSnapshot): unknown => {
    readerDepth += 1;
    try {
      return params.writer(next);
    } finally {
      readerDepth -= 1;
    }
  };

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

  // The state a write read, applied after the denial that write found. A change a connector handler
  // asked for on hearing the denial waits in the gate's queue and stays in effect: the gate skips the
  // state read for it.
  const applyWriteState = (state: TelemetryConsentState): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-keep-later
    params.gate.setConsent(state, params.gateDeps(), 'source');
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-keep-later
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

  // Whether an own denial over a stored denial makes a revocation marker, so that another tab drops a
  // grant or unknown it could not store yet. Only a denial asked outside the source and the writer,
  // over the marker this tab has applied and does not know as a denial. A marker that differs from
  // the applied one is another tab's later denial, which this tab learns from the same write.
  const renewsDenial = (request: ConsentWriteRequest, read: TelemetryConsentSnapshot): boolean =>
    request.kind === 'consent' &&
    request.state === 'denied' &&
    read.state === 'denied' &&
    !askedByReader.has(request) &&
    applied !== undefined &&
    read.revocation === applied.revocation &&
    !knownDenials.has(read.revocation);

  // Builds the snapshot a write stores from the one it read inside the lock.
  const buildNext = (request: ConsentWriteRequest, read: TelemetryConsentSnapshot): TelemetryConsentSnapshot =>
    request.kind === 'consent'
      ? {
          state: request.state,
          reset: read.reset,
          // A new revocation marker when going into denied from a stored state that is not denied, for a
          // change that superseded an unwritten denial of this tab, over such a state, and for a denial
          // over a stored denial whose marker this tab does not know as a denial.
          // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-renew-denial
          revocation:
            ((request.state === 'denied' || request.revoke === true) && read.state !== 'denied') || renewsDenial(request, read)
              ? newDenialMarker()
              : read.revocation,
          // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-renew-denial
        }
      : { state: read.state, revocation: read.revocation, reset: request.marker ?? newMarker() };

  // Whether a change would store what the snapshot holds already: a consent change to the state
  // stored that makes no marker.
  const storesNothing = (request: ConsentWriteRequest, read: TelemetryConsentSnapshot): boolean =>
    request.kind === 'consent' &&
    request.state === read.state &&
    (read.state === 'denied' ? !renewsDenial(request, read) : request.revoke !== true);

  // Another tab's denial wins over a write of this tab: a state that is not denied is not stored when
  // the stored revocation marker differs from the one this tab applied, whatever state is stored, or
  // when the tab learned another tab's revocation marker after the change was asked for. A tab without
  // a baseline has seen no stored answer, so a denial it reads is one the change never saw.
  const overOtherDenial = (request: ConsentWriteRequest, read: TelemetryConsentSnapshot): boolean =>
    request.kind === 'consent' &&
    request.state !== 'denied' &&
    (applied === undefined
      ? read.state === 'denied'
      : read.revocation !== applied.revocation || (askedUnder.get(request) ?? learnedDenials) !== learnedDenials);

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
      // The marker read is taken, here and by the store, once the reset made its new pair, so a gate
      // call that throws moves neither; the new pair is written at the handover of both markers.
      applied = { ...applied, reset: read.reset };
      params.identifierStore?.markers({ reset: read.reset }, ownOutstanding());
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-reset
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-reset
  };

  // A revocation marker that differs from the applied one while the effective state is not
  // denied: this tab missed a denial and applies it, whatever state was read. An unsaved grant or
  // unknown of this tab is discarded. This tab's own changes of the marker are taken as applied as
  // soon as they are stored, so a marker that differs comes from another tab. Returns whether it
  // applied one.
  const applyMissedDenial = (read: AppliedMarkers): boolean => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-revocation
    if (applied === undefined || read.revocation === applied.revocation) {
      return false;
    }
    learnDenial();
    knownDenials.add(read.revocation);
    const taken: AppliedMarkers = { ...applied, revocation: read.revocation };
    // Already denied: no new pair, but the store takes the revocation marker read before the state
    // read is applied, so a grant read next takes up no pair recorded under the earlier marker. A
    // grant or unknown set during a pause waits while the gate is denied; it is discarded all the same.
    if (params.gate.effectiveState() === 'denied') {
      applied = taken;
      discardAfterDenial();
      params.identifierStore?.markers({ revocation: read.revocation }, ownOutstanding());
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-revocation
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-denial
    discardUnsaved((request) => request.kind === 'consent' && request.state !== 'denied');
    params.gate.setConsent('denied', params.gateDeps(), 'missed-denial');
    // The marker read is taken, here and by the store, once the denial made its new pair, so a gate
    // call that throws moves neither.
    applied = taken;
    params.identifierStore?.markers({ revocation: read.revocation }, ownOutstanding());
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-denial
  };

  // A missed denial a check or a write applied: every own consent change that is not a denial and
  // was called before the tab learned of that denial is discarded, whether it is unsaved, waits on
  // the line, or is the write that waits for its lock now, which then stores nothing; `learnDenial`
  // has dropped the ones that waited in the gate's queue. None of them saw the denial. The counter
  // was raised before the denial was applied, so a change a handler calls while it is applied is
  // kept, on every path. A discarded change that carried a superseded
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

  // Whether a connector handler destroyed the client while a check or a write applied what it read.
  // Nothing further reaches connectors then: the steps stop, with the marker of each change applied so
  // far taken, and the check destroy runs applies the rest.
  const destroyedMeanwhile = (duringDestroy = false): boolean => params.isDestroyed() && !duringDestroy;

  // Applies the reset and the denial one read found, in that order. Returns whether it applied a denial.
  const applyMissed = (read: AppliedMarkers, duringDestroy = false): boolean => {
    applyMissedReset(read);
    if (destroyedMeanwhile(duringDestroy) || !applyMissedDenial(read)) {
      return false;
    }
    discardAfterDenial();
    return true;
  };

  // The first successful read of a client whose read at start failed, when a write made it: its
  // markers become the baseline and nothing is replayed for them. A stored denial is applied through
  // the gate, which is still paused, and discards the grants and unknowns asked for before this tab
  // read it. The next consent check ends the pause.
  const takeWriteBaseline = (read: TelemetryConsentSnapshot, stillOwn: () => boolean): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-baseline
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-write-baseline
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-baseline-denied
    if (read.state === 'denied') {
      learnDenial();
      params.gate.setConsent('denied', params.gateDeps(), 'missed-denial');
      discardAfterDenial();
      replaceLostDenial();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-baseline-denied
    applied = { revocation: read.revocation, reset: read.reset };
    params.identifierStore?.markers(applied, stillOwn());
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-write-baseline
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-baseline
  };

  // The steps after the lock for a write that stored its change, or found the change stored
  // already, which is not announced. The lock is released already.
  const afterStored = (request: ConsentWriteRequest, outcome: StoredWrite): void => {
    const index = unsaved.indexOf(request);
    if (index >= 0) {
      unsaved.splice(index, 1);
    }
    // Only a write the writer made ends the streak of failed ones.
    if (outcome.unchanged !== true) {
      failNoticeAt = undefined;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-destroyed
    if (params.isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-destroyed
    if (applied === undefined) {
      takeWriteBaseline(outcome.read, ownOutstanding);
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-compare
    else {
      // A write of either kind applies a reset it found: a user identified in this tab after its own
      // reset call must not survive another tab's later reset. A reset write then keeps the marker
      // it stored as the applied one.
      // Another tab's denial wins: the tab applies it and discards its own older changes, then the
      // state this write stored, which a reset write read from the other tab; a consent write that
      // is not a denial never gets here with a changed marker, as it is refused inside the lock.
      // A discard that dropped a superseded own denial's obligation writes that denial instead.
      const denied = applyMissed(outcome.read);
      if (destroyedMeanwhile()) {
        // The markers this write made are its own; a denial it read and has not applied is left.
        const { revocation, reset } = outcome.stored;
        applied = { revocation: revocation === outcome.read.revocation ? applied.revocation : revocation, reset };
        return;
      }
      if (denied) {
        if (!replaceLostDenial()) {
          applyWriteState(outcome.stored.state);
        }
      } else {
        replaceLostDenial();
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
    if (outcome.unchanged !== true) {
      params.announce(request.kind, request.askedByHandler);
    }
    // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-announce
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-announce
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-announce
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-announce
  };

  // A write whose writer threw or returned a promise after its read inside the lock: what it read is
  // applied as the stored path applies it, a missed reset and a missed denial with the discard of the
  // own changes asked before it, and the markers read are taken as applied; the state it tried to
  // store is not applied. The failed change itself is not kept when the denial's discard drops it; a
  // failed own reset is always kept for another try.
  const applyFailedWriteRead = (request: ConsentWriteRequest, snapshot: TelemetryConsentSnapshot): void => {
    const read: AppliedMarkers = { revocation: snapshot.revocation, reset: snapshot.reset };
    // The failed change itself stays unsaved unless a later own change superseded it or the
    // denial's discard dropped it, so it counts as outstanding for the store.
    const stillOwn = (): boolean => ownOutstanding() || !superseded.has(request);
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
    if (applied === undefined) {
      takeWriteBaseline(snapshot, stillOwn);
      return;
    }
    applyMissed(read);
    if (destroyedMeanwhile()) {
      return;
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
    read?: TelemetryConsentSnapshot,
  ): void => {
    if (params.isDestroyed()) {
      return;
    }
    if (read !== undefined) {
      applyFailedWriteRead(request, read);
    }
    failWrite(request, error, writerPromise);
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
    if (applied === undefined) {
      takeWriteBaseline(outcome.read, ownOutstanding);
      return;
    }
    // The tab applies the denial it missed and then the state read, as the consent check does.
    const denied = applyMissed(read);
    if (destroyedMeanwhile()) {
      return;
    }
    if (denied && !replaceLostDenial()) {
      applyWriteState(outcome.read.state);
    }
    replaceLostDenial();
    // The store takes the markers read; with no own change left it settles under them, which is how
    // a store whose last own changes were discarded for another tab's denial settles.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
    applied = read;
    params.identifierStore?.markers(read, ownOutstanding());
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
  };

  // The work inside the lock: read, build, store, and nothing else. It makes no network call, runs
  // no connector handler and applies nothing; it returns what happened, and the steps after the
  // lock act on that once the lock is released.
  const insideLock = (request: ConsentWriteRequest): LockedWrite => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-read
    // A write after destroy still reads: the read skips its destroyed step.
    const read = readSource({ isDestroyed: () => false });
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
    // A change the stored answer holds already calls no writer, so a store that tells a subscriber
    // which sets the same state again comes to rest.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-unchanged
    if (storesNothing(request, read.snapshot)) {
      held.add(request);
      return { kind: 'stored', read: read.snapshot, stored: read.snapshot, unchanged: true };
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-unchanged
    const next = buildNext(request, read.snapshot);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-build
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store
    let returned: unknown;
    try {
      returned = callWriter(next);
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
    } catch (error) {
      return { kind: 'store-failed', error, read: read.snapshot };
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
        read: read.snapshot,
      };
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-store-failed
    held.add(request);
    return { kind: 'stored', read: read.snapshot, stored: next };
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
        // One gate operation: a call or a check a connector handler asks for meanwhile runs once the
        // write has taken its markers, so it never takes them for another tab's.
        params.gate.asOperation(() => {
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
        });
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-run-check
        runWaitingCheck();
        // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-run-check
        // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-schedule
        if (!params.isDestroyed() && outcome.kind !== 'refused') {
          params.gate.requestRelease();
          if (outcome.kind !== 'stored') {
            skipRetryOnce = params.gate.accessor.releaseState() !== 'idle';
          }
        }
        // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-schedule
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
      requestCheck();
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
      if (earlier.kind === 'consent' && !held.has(earlier) && (earlier.state === 'denied' || earlier.revoke === true)) {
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

  // Whether a call the source or the writer makes while it runs asks for the state this tab's own
  // consent change asks for already, one that is running, waits on the line or is unsaved. That change
  // stands for the call: it is stored, or kept for a later try, once.
  const repeatsOwnChange = (asked: ConsentWriteRequest): boolean =>
    readerDepth > 0 &&
    asked.kind === 'consent' &&
    [...unsaved, ...(current === undefined ? [] : [current]), ...line].some(
      (own) =>
        own.kind === 'consent' &&
        own.state === asked.state &&
        !superseded.has(own) &&
        (askedUnder.get(own) ?? learnedDenials) === learnedDenials,
    );

  // After the read of a consent check: a consent change the source asked for during that read which
  // would store what the read returned is not written, so a source that sets its own answer on every
  // read asks for no write. While another consent write runs the change stays, as it is later than
  // that write. Then the line goes on.
  const dropRepeatedAnswer = (askedBefore: number, read: ReturnType<typeof readSource>): void => {
    if (read?.kind === 'snapshot' && current?.kind !== 'consent') {
      for (let index = line.length - 1; index >= 0; index -= 1) {
        const request = line[index] as ConsentWriteRequest;
        if ((askedAt.get(request) ?? 0) > askedBefore && storesNothing(request, read.snapshot)) {
          line.splice(index, 1);
          outstanding -= 1;
        }
      }
    }
    pump();
  };

  // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-queue
  const requestWrite = (asked: ConsentWriteRequest): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-repeated
    if (repeatsOwnChange(asked)) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-repeated
    const request = supersede(asked);
    requested += 1;
    askedAt.set(request, requested);
    if (readerDepth > 0) {
      askedByReader.add(request);
    }
    askedUnder.set(request, learnedDenials);
    outstanding += 1;
    line.push(request);
    // A change the source or the writer asks for while it runs waits until it has returned: the check
    // whose read it was, or the write that is running, goes on with the line.
    if (readerDepth === 0) {
      pump();
    }
  };
  // @cpt-end:cpt-frontx-telemetry-algo-consent-source-write:p1:inst-wr-queue

  // The read at start, after the channel open and before the consent start pass. Nothing reaches a
  // connector, the identifier store or tab sync here, and nothing is written or announced. A throw
  // from the gate reaches the caller of `start()`; the read itself never throws.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-start-read:p1
  const readAtStart = (): StartReadResult => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-start-read:p1:inst-sr-read
    const result = readSource({ isDestroyed: params.isDestroyed });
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
  // read; a throw from the gate reaches the caller. It is one gate operation, never run inside
  // another one: `requestCheck` is the entry for a caller that a connector handler can reach.
  // @cpt-algo:cpt-frontx-telemetry-algo-consent-source-check:p1
  function check(options: CheckOptions = {}): boolean {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-check-closed
    if (
      params.gate.accessor.lockCause() !== undefined ||
      params.gate.accessor.closed() ||
      (params.isDestroyed() && options.duringDestroy !== true) ||
      // A call the source or the writer makes while it runs starts no further check: it would read
      // the source again from inside its own read. The check destroy runs is not one such call.
      (readerDepth > 0 && options.duringDestroy !== true)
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
    let readOk = false;
    params.gate.asOperation(() => {
      readOk = readAndApply(options);
    });
    return readOk;
  }

  // Runs the consent check, or has it run right after the gate operation that runs now. A call the
  // source or the writer makes while it runs asks for none.
  function requestCheck(): void {
    if (readerDepth === 0 && !params.gate.defer('check')) {
      check();
    }
  }

  function readAndApply(options: CheckOptions): boolean {
    const deps = params.gateDeps();
    const skipRetry = skipRetryOnce;
    skipRetryOnce = false;
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-read
    const askedBefore = requested;
    const result = readSource({
      isDestroyed: options.duringDestroy === true ? () => false : params.isDestroyed,
    });
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-repeated
    dropRepeatedAnswer(askedBefore, result);
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-repeated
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
    // Whether an own consent change is kept over the state read whatever the reset marker says. A reset
    // says nothing about consent, so an own unknown needs only the revocation marker unchanged; an own
    // grant needs both. A denial found by the first successful read of a client without a baseline is
    // one no own change of this tab saw, so that read keeps no grant and no unknown.
    const firstDenial = before === undefined && read.state === 'denied';
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-note-queued
    // A grant, unknown or identify that waits in the gate's queue was asked for before this check: when
    // the read holds a denial the tab missed, none of them decides anything below.
    if (firstDenial || (before !== undefined && before.revocation !== markers.revocation)) {
      params.gate.discardQueued();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-note-queued
    const keepsOwn = (own: TelemetryConsentState): boolean =>
      (unchanged && !firstDenial) || (own === 'unknown' && before?.revocation === markers.revocation);
    // The state of this tab's own consent change that is not stored yet, or undefined when there is
    // none. It is a change waiting in the gate's queue, which is later than every other and supersedes
    // them when it runs, an unsaved change, or one in flight: the own denial written in place of a
    // dropped change, and, in a check that did not wait for an outstanding write, every one still
    // outstanding. At most one of the last two is live, as a later
    // one supersedes it; a change superseded, or discarded for another tab's denial, is no change of
    // this tab.
    const ownState = (): TelemetryConsentState | undefined => {
      const queuedOwn = params.gate.queuedOwnConsent();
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
      const inForce = own !== undefined && (keepsOwn(own) || own === 'denied') ? own : read.state;
      params.gate.endPause(inForce, { answer: read.state, markers });
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-pause:p1:inst-pz-end
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-end-pause
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-first-baseline
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-first-baseline
    if (before === undefined) {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-first-denied
      if (firstDenial) {
        learnDenial();
        discardAfterDenial();
        replaceLostDenial();
        // Applied as a missed denial, which a later own call waiting in the gate's queue never skips, as
        // it does a state read. An own denial that is kept has told connectors denied, or will.
        if (ownState() !== 'denied') {
          params.gate.setConsent('denied', deps, 'missed-denial');
        }
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-first-denied
      applied = markers;
      params.identifierStore?.markers(markers, ownOutstanding());
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-first-baseline
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-first-baseline
    else {
      applyMissed(markers, options.duringDestroy);
      // A dropped change that carried a superseded own denial's obligation: that denial is written
      // instead, and as an own denial on the write line it keeps the tab denied below.
      replaceLostDenial();
    }
    if (destroyedMeanwhile(options.duringDestroy)) {
      return false;
    }
    // The state read is applied last. A consent change of this tab that is unsaved or waits in the
    // gate's queue, with unchanged markers, such an unknown with an unchanged revocation marker, or
    // such a denial, is kept and replaces the state read; an unsaved one is written again ahead of
    // later writes. So is a change of any state that waits in the queue once the missed denial has
    // dropped the older ones: it runs right after this check. A reset of this tab that is unsaved or
    // outstanding hides no state: with only resets waiting the state read is applied, and an unsaved
    // reset is written again.
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-apply-state
    // @cpt-begin:cpt-frontx-telemetry-state-consent-source-use:p1:inst-us-message
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-pause:p1:inst-ps-end-apply
    const kept = ownState();
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-check:p1:inst-chk-keep-unsaved
    if (kept !== undefined && keepsOwn(kept)) {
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
    else if (kept === 'denied' || params.gate.queuedOwnConsent() !== undefined) {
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
    requestCheck();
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

  const runDeferredCheck = (): void => {
    try {
      check();
    } catch (error) {
      params.logger.logError('Telemetry: a consent check a connector handler asked for failed.', error);
    }
  };

  // One run of the consent check for the backup check; a throw from the gate is logged and ends nothing.
  const backupRun = (): void => {
    try {
      requestCheck();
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
    runDeferredCheck,
    readerRuns: () => readerDepth > 0,
    readAtStart,
    appliedMarkers: () => applied,
    lastCheckTime: () => lastCheck,
    requestWrite,
    learnedCount: () => learnedDenials,
    writeOutstanding: () => outstanding > 0,
    unsavedChanges: () => [...unsaved],
  };
}
