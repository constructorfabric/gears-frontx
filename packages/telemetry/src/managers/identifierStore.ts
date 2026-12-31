// The identifier store: the one module that reads, writes or removes the session key, the device
// key and the markers key in browser storage. The session manager and the device plugin go through
// it. In a client with application connectors it records beside the stored pair the two consent
// markers it was written with, takes up a stored pair only when those markers are the current ones,
// and takes up and writes nothing while an own change of this tab is not yet stored.
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-reset:p1
// @cpt-state:cpt-frontx-telemetry-state-identifier-storage-mode:p1
// @cpt-state:cpt-frontx-telemetry-state-identifier-storage-pause:p1
// @cpt-state:cpt-frontx-telemetry-state-identifier-storage-reset:p2
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-shipped-without-connectors:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-mode-follows-consent:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-memory-start:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-switch-to-storage:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-switch-to-memory:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-device-identifier:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-session:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-marker-rule:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-unsettled:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-adoption:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-new-pair:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-identity-reset:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-pause:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-tabs-disagree:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-storage-failure:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-single-owner:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-destroy:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-ordering:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-identifier-oracle:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-checks-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-session:p1
import type { TelemetryConsentState } from '../connectors/types';
import { getSessionKey, parseStoredSession, isWithinWindow } from '../utils/sessionUtils';
import type { TelemetryLoggerService } from '../utils/logger';
import type { TelemetryConfigNormalized, TelemetrySession } from '../utils/types';
import { getLocalStorageKey } from '../utils/utils';

export type IdentifierStorageMode = 'not-started' | 'memory' | 'storage' | 'closed';

/** The revocation marker and the reset marker a stored pair was written with, or the current ones. */
export type IdentifierMarkers = { revocation: string; reset: string };

/**
 * What the consent gate says about one consent call it tells the store: whether it is an own change
 * of this tab or a state read from the consent source, whether it is a denial (a change of the
 * effective state to denied), and whether it moved the effective state away from granted.
 */
export type ConsentCall = { origin: 'own' | 'read'; denial: boolean; fromGranted: boolean };

/** What the first successful read after a pause gave: the consent answer and both markers. */
export type PauseEndRead = { answer: TelemetryConsentState; markers: IdentifierMarkers };

/** A state read from the consent source that is not a denial. */
const READ: ConsentCall = { origin: 'read', denial: false, fromGranted: false };

/** What a test on the store module reads; not part of the public API. */
export type IdentifierStoreInternals = {
  mode: IdentifierStorageMode;
  deviceId: string | undefined;
  session: TelemetrySession | undefined;
  /** The reset marker state machine: none, pending, unsettled or applied. */
  resetMarker: 'none' | 'pending' | 'unsettled' | 'applied';
  /** The current markers, or undefined before the client gave any. */
  markers: IdentifierMarkers | undefined;
  unsettled: boolean;
  paused: boolean;
  /** A session write, a stale-session removal or a markers write failed and no later one succeeded. */
  sessionWriteFailed: boolean;
  deviceStillToWrite: boolean;
  /** A settle during a pause left its write to the end of the pause. */
  writeOwed: boolean;
  /** The store gave up browser storage for the page. */
  givenUp: boolean;
  /** A reset found from another tab owes the write of its new pair to the next handover of both markers. */
  resetWriteOwed: boolean;
};

