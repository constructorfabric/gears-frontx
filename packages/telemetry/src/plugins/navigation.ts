import { isThenable } from '../connectors/consentSource';
import type { TelemetryRecord, TelemetryRecordId } from '../utils/eventTypes';
import { describeThrown } from '../utils/hooks';
import type { TelemetryPlugin, TelemetryPluginContext } from '../utils/types';
import { limitText } from './autocapture/helpers';

/**
 * The client's internal path to its navigation plugin. The client creates one, gives it to the
 * plugin and to the events manager, and reads it for `reportContext()`. It is not part of the plugin
 * context, so no public method and no other plugin reaches it.
 */
export type PageLink = {
  /**
   * The last page view record that neither the record path nor the consent gate dropped on arrival,
   * with the generation it was made in; `null` before the first. Read through `currentPage`.
   */
  current: { id: TelemetryRecordId; generation: number } | null;
  /** The consent gate's current generation, which the client gives; the gate knows nothing of pages. */
  generation: () => number;
  /**
   * The page reference a microfrontend record states, beside the record and never a field of it:
   * the events manager sets it before enrichment, and the plugin reads it in place of `current`.
   */
  stated: WeakMap<TelemetryRecord, TelemetryRecordId | null>;
  /** Called after `current` is set, so the client tells the application its new report context. */
  changed: () => void;
};

export function createPageLink(generation: () => number = () => 0, changed: () => void = () => {}): PageLink {
  return { current: null, generation, stated: new WeakMap(), changed };
}

/**
 * The current page reference: the kept page view's identifier while its generation is the current
 * one. A reset or an applied denial starts a generation, so it clears the reference until the next
 * page view.
 */
// @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-page
export function currentPage(link: PageLink): TelemetryRecordId | null {
  const current = link.current;
  return current !== null && current.generation === link.generation() ? current.id : null;
}
// @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-report-context:p1:inst-ctx-page

/**
 * `wasDropped` says whether the record path or the consent gate dropped a page view: later records
 * name the last one that was not dropped. `notice` shows a development notice.
 */
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-builtin-context:p1
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-page-key:p1
// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-page-reference-cleared:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-page-reference:p1
export function navigationPlugin(
  link: PageLink = createPageLink(),
  wasDropped: (record: TelemetryRecord) => boolean = () => false,
  notice: (message: string) => void = () => {},
): TelemetryPlugin {
  return {
    name: 'navigation',
    setup: (context: TelemetryPluginContext) => {
      const pageKey = context.config.pageKey;
      // The page key of the last check; `null` before the first, so an empty key is a key.
      let currentKey: string | null = null;
      let readingKey = false;
      let keyNoticeShown = false;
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
        // A microfrontend record is caused by the page it was made on, as its entry states, and
        // by none when it states none; the current page view applies to every other record.
        // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-page
        const page = link.stated.has(record) ? link.stated.get(record) : currentPage(link);
        if (page) {
          record.caused_by_id = page;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record:p1:inst-mr-page
      }

      // The application's `pageKey` runs inside its own history call, so nothing it does escapes.
      // @cpt-algo:cpt-frontx-telemetry-algo-event-collection-page-key:p1
      function readPageKey(): string {
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-default
        if (pageKey === undefined) {
          return window.location.pathname;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-default
        readingKey = true;
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-call
        try {
          const key: unknown = pageKey(window.location);
          // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-string
          if (typeof key === 'string') {
            return limitText(key);
          }
          // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-string
          // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-not-string
          if (isThenable(key)) {
            key.then(undefined, () => undefined);
          }
          pageKeyFailed('returned a value that is not a string');
          // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-not-string
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-call
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-catch
        } catch (error) {
          pageKeyFailed(`threw: ${describeThrown(error)}`);
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-catch
        } finally {
          readingKey = false;
        }
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-fallback
        return window.location.pathname;
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-fallback
      }

      function pageKeyFailed(what: string): void {
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-notice
        const message = `The pageKey option ${what}; the path is used as the page key.`;
        context.logger.logError(`Telemetry: ${message}`);
        if (!keyNoticeShown) {
          keyNoticeShown = true;
          notice(message);
        }
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-notice
      }

      function trigger() {
        // A wrapper that could not be taken off the chain on destroy still runs on every call. A
        // navigation `pageKey` itself makes is not checked: checking it would call `pageKey` again.
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-guard
        if (destroyed || readingKey) {
          return;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-guard
        const key = readPageKey();
        // `pageKey` may have destroyed the client.
        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-compare
        if (destroyed || key === currentKey) {
          return;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-compare

        // @cpt-begin:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-page-view
        context.refreshSession();
        currentKey = key;
        // Read before the event: a connector can reset the user or deny while it receives it.
        const taken = link.generation();
        const record = context.logEvent('page_view', { url: key });
        // @cpt-end:cpt-frontx-telemetry-algo-event-collection-page-key:p1:inst-pk-page-view
        // A page view the record path or the gate dropped is not the reference: the last kept one stays.
        if (record && !wasDropped(record)) {
          link.current = { id: record.id, generation: taken };
          // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-page-view
          link.changed();
          // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-context-change:p1:inst-cx-page-view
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
