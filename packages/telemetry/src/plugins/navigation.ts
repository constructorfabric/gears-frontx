import type { TelemetryRecord, TelemetryRecordId } from '../utils/eventTypes';
import type { TelemetryPlugin, TelemetryPluginContext } from '../utils/types';

// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-builtin-context:p1
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-page-reference-cleared:p1
/**
 * `generation` reads the consent gate's generation, which a reset or a denial the client applies
 * changes. A page view kept from an earlier one belongs to the user before that change, so no later
 * record names it. `wasDropped` says whether the record path or the consent gate dropped a page view:
 * later records name the last one that was not dropped.
 */
export function navigationPlugin(
  generation: () => number = () => 0,
  wasDropped: (record: TelemetryRecord) => boolean = () => false,
): TelemetryPlugin {
  return {
    name: 'navigation',
    setup: (context: TelemetryPluginContext) => {
      let currentUrl: string | null = null;
      let currentPage: { id: TelemetryRecordId; generation: number } | null = null;
      let destroyed = false;
      const originalPushState = window.history.pushState;
      const originalReplaceState = window.history.replaceState;
      const wrappedPushState = wrap(originalPushState);
      const wrappedReplaceState = wrap(originalReplaceState);

      context.addHook('start', subscribe);
      context.addHook('destroy', unsubscribe);
      context.addHook('event', onEvent);

      function onEvent(record: TelemetryRecord) {
        if (record.name === 'page_view' || record.name === 'session_start') {
          return;
        }
        if (currentPage && currentPage.generation === generation()) {
          record.caused_by_id = currentPage.id;
        }
      }

      function trigger() {
        // A wrapper that could not be taken off the chain on destroy still runs on every call.
        if (destroyed || currentUrl === window.location.pathname) {
          return;
        }

        context.refreshSession();
        currentUrl = window.location.pathname;
        // Read before the event: a connector can reset the user or deny while it receives it.
        const taken = generation();
        const record = context.logEvent('page_view', { url: currentUrl });
        if (record && !wasDropped(record)) {
          currentPage = { id: record.id, generation: taken };
        }
      }

      function wrap(original: History['pushState']): History['pushState'] {
        return (...args) => {
          original.apply(window.history, args);
          trigger();
        };
      }

      function subscribe() {
        window.addEventListener('popstate', trigger);
        window.history.pushState = wrappedPushState;
        window.history.replaceState = wrappedReplaceState;
      }

      // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-unwind-history
      function unsubscribe() {
        destroyed = true;
        window.removeEventListener('popstate', trigger);

        // A method another client or tool wrapped after `start()` is not this client's to replace:
        // putting the original back would cut that wrapper off.
        if (window.history.pushState === wrappedPushState) {
          window.history.pushState = originalPushState;
        }
        if (window.history.replaceState === wrappedReplaceState) {
          window.history.replaceState = originalReplaceState;
        }
      }
      // @cpt-end:cpt-frontx-telemetry-algo-event-collection-destroy:p1:inst-unwind-history
    },
  };
}