export type IdentifierStore = {
  /** True in a client with application connectors: the mode follows the consent gate. */
  followsConsent: boolean;
  /** The consent gate's start pass gives the first mode, with the consent answer read at start. */
  start: (effective: TelemetryConsentState, answer?: TelemetryConsentState) => void;
  /**
   * The consent gate tells the effective state for every own `setConsent` call and every state
   * read it applies that changes the effective state or is not granted. Without `call` it is a
   * state read that is not a denial.
   */
  consentState: (effective: TelemetryConsentState, call?: ConsentCall) => void;
  /**
   * The client gives the markers it treats as current, one or both, with whether an own change of
   * this tab is still outstanding or unsaved. An unsettled store with no own change left settles.
   */
  markers: (given: Partial<IdentifierMarkers>, ownOutstanding: boolean) => void;
  /** "Own change settled, with these markers": the client took them as applied, with no own change left. */
  settle: (markers: IdentifierMarkers) => void;
  /**
   * The consent gate's pause started: the store keeps its values in memory and neither reads,
   * writes nor removes stored ones because of the failure. A denial and a reset apply as usual.
   */
  pause: () => void;
  /**
   * The pause ended; `effective` is the state the end of the pause gives, `read` the answer and
   * the markers read. A store that never started takes those markers and its first mode, else the
   * mode `effective` gives.
   */
  endPause: (effective: TelemetryConsentState, read?: PauseEndRead) => void;
  /**
   * The consent check or a consent write found a denial this tab missed: the store drops its
   * in-memory pair and makes a new one, and switches to memory mode, without removing the stored keys.
   */
  missedDenial: () => void;
  /** Replaces the session and the device identifier; `origin` says whether it is the client's own reset. */
  resetIdentity: (origin?: 'own' | 'found') => void;
  /** The consent gate's destroy drop closes the store. */
  destroy: () => void;
  getSession: () => TelemetrySession | undefined;
  refreshSession: () => void;
  getDeviceId: () => string;
  /** Internal accessor for the store's own tests. */
  internals: () => IdentifierStoreInternals;
};

/** What a write is asked to do. */
type WriteAsk = { session?: boolean; device?: boolean; markersOnly?: boolean; overStale?: boolean };

/** What the marker rule decides about a stored pair. */
type Acceptance = 'nothing' | 'accepted' | 'adopted' | 'absent';

/** The recorded markers as read: the raw value, or that the read threw. */
type MarkersRead = { raw: string | null; threw: boolean };

/** The markers a value under the markers key holds, or undefined when it cannot be parsed as both. */
function parseMarkers(raw: string): IdentifierMarkers | undefined {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as IdentifierMarkers).revocation === 'string' &&
      typeof (parsed as IdentifierMarkers).reset === 'string'
    ) {
      return parsed as IdentifierMarkers;
    }
  } catch {
    // Not JSON: counts as markers that differ.
  }
  return undefined;
}

