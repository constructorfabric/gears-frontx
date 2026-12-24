// The identifier store: the one module that reads, writes or removes the session key and the
// device key in browser storage. The session manager and the device plugin go through it.
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-reset:p1
// @cpt-state:cpt-frontx-telemetry-state-identifier-storage-mode:p1
// @cpt-state:cpt-frontx-telemetry-state-identifier-storage-reset:p2
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-shipped-without-connectors:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-mode-follows-consent:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-memory-start:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-switch-to-storage:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-switch-to-memory:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-denial-pair:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-device-identifier:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-session:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-identity-reset:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-storage-failure:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-single-owner:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-destroy:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-ordering:p1
// @cpt-dod:cpt-frontx-telemetry-dod-identifier-storage-checks-pass:p1
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-session:p1
import type { TelemetryConsentState } from '../connectors/types';
import { getSessionKey, parseStoredSession, isWithinWindow } from '../utils/sessionUtils';
import type { TelemetryLoggerService } from '../utils/logger';
import type { TelemetryConfigNormalized, TelemetrySession } from '../utils/types';
import { getLocalStorageKey } from '../utils/utils';

export type IdentifierStorageMode = 'not-started' | 'memory' | 'storage' | 'closed';

/** What a test on the store module reads; not part of the public API. */
export type IdentifierStoreInternals = {
  mode: IdentifierStorageMode;
  deviceId: string | undefined;
  session: TelemetrySession | undefined;
  resetMarker: 'none' | 'pending' | 'applied';
  resetTime: number | undefined;
  sessionWriteFailed: boolean;
  deviceStillToWrite: boolean;
};

export type IdentifierStore = {
  /** True in a client with application connectors: the mode follows the consent gate. */
  followsConsent: boolean;
  /** The consent gate's start pass gives the first mode. */
  start: (effective: TelemetryConsentState) => void;
  /**
   * The consent gate tells the effective state after every valid `setConsent`. `denial` says that
   * the call changed it to denied, which also replaces the session and the device identifier.
   */
  consentState: (effective: TelemetryConsentState, denial?: boolean) => void;
  /** Replaces the session and the device identifier. */
  resetIdentity: () => void;
  /** The consent gate's destroy drop closes the store. */
  destroy: () => void;
  getSession: () => TelemetrySession | undefined;
  refreshSession: () => void;
  getDeviceId: () => string;
  /** Internal accessor for the store's own tests. */
  internals: () => IdentifierStoreInternals;
};

