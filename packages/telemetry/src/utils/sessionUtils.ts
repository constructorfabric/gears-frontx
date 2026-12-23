import type { TelemetrySession } from './types';
import { getLocalStorageKey } from './utils';

// How much later than now a stored time may be, for a small correction of the system clock.
const CLOCK_SLACK_MS = 1000;

function isTimeStamp(time: unknown): time is number {
  return typeof time === 'number' && Number.isFinite(time) && time > 0;
}

function isPastTimeStamp(time: unknown) {
  return isTimeStamp(time) && time <= Date.now() + CLOCK_SLACK_MS;
}

export function getSessionKey(storageKey?: string) {
  return getLocalStorageKey('session', storageKey);
}

/** Whether the session's last activity is less than the session duration ago. */
export function isWithinWindow(session: TelemetrySession, sessionDuration: number) {
  // This is where the inactivity window is decided: an expired session reads as absent, which is
  // what makes the caller mint a new identity rather than resume this one.
  // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-check-window-elapsed
  // @cpt-begin:cpt-frontx-telemetry-state-event-collection-session:p2:inst-active-to-expired
  return isTimeStamp(session.lastActivity) && session.lastActivity > Date.now() - sessionDuration;
  // @cpt-end:cpt-frontx-telemetry-state-event-collection-session:p2:inst-active-to-expired
  // @cpt-end:cpt-frontx-telemetry-algo-event-collection-session-refresh:p1:inst-check-window-elapsed
}

/**
 * The stored session record when it is valid: a string identifier, both times timestamps not later
 * than now, and inside the inactivity window. A value that is not JSON is not a valid record; it never throws.
 */
export function parseStoredSession(
  sessionRaw: string | null,
  sessionDuration: number,
): TelemetrySession | undefined {
  let session: TelemetrySession | null = null;
  try {
    session = sessionRaw ? (JSON.parse(sessionRaw) as TelemetrySession) : null;
  } catch {
    return;
  }

  if (!session) {
    return;
  }

  const fields: (keyof TelemetrySession)[] = ['id', 'lastActivity', 'startTime'];
  const hasFields = fields.every((field) => Object.prototype.hasOwnProperty.call(session, field));

  // if the session is missing any of the required fields, return null
  if (!hasFields) return;

  // The identifier goes onto records, so any other stored value counts as no session.
  if (typeof session.id !== 'string' || session.id === '') return;

  // Both times must be timestamps not later than now, so a stored session never outlives its window.
  if (!isPastTimeStamp(session.startTime) || !isPastTimeStamp(session.lastActivity)) return;

  // if the session has already ended, return null
  if (!isWithinWindow(session, sessionDuration)) return;

  return session;
}