export function createIdentifierStore(params: {
  config: TelemetryConfigNormalized;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  /** A client with at least one application connector. */
  followsConsent: boolean;
}): IdentifierStore {
  const { config, logger, followsConsent } = params;
  const sessionKey = getSessionKey(config.storagePrefix);
  const deviceKey = getLocalStorageKey('device_id', config.storagePrefix);
  // The same key builder and storage prefix as the two keys above, so the same storage scope.
  const markersKey = getLocalStorageKey('identifier_markers', config.storagePrefix);

  let mode: IdentifierStorageMode = 'not-started';
  let heldDeviceId: string | undefined;
  let heldSession: TelemetrySession | undefined;
  // The markers the client gave as current; the store never reads the consent source.
  let current: IdentifierMarkers | undefined;
  // From an own change until the client says it settled: no stored pair is accepted and nothing is written.
  let unsettled = false;
  // A reset called before start, applied at start before anything is read.
  let resetPending = false;
  // A reset was applied, or the store settled: the reset marker state machine is in applied.
  let resetApplied = false;
  // A session write, a stale-session removal or a markers write failed and no later session write
  // with its markers write succeeded.
  let writeFailed = false;
  let deviceStillToWrite = false;
  // Set from the gate's pause until its end: nothing stored is read, written or removed because of the failure.
  let paused = false;
  // A settle during a pause: the end of the pause writes the held pair.
  let writeOwed = false;
  // A write over a stale stored session failed and so did the removal of the keys after it.
  let givenUp = false;
  // Set only while start runs: adoption is possible then, and again later only while an adoption made
  // at start has not had its markers written beside the pair.
  let starting = false;
  // An adoption whose markers write has not succeeded yet: the adopted pair is kept and adopted again.
  let adoptionUnmarked = false;
  // A reset found from another tab in browser-storage mode: its new pair is written at the next
  // handover of both markers, after the state read of the same check or write has been applied.
  let resetWriteOwed = false;
  // The consent answer read at start, which adoption needs to be granted itself.
  let startAnswer: TelemetryConsentState | undefined;
  // The collector-only client reads the device identifier once, at the device plugin's setup.
  let shippedDeviceId: string | undefined;

  return {
    followsConsent,
    start,
    consentState,
    markers,
    settle,
    pause,
    endPause,
    missedDenial,
    resetIdentity,
    destroy,
    getSession,
    refreshSession,
    getDeviceId,
    internals: () => ({
      mode,
      deviceId: followsConsent ? heldDeviceId : shippedDeviceId,
      session: heldSession,
      resetMarker: resetPending ? 'pending' : unsettled ? 'unsettled' : resetApplied ? 'applied' : 'none',
      markers: current && { ...current },
      unsettled,
      paused,
      sessionWriteFailed: writeFailed,
      deviceStillToWrite,
      writeOwed,
      givenUp,
      resetWriteOwed,
    }),
  };

  function makeSession(now: number): TelemetrySession {
    return { id: crypto.randomUUID(), startTime: now, lastActivity: now };
  }

  function heldWithinWindow() {
    return heldSession !== undefined && isWithinWindow(heldSession, config.sessionDuration)
      ? heldSession
      : undefined;
  }

  /** Reads the raw stored session; throws when the read throws. */
  function readSessionRaw() {
    return localStorage.getItem(sessionKey);
  }

  /** Reads the markers key; a read that throws is reported as such, never thrown. */
  function readMarkers(): MarkersRead {
    try {
      return { raw: localStorage.getItem(markersKey), threw: false };
    } catch {
      return { raw: null, threw: true };
    }
  }

  // The marker rule: whether a stored pair is accepted, adopted, absent, or nothing is stored.
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-accept:p1
  function accept(hasValue: boolean, recorded: MarkersRead): Acceptance {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-nothing
    if (!hasValue) {
      return 'nothing';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-nothing
    // An unsettled store, a start that applied a reset whose write is not stored included, accepts nothing.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-reset-at-start
    if (unsettled) {
      return 'absent';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-reset-at-start
    const parsed = recorded.raw === null ? undefined : parseMarkers(recorded.raw);
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-equal
    if (parsed && current && parsed.revocation === current.revocation && parsed.reset === current.reset) {
      return 'accepted';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-equal
    // A value that cannot be parsed and a read that threw count as markers that differ, never as none.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-differ
    if (recorded.raw !== null || recorded.threw) {
      return 'absent';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-differ
    // No markers beside the pair: an earlier version of the package wrote it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-no-markers
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-adopt
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-adopt
    if ((starting || adoptionUnmarked) && startAnswer === 'granted' && current?.revocation === '' && current.reset === '') {
      return 'adopted';
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-adopt
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-adopt
    // A grant only through `unsetCountsAsGranted`, a non-empty marker and any time after start.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-not-adopted
    return 'absent';
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-not-adopted
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-accept:p1:inst-ac-no-markers
  }

  /**
   * Reads the three keys for a switch to browser storage, each on its own: a read that throws is
   * logged and that value counts as not stored, whatever the other reads gave. A markers read that
   * throws counts as markers that differ.
   */
  function readStoredPair() {
    let storedDeviceId: string | null = null;
    let sessionRaw: string | null = null;
    let recorded: MarkersRead;
    // What an earlier page load stored under a grant is found here.
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-user-returns
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read-failed
    try {
      storedDeviceId = localStorage.getItem(deviceKey);
    } catch (error) {
      logger.logError('Telemetry: reading the stored device identifier failed.', error);
    }
    try {
      sessionRaw = readSessionRaw();
    } catch (error) {
      logger.logError('Telemetry: reading the stored session failed.', error);
    }
    try {
      recorded = { raw: localStorage.getItem(markersKey), threw: false };
    } catch (error) {
      logger.logError('Telemetry: reading the stored identifier markers failed.', error);
      recorded = { raw: null, threw: true };
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read-failed
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-user-returns
    return {
      storedDeviceId,
      storedSession: parseStoredSession(sessionRaw, config.sessionDuration),
      hasValue: !!storedDeviceId || sessionRaw !== null,
      recorded,
    };
  }

  /** Removes the three keys without reading them; each removal that throws is logged. */
  function removeKeys() {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove-failed
    for (const key of [sessionKey, deviceKey, markersKey]) {
      try {
        localStorage.removeItem(key);
      } catch (error) {
        logger.logError('Telemetry: removing a stored identifier failed.', error);
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove-failed
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-start:p1
  function start(effective: TelemetryConsentState, answer?: TelemetryConsentState) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-closed
    if (mode !== 'not-started' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-closed
    starting = true;
    startAnswer = answer;
    try {
      // A reset called before start is applied before anything is read: the stored pair goes unread,
      // and the store stays unsettled unless the client already said the reset's write was stored.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-pending-reset
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply-at-start
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply-at-start-settled
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-before-start
      if (resetPending) {
        resetPending = false;
        resetApplied = true;
        removeKeys();
        heldDeviceId = crypto.randomUUID();
        heldSession = undefined;
      }
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-before-start
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply-at-start-settled
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply-at-start
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-pending-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-granted
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-start
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-start
      if (effective === 'granted') {
        // A write in this switch that failed is handled by the write itself, which leaves no stale
        // stored session beside the current markers.
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-start-storage
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-reset-write-failed
        // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-storage
        switchToStorage();
        // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-storage
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-reset-write-failed
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-start-storage
      }
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-start
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-granted
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-not-granted
      else {
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-remove-keys
        // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-memory
        // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-locked
        switchToMemory(true);
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-remove-keys
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-make-device
        heldDeviceId = crypto.randomUUID();
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-make-device
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-no-session
        heldSession = undefined;
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-no-session
        // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-locked
        // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-memory
      }
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-start
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-not-granted
    } finally {
      starting = false;
    }
    // Either branch set the mode, so the store has left not started.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-mark-started
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-return
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-mark-started
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1
  function consentState(effective: TelemetryConsentState, call: ConsentCall = READ) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-closed
    if (mode === 'closed' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-closed
    // Before anything below, so a switch to browser storage takes up and writes nothing until the
    // change is stored; also before start in a client that started paused, and during a pause.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-own
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-own
    if (call.origin === 'own') {
      unsettled = true;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-own
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-own
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-started
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-consent-before-start
    if (mode === 'not-started') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-consent-before-start
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-started
    // During a pause only a denial applies; a grant or unknown waits for the end of the pause.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-paused
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-other-state
    if (paused && effective !== 'denied') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-other-state
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-paused
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-granted
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-set-consent
    if (effective === 'granted') {
      // A store that gave up browser storage stays in memory, and the switch does not run.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-given-up
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-given-up
      if (givenUp) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-given-up
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-given-up
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-to-storage
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-storage
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-granted
      if (mode === 'memory') {
        switchToStorage();
      }
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-granted
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-storage
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-to-storage
      // Already in browser storage: nothing changes.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-stay-storage
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
      return;
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-stay-storage
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-not-granted
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-not-granted
    // Only a denial, as the gate says, drops the held pair; a change to unknown keeps it, so a later
    // grant stores it. No session-start event is recorded for the next session.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-new-pair
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-denial
    if (call.denial) {
      heldDeviceId = crypto.randomUUID();
      heldSession = undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-denial
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-new-pair
    // A read, a denial and an own change from granted remove the stored pair, also in memory already
    // and when the client never had a grant; an own change that leaves the state as it is removes nothing.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-to-memory
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-memory
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    switchToMemory(call.origin === 'read' || call.denial || call.fromGranted);
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-memory
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-to-memory
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-not-granted
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-not-granted
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-set-consent
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-return
  }

  // The markers the client treats as current, at the moments the consent-source feature names.
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-markers:p1
  function markers(given: Partial<IdentifierMarkers>, ownOutstanding: boolean) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-check-closed
    if (mode === 'closed' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-check-closed
    // Equal markers change nothing; changed ones make a pair recorded with the earlier markers count
    // as absent from the next read on, so the next refresh writes the held pair with these.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-take
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-same
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-changed
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-again
    takeMarkers(given);
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-again
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-changed
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-same
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-take
    // How a store settles when its last own changes were discarded for another tab's denial. Only
    // both markers, given after what the read or the write found was applied, settle it: one marker
    // alone comes just before a found reset or denial makes the new pair, and a settle there would
    // write the pair from before it under the new marker.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-settle
    if (unsettled && !ownOutstanding && current !== undefined && given.revocation !== undefined && given.reset !== undefined) {
      settle(current);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-settle
    // The write a found reset owes, made here once what the read found has been applied, and only
    // in browser-storage mode, settled, outside a pause.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write
    if (resetWriteOwed && given.revocation !== undefined && given.reset !== undefined) {
      resetWriteOwed = false;
      if (mode === 'storage' && !unsettled && !paused) {
        writeFoundReset();
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-markers:p1:inst-mk-return
  }

  // Before a baseline only both markers together can be current.
  function takeMarkers(given: Partial<IdentifierMarkers>) {
    const revocation = given.revocation ?? current?.revocation;
    const reset = given.reset ?? current?.reset;
    if (revocation !== undefined && reset !== undefined) {
      current = { revocation, reset };
    }
  }

  // "Own change settled, with these markers".
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-settle:p1
  function settle(markersStored: IdentifierMarkers) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-check-closed
    if (mode === 'closed' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-markers
    takeMarkers(markersStored);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-markers
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-unmark
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-settle
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-settle
    unsettled = false;
    resetApplied = true;
    // The settle writes the held pair, which carries a found reset's new pair too.
    resetWriteOwed = false;
    if (mode === 'not-started') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-unmark
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-paused
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-settle
    if (paused) {
      writeOwed = true;
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-settle
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-paused
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-write
    if (mode === 'storage') {
      writeHeldPair();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-write
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-settle
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-settle
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-settle:p1:inst-se-return
  }

  // Writes the held session and device identifier, then the current markers, over the stored pair,
  // which counts as absent unless its markers equal the current ones.
  function writeHeldPair() {
    const recorded = readMarkers();
    const parsed = recorded.raw === null ? undefined : parseMarkers(recorded.raw);
    const equal = !!parsed && !!current && parsed.revocation === current.revocation && parsed.reset === current.reset;
    heldDeviceId ??= crypto.randomUUID();
    return write({ session: true, device: true, overStale: !equal });
  }

  // The owed write of a found reset: the new pair over the stored one, which counts as absent. When it
  // fails, browser storage keeps no pair from before the reset; the next refresh writes the new one.
  function writeFoundReset() {
    // With no session held, the stored one is removed, so the markers never sit beside an earlier session.
    const ok = write({ session: true, device: true, overStale: heldSession === undefined });
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write-failed
    if (!ok && mode === 'storage') {
      removeKeys();
      writeFailed = true;
      deviceStillToWrite = true;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write-failed
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-pause:p1
  function pause() {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-pause:p1:inst-pa-check-closed
    if (mode === 'closed' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-pause:p1:inst-pa-check-closed
    // The mode and the held values stay; the session read, the refresh and the write work as in memory.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-pause:p1:inst-pa-mark
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-pause
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-pause
    paused = true;
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-pause
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-pause
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-pause:p1:inst-pa-mark
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-pause:p1:inst-pa-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-pause:p1:inst-pa-return
  }

  // A denial another tab stored that this tab missed. The stored pair stays: it may be the pair of a
  // grant another tab made after the denial, and the marker rule decides whether it is taken up.
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1
  function missedDenial() {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-check-closed
    if (mode === 'closed' || mode === 'not-started' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-memory
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-missed-denial
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-missed-denial
    mode = 'memory';
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-memory
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-new-pair
    heldDeviceId = crypto.randomUUID();
    heldSession = undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-new-pair
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-missed-denial
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-missed-denial
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-missed-denial:p1:inst-mi-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1
  function endPause(effective: TelemetryConsentState, read?: PauseEndRead) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-check-paused
    if (!paused || mode === 'closed') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-check-paused
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-unmark
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-end
    paused = false;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-unmark
    // A client that started paused: the markers read are current before acceptance or adoption.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-first-mode
    if (mode === 'not-started') {
      if (read !== undefined) {
        takeMarkers(read.markers);
      }
      start(effective, read?.answer);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-first-mode
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-mode
    else {
      consentState(effective);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-mode
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-write-reset
    if (writeOwed && mode === 'storage' && !unsettled) {
      writeHeldPair();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-write-reset
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-return
    writeOwed = false;
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-end-pause:p1:inst-ep-return
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-end
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1
  function switchToStorage() {
    // Set before any write below: the write writes nothing outside browser-storage mode.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-set-mode
    mode = 'storage';
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-set-mode
    // While unsettled nothing is read, taken over or written; the settle writes the held pair.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read
    if (unsettled) {
      heldDeviceId ??= crypto.randomUUID();
      return;
    }
    const stored = readStoredPair();
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-accept
    const verdict = accept(stored.hasValue, stored.recorded);
    const taken = verdict === 'accepted' || verdict === 'adopted';
    const asked: WriteAsk = {};
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-accept
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-device
    if (taken && stored.storedDeviceId) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-device
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      heldDeviceId = stored.storedDeviceId;
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-device
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-device
    // A stored pair that counts as absent, from before a denial or a reset or from a tab that has
    // not applied one, gives nothing: this client keeps its own.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-own-device
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-make-device
      heldDeviceId ??= crypto.randomUUID();
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-make-device
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-device
      asked.device = true;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-device
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-own-device
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-session
    if (taken && stored.storedSession) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-session
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      heldSession = stored.storedSession;
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-session
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-session
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-held-session
    else if (heldSession) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-session
      asked.session = true;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-session
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-held-session
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-remove-stale-session
    asked.overStale = verdict === 'absent';
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-remove-stale-session
    // An adoption is complete once the markers are written; until then the pair stays adopted.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-adopt-markers
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-adopt
    asked.markersOnly = verdict === 'adopted';
    adoptionUnmarked = verdict === 'adopted';
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-adopt
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-adopt-markers
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-asked
    write(asked);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-asked
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1
  function switchToMemory(remove: boolean) {
    // Without reading any of the three keys.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove
    if (remove) {
      removeKeys();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove
    // The held device identifier and the held session stay as they are; after a denial they are the
    // new pair the store made before this switch.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-keep
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-set-mode
    mode = 'memory';
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-set-mode
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-keep
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1
  function getDeviceId(): string {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-check-shipped
    if (!followsConsent) {
      // Storage access is best-effort: the device plugin's setup runs inside `start()` and the
      // plugin loop has no error isolation. `localStorage` throws on an origin blocked from
      // storing data and on a full quota.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-shipped-read
      if (shippedDeviceId === undefined) {
        try {
          shippedDeviceId = localStorage.getItem(deviceKey) || undefined;
        } catch (error) {
          logger.logError(error);
        }
        if (shippedDeviceId === undefined) {
          // A generated id still identifies this page even when it cannot be persisted.
          shippedDeviceId = crypto.randomUUID();
          try {
            localStorage.setItem(deviceKey, shippedDeviceId);
          } catch (error) {
            logger.logError(error);
          }
        }
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-shipped-read
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-shipped-return
      return shippedDeviceId;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-shipped-return
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-check-shipped
    // Only before the store has started, in a client that started paused: made and held in memory,
    // nothing read or written, and the store's start can replace it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-make-before-start
    heldDeviceId ??= crypto.randomUUID();
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-make-before-start
    // Never read from browser storage here: only start and a switch to browser storage read it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-return-held
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-record
    return heldDeviceId;
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-record
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-return-held
  }

  // Where the stored session is valid and the stored pair accepted, it is taken over as the held one.
  function readStoredForSession(): { stored: TelemetrySession | undefined; verdict: Acceptance } {
    const sessionRaw = readSessionRaw();
    const recorded = readMarkers();
    // The device key is not read here: an empty session key beside markers is still a stored pair.
    const verdict = accept(sessionRaw !== null || recorded.raw !== null, recorded);
    return { stored: parseStoredSession(sessionRaw, config.sessionDuration), verdict };
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1
  function getSession(): TelemetrySession | undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-shipped
    if (!followsConsent) {
      try {
        return parseStoredSession(readSessionRaw(), config.sessionDuration);
      } catch {
        return undefined;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-shipped
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-memory
    if (mode !== 'storage' || paused || unsettled) {
      return heldWithinWindow();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-memory
    let read: ReturnType<typeof readStoredForSession>;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read
    try {
      read = readStoredForSession();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read
    // A failed session read on a record or a refresh is not logged.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read-failed
    catch {
      return heldWithinWindow();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read-failed
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-check-stored
    if (read.stored && (read.verdict === 'accepted' || read.verdict === 'adopted')) {
      // Tabs on the same storage under the same markers share one session.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-take-stored
      // While writes fail the stored copy lacks the activity since, so the same session keeps the later.
      const active = heldWithinWindow();
      heldSession =
        writeFailed && active?.id === read.stored.id && active.lastActivity > read.stored.lastActivity
          ? active
          : read.stored;
      return heldSession;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-take-stored
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-check-stored
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-held-after-failure
    if (read.verdict === 'absent' || writeFailed) {
      const held = heldWithinWindow();
      if (held) {
        return held;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-held-after-failure
    // The session plugin then refreshes, and the refresh decides whether the held one continues.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-none
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-none
  }

  // The refresh of the collector-only client: it reads and writes browser storage every time.
  // @cpt-algo:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1
  // @cpt-state:cpt-frontx-telemetry-state-event-collection-session:p2
  function refreshShipped() {
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-read-session
    const storedSession = getSession();
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-read-session
    // modify the session to update the last activity
    // A stored session that is still inside the inactivity window is continued; one that is
    // absent or expired yields undefined from the read above, so a new identity is minted here.
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-continue-session
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-session-expired
    // @cpt-begin:cpt-frontx-telemetry-state-event-collection-session:p2:inst-active-to-active
    const newSession: TelemetrySession = {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-mint-session
      // @cpt-begin:cpt-frontx-telemetry-state-event-collection-session:p2:inst-absent-to-active
      // @cpt-begin:cpt-frontx-telemetry-state-event-collection-session:p2:inst-expired-to-active
      id: storedSession?.id ?? crypto.randomUUID(),
      // @cpt-end:cpt-frontx-telemetry-state-event-collection-session:p2:inst-expired-to-active
      // @cpt-end:cpt-frontx-telemetry-state-event-collection-session:p2:inst-absent-to-active
      lastActivity: Date.now(),
      startTime: storedSession?.startTime ?? Date.now(),
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-mint-session
    };
    // @cpt-end:cpt-frontx-telemetry-state-event-collection-session:p2:inst-active-to-active
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-session-expired
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-continue-session

    // A failed write costs persisted continuity, not collection: it is reported and execution
    // continues.
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-write-session
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-check-write-error
    try {
      localStorage.setItem(sessionKey, JSON.stringify(newSession));
    } catch (saveError) {
      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-report-write-error
      logger.logError(saveError);
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-report-write-error
    }
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-check-write-error
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-write-session
  }

  // The refresh in memory: the held session continues within the window, or a new one is made.
  function refreshInMemory(now: number) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-continue
    const held = heldWithinWindow();
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-continue
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-new
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-return
    heldSession = held ? { ...held, lastActivity: now } : makeSession(now);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-return
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-new
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1
  function refreshSession() {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-shipped
    if (!followsConsent) {
      refreshShipped();
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-shipped
    const now = Date.now();
    // Before the store has started, in a client that started paused: in memory, nothing read or written.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-started
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    if (mode === 'not-started') {
      refreshInMemory(now);
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-started
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-memory
    if (mode !== 'storage' || paused || unsettled) {
      refreshInMemory(now);
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-memory
    let read: ReturnType<typeof readStoredForSession> | undefined;
    let readThrew = false;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read
    try {
      read = readStoredForSession();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read
    // A failed session read on a record or a refresh is not logged.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read-failed
    catch {
      readThrew = true;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read-failed
    const absent = read?.verdict === 'absent';
    let continued: TelemetrySession | undefined;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-stored
    if (read?.stored && (read.verdict === 'accepted' || read.verdict === 'adopted')) {
      continued = read.stored;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-stored
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-held
    else if (absent || writeFailed || readThrew) {
      continued = heldWithinWindow();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-held
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-new
    heldSession = continued
      ? { id: continued.id, startTime: continued.startTime, lastActivity: now }
      : makeSession(now);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-new
    // The markers this write records then sit beside this store's own pair, not another tab's identifiers,
    // also when the read threw and the stored pair is not known.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-absent-device
    const asked: WriteAsk = { session: true, device: absent || readThrew, overStale: absent, markersOnly: read?.verdict === 'adopted' };
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-absent-device
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-write
    write(asked);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-write
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-return
  }

  /**
   * Writes what was asked in browser-storage mode, the current markers last. Returns false when a
   * write or a removal failed; nothing written because of the mode is not a failure.
   */
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-write:p1
  function write(asked: WriteAsk): boolean {
    // Only browser-storage mode writes, and not during a pause, while unsettled or before the
    // client gave any markers, since a pair written without markers would look like an earlier version's.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-mode
    if (mode !== 'storage' || paused || unsettled || current === undefined) {
      return true;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-mode
    let ok = true;
    let wrote = false;
    let sessionWritten = false;
    let staleFailed = false;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-session
    if (asked.session && heldSession) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write
      try {
        localStorage.setItem(sessionKey, JSON.stringify(heldSession));
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-clear-session-failure
        writeFailed = false;
        sessionWritten = true;
        wrote = true;
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-clear-session-failure
      }
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch
      catch (error) {
        logger.logError('Telemetry: writing the session to browser storage failed.', error);
        writeFailed = true;
        staleFailed = true;
        ok = false;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-session
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-device
    if ((asked.device || (asked.session && deviceStillToWrite)) && heldDeviceId !== undefined) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write-device
      try {
        localStorage.setItem(deviceKey, heldDeviceId);
        wrote = true;
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write-device
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-clear-device-pending
        deviceStillToWrite = false;
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-clear-device-pending
      }
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch-device
      catch (error) {
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-log
        logger.logError('Telemetry: writing the device identifier to browser storage failed.', error);
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-log
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-remember
        deviceStillToWrite = true;
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-remember
        ok = false;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch-device
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-device
    // A session stored beside a pair that counts as absent is removed when no session of this
    // store replaces it, so the markers written below never sit beside another tab's session.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-remove-stale
    if (asked.overStale && !sessionWritten && !staleFailed) {
      try {
        localStorage.removeItem(sessionKey);
      } catch (error) {
        logger.logError('Telemetry: removing a stale stored session failed.', error);
        writeFailed = true;
        staleFailed = true;
        ok = false;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-remove-stale
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-stale-failed
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-give-up
    if (asked.overStale && staleFailed) {
      writeFailed = true;
      deviceStillToWrite = true;
      let removalError: unknown;
      let removalFailed = false;
      for (const key of [sessionKey, deviceKey, markersKey]) {
        try {
          localStorage.removeItem(key);
        } catch (error) {
          if (!removalFailed) {
            removalError = error;
          }
          removalFailed = true;
        }
      }
      if (removalFailed) {
        logger.logError('Telemetry: removing the stored identifiers failed; they stay in memory for the page.', removalError);
        givenUp = true;
        mode = 'memory';
      }
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-give-up
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-stale-failed
    // Written after the pair, and only when every write and removal of it succeeded.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-markers
    if (ok && (wrote || asked.markersOnly)) {
      try {
        localStorage.setItem(markersKey, JSON.stringify({ revocation: current.revocation, reset: current.reset }));
        adoptionUnmarked = false;
      } catch (error) {
        logger.logError('Telemetry: writing the identifier markers to browser storage failed.', error);
        writeFailed = true;
        ok = false;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-markers
    // The held values stay as they are either way.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-return
    return ok;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-return
  }

  // One operation with no knowledge of tabs.
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1
  function resetIdentity(origin: 'own' | 'found' = 'own') {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-check-closed
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-call
    if (mode === 'closed' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-call
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-before-start
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-pending
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-pending-again
    if (mode === 'not-started') {
      resetPending = true;
      if (origin === 'own') {
        unsettled = true;
      }
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-pending-again
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-pending
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-before-start
    const now = Date.now();
    // An own reset leaves the store unsettled; for a reset from another tab the client already gave
    // the reset marker read as the current one, so a pair recorded with an earlier one counts as absent.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-remember
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-own
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-found-while-unsettled
    if (origin === 'own') {
      unsettled = true;
    }
    resetApplied = true;
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-found-while-unsettled
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-own
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-remember
    // No session-start event is recorded for it, as for a session renewed after inactivity.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-make-pair
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-after-start
    // A client that holds no session yet makes none here, so before the first refresh the
    // session-start event is still recorded with the session that refresh makes.
    heldDeviceId = crypto.randomUUID();
    heldSession = heldSession && makeSession(now);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-make-pair
    // The reset causes this removal, not a failed read, so it happens during a pause too.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-paused
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-reset
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
    if (paused || origin === 'own') {
      removeKeys();
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-reset
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-paused
    // Nothing is written here: the state read of the same check or write may not be granted. The
    // write is owed to the handover of both markers that ends it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-check-storage
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
    if (mode === 'storage') {
      resetWriteOwed = true;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-check-storage
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-memory-remove
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    else {
      switchToMemory(true);
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-memory-remove
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-after-start
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-return
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-return
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1
  function destroy() {
    // A reset called before a start that never reached the store, such as one the consent source ended
    // by destroying the client: the stored pair is from before the reset, so it goes.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-pending-reset
    if (resetPending && mode === 'not-started' && followsConsent) {
      removeKeys();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-pending-reset
    // From here on nothing is read, written or removed; a session read gives the held session.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-close
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-close
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-close
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-destroy
    if (followsConsent) {
      mode = 'closed';
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-destroy
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-pause:p1:inst-pm-close
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-close
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-close
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-return
  }
}