export function createIdentifierStore(params: {
  config: TelemetryConfigNormalized;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  /** A client with at least one application connector. */
  followsConsent: boolean;
}): IdentifierStore {
  const { config, logger, followsConsent } = params;
  const sessionKey = getSessionKey(config.storagePrefix);
  const deviceKey = getLocalStorageKey('device_id', config.storagePrefix);

  let mode: IdentifierStorageMode = 'not-started';
  let heldDeviceId: string | undefined;
  let heldSession: TelemetrySession | undefined;
  let resetPending = false;
  let resetApplied = false;
  let resetTime: number | undefined;
  let sessionWriteFailed = false;
  let deviceStillToWrite = false;
  // The collector-only client reads the device identifier once, at the device plugin's setup.
  let shippedDeviceId: string | undefined;

  return {
    followsConsent,
    start,
    consentState,
    resetIdentity,
    destroy,
    getSession,
    refreshSession,
    getDeviceId,
    internals: () => ({
      mode,
      deviceId: followsConsent ? heldDeviceId : shippedDeviceId,
      session: heldSession,
      resetMarker: resetApplied ? 'applied' : resetPending ? 'pending' : 'none',
      resetTime,
      sessionWriteFailed,
      deviceStillToWrite,
    }),
  };

  // A denial counts as a reset here. The reset time is that of the last of either.
  // A stored session that started earlier than the reset time is from before the reset. One that
  // started at the reset time or later is taken: it is this client's own, or the session of
  // another tab that applied the same reset, and the tabs then share it.
  function absentUnderResetRule(session: TelemetrySession) {
    return resetTime !== undefined && session.startTime < resetTime;
  }

  function makeSession(now: number): TelemetrySession {
    return { id: crypto.randomUUID(), startTime: now, lastActivity: now };
  }

  function heldWithinWindow() {
    return heldSession !== undefined && isWithinWindow(heldSession, config.sessionDuration)
      ? heldSession
      : undefined;
  }

  /** Reads and parses the stored session record; throws when the read throws. */
  function readStoredSession() {
    return parseStoredSession(localStorage.getItem(sessionKey), config.sessionDuration);
  }

  /**
   * Reads both keys for a switch to browser storage, each on its own: a read that throws is
   * logged and that value counts as not stored, whatever the other read gave.
   */
  function readStoredPair() {
    let storedDeviceId: string | null = null;
    let storedSession: TelemetrySession | undefined;
    // What an earlier page load stored under a grant is found here.
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-user-returns
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read-failed
    try {
      storedDeviceId = localStorage.getItem(deviceKey);
    } catch (error) {
      logger.logError('Telemetry: reading the stored device identifier failed.', error);
    }
    try {
      storedSession = readStoredSession();
    } catch (error) {
      logger.logError('Telemetry: reading the stored session failed.', error);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read-failed
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-read
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-user-returns
    return { storedDeviceId, storedSession };
  }

  // The new pair of a reset or a denial. From here on no stored device identifier is taken over and a
  // stored session from before this moment is absent. A client that holds no session yet, before the
  // first refresh, makes none: that refresh makes it, and the session-start event is recorded.
  function replaceHeldPair() {
    const now = Date.now();
    resetApplied = true;
    resetTime = now;
    heldDeviceId = crypto.randomUUID();
    heldSession = heldSession && makeSession(now);
  }

  function removeKeys(keys = [sessionKey, deviceKey]) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove-failed
    for (const key of keys) {
      try {
        localStorage.removeItem(key);
      } catch (error) {
        logger.logError('Telemetry: removing a stored identifier failed.', error);
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove-failed
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1:inst-sm-remove
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-start:p1
  function start(effective: TelemetryConsentState) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-closed
    if (mode !== 'not-started' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-pending-reset
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply-at-start
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-before-start
    const resetAtStart = resetPending;
    if (resetAtStart) {
      resetPending = false;
      resetApplied = true;
      resetTime = Date.now();
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-before-start
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply-at-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-pending-reset
    // A denied start is a denial the client applies: the pair made below is not the stored one, and
    // a later grant takes up none from before it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-denied
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-denied-start
    if (effective === 'denied') {
      resetApplied = true;
      resetTime = Date.now();
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-denied-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-denied
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-granted
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-start
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-start
    if (effective === 'granted') {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-start-storage
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-storage
      const written = switchToStorage();
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-storage
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-start-storage
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-reset-write-failed
      if (resetAtStart && !written) {
        removeKeys();
        deviceStillToWrite = true;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-reset-write-failed
      // Start can stop before the first refresh, which would otherwise be what replaces the session
      // from before the reset; the next page load would take that session up.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-reset-session
      if (resetAtStart && written && heldSession === undefined) {
        removeKeys([sessionKey]);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-reset-session
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-granted
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-not-granted
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-remove-keys
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-memory
      switchToMemory();
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-remove-keys
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-make-device
      heldDeviceId = crypto.randomUUID();
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-make-device
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-no-session
      heldSession = undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-no-session
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-start-memory
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-check-not-granted
    // Either branch set the mode, so the store has left not started.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-mark-started
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-return
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-start:p1:inst-st-mark-started
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1
  function consentState(effective: TelemetryConsentState, denial = false) {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-closed
    if (mode === 'closed' || !followsConsent) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-started
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-consent-before-start
    if (mode === 'not-started') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-consent-before-start
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-started
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-granted
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-set-consent
    if (effective === 'granted') {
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
    // In memory already, this removes both keys again, also when the client never had a grant.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-not-granted
    // Only a change to denied replaces the held pair; a change to unknown keeps it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-new-pair
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-denial
    if (denial) {
      replaceHeldPair();
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-denial
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-new-pair
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-to-memory
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-memory
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-not-granted
    switchToMemory();
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-not-granted
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-memory
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-to-memory
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-check-not-granted
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-set-consent
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-consent-state:p1:inst-cs-return
  }

  /** Returns false when a write it made failed. */
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1
  function switchToStorage(): boolean {
    let written = true;
    // Set before any write below: the write writes nothing outside browser-storage mode.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-set-mode
    mode = 'storage';
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-set-mode
    const { storedDeviceId, storedSession } = readStoredPair();
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-device
    if (storedDeviceId && !resetApplied) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-device
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      heldDeviceId = storedDeviceId;
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-device
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-device
    // A client that has applied a reset cannot tell whether the stored one is from before it.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-own-device
    else {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-make-device
      heldDeviceId ??= crypto.randomUUID();
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-make-device
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-device
      written = write({ device: true }) && written;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-device
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-own-device
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-session
    if (storedSession && !absentUnderResetRule(storedSession)) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-session
      // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      heldSession = storedSession;
      // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-take-over
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-take-session
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-session
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-held-session
    else if (heldSession) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-session
      written = write({ session: true }) && written;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-write-session
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-check-held-session
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-return
    return written;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage:p1:inst-sw-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory:p1
  function switchToMemory() {
    removeKeys();
    // The switch itself changes neither held value.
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
    // Never read from browser storage here: only start and a switch to browser storage read it.
    // The start gives the store a device identifier before any plugin asks. A caller that asks
    // without a start, which the client never does, still gets a value and not none.
    heldDeviceId ??= crypto.randomUUID();
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-return-held
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-record
    return heldDeviceId;
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-record
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-device-identifier:p1:inst-dv-return-held
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1
  function getSession(): TelemetrySession | undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-shipped
    if (!followsConsent) {
      try {
        return readStoredSession();
      } catch {
        return undefined;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-shipped
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-memory
    if (mode !== 'storage') {
      return heldWithinWindow();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-memory
    let stored: TelemetrySession | undefined;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read
    try {
      stored = readStoredSession();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read
    // A failed session read on a record or a refresh is not logged.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read-failed
    catch {
      return heldWithinWindow();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-read-failed
    const storedAbsent = stored !== undefined && absentUnderResetRule(stored);
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-check-stored
    if (stored && !storedAbsent) {
      // Tabs on the same storage share one session.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-take-stored
      // While writes fail the stored copy lacks the activity since, so the same session keeps the later.
      const active = heldWithinWindow();
      heldSession =
        sessionWriteFailed && active?.id === stored.id && active.lastActivity > stored.lastActivity
          ? active
          : stored;
      return heldSession;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-take-stored
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-check-stored
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-read:p1:inst-sr-held-after-failure
    if (storedAbsent || sessionWriteFailed) {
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

  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1
  function refreshSession() {
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-shipped
    if (!followsConsent) {
      refreshShipped();
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-shipped
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-started
    if (mode === 'not-started') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-started
    const now = Date.now();
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-memory
    if (mode !== 'storage') {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-continue
      const held = heldWithinWindow();
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-continue
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-new
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-return
      heldSession = held ? { ...held, lastActivity: now } : makeSession(now);
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-return
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-memory-new
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-check-memory
    let stored: TelemetrySession | undefined;
    let readThrew = false;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read
    try {
      stored = readStoredSession();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read
    // A failed session read on a record or a refresh is not logged.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read-failed
    catch {
      readThrew = true;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-read-failed
    const storedAbsent = stored !== undefined && absentUnderResetRule(stored);
    let continued: TelemetrySession | undefined;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-stored
    if (stored && !storedAbsent) {
      continued = stored;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-stored
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-held
    else if (storedAbsent || sessionWriteFailed || readThrew) {
      continued = heldWithinWindow();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-continue-held
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-new
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-write
    heldSession = continued
      ? { id: continued.id, startTime: continued.startTime, lastActivity: now }
      : makeSession(now);
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-new
    write({ session: true });
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-write
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-session-refresh:p1:inst-sf-return
  }

  /** Writes what was asked in browser-storage mode. Returns false when a write failed. */
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-write:p1
  function write(asked: { session?: boolean; device?: boolean }): boolean {
    let written = true;
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-mode
    if (mode !== 'storage') {
      return written;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-mode
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-session
    if (asked.session && heldSession) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write
      try {
        localStorage.setItem(sessionKey, JSON.stringify(heldSession));
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write
        // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-clear-session-failure
        sessionWriteFailed = false;
        // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-clear-session-failure
      }
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch
      catch (error) {
        logger.logError('Telemetry: writing the session to browser storage failed.', error);
        sessionWriteFailed = true;
        written = false;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-session
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-device
    if ((asked.device || (asked.session && deviceStillToWrite)) && heldDeviceId !== undefined) {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-write-device
      try {
        localStorage.setItem(deviceKey, heldDeviceId);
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
        written = false;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-catch-device
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-check-device
    // The held values stay as they are either way.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-return
    return written;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-write:p1:inst-wr-return
  }

  // One operation with no knowledge of tabs.
  // @cpt-algo:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1
  function resetIdentity() {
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
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-pending-again
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-pending
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-before-start
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-before-start
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-remember
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-again
    // No session-start event is recorded for it, as for a session renewed after inactivity.
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-make-pair
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-reset:p1:inst-rs-after-start
    replaceHeldPair();
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-make-pair
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-again
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-reset:p2:inst-rm-apply
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-remember
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-check-storage
    if (mode === 'storage') {
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write
      // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
      const written = write({ session: true, device: true });
      // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-storage-storage
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write
      // Browser storage keeps no pair from before the reset; the next refresh writes the new one.
      // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write-failed
      if (!written) {
        removeKeys();
        sessionWriteFailed = true;
        deviceStillToWrite = true;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-write-failed
    }
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-check-storage
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-identity-reset:p1:inst-ir-memory-remove
    // @cpt-begin:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-memory-memory
    else {
      switchToMemory();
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
    // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-destroy
    if (followsConsent) {
      mode = 'closed';
    }
    // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-follow-consent:p1:inst-fc-destroy
    // @cpt-end:cpt-frontx-telemetry-state-identifier-storage-mode:p1:inst-md-close
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-close
    // @cpt-begin:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-identifier-storage-destroy:p1:inst-ds-return
  }
}
