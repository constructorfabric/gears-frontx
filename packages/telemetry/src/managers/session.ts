import type { IdentifierStore } from './identifierStore';

export type SessionManager = ReturnType<typeof createSessionManager>;

const REFRESH_DEBOUNCE_MS = 100;

// @cpt-algo:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-session:p1
// The session itself is read and refreshed by the identifier store, the only module that touches
// browser storage; this manager owns the activity listeners and the debounce.
export function createSessionManager(store: Pick<IdentifierStore, 'getSession' | 'refreshSession'>) {
  const refreshSessionDebounced = debounce(refreshSession, REFRESH_DEBOUNCE_MS);
  const refreshEvents = ['scroll', 'keydown', 'click'];

  return {
    start,
    destroy,
    getSession,
    refreshSession,
  };

  // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-debounce-refresh
  function debounce(fn: () => void, timeout: number) {
    let id: ReturnType<typeof setTimeout> | undefined;

    return Object.assign(
      function () {
        clearTimeout(id);
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-refresh-once
        id = setTimeout(() => fn(), timeout);
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-refresh-once
      },
      { cancel: () => clearTimeout(id) }
    );
  }
  // @cpt-end:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-debounce-refresh

  // This method is used to create a new session or update the last activity of the current session
  function start() {
    trackEvents();
  }

  function getSession() {
    return store.getSession();
  }

  function refreshSession() {
    store.refreshSession();
  }

  function trackEvents() {
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-attach-activity
    refreshEvents.forEach((event) => window.addEventListener(event, refreshSessionDebounced));
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-attach-activity
  }

  function destroy() {
    // Removal uses the same listener reference the attach used, or it would not match.
    // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-detach-activity
    refreshEvents.forEach((event) => window.removeEventListener(event, refreshSessionDebounced));
    // @cpt-end:cpt-frontx-telemetry-algo-event-collection-activity-observation:p2:inst-detach-activity
    // A refresh debounced just before teardown would otherwise fire after it.
    refreshSessionDebounced.cancel();
  }
}
