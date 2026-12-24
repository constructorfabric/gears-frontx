import Bowser from 'bowser';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryPlugin, TelemetryPluginContext } from '../utils/types';
import type { IdentifierStore } from '../managers/identifierStore';

// @cpt-dod:cpt-frontx-telemetry-dod-event-collection-builtin-context:p1
// @cpt-flow:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1
// The device identifier comes from the identifier store. The collector-only client's store reads
// it from browser storage once, at this setup, and keeps it; a client with application connectors
// gets the store's current value on every record.
export function devicePlugin(store: Pick<IdentifierStore, 'getDeviceId'>): TelemetryPlugin {
  return {
    name: 'device',
    setup: (context: TelemetryPluginContext) => {
      const parsed = Bowser.getParser(window.navigator.userAgent);
      // Called here for its effect in the collector-only client: the one read of the stored device
      // identifier, or the making and writing of one, happens at setup and not on the first record.
      store.getDeviceId();

      context.addHook('event', onEvent);

      function onEvent(record: TelemetryRecord) {
        record.context_client_viewport_width = window.innerWidth;
        record.context_client_viewport_height = window.innerHeight;
        record.context_timezone_name = Intl.DateTimeFormat().resolvedOptions().timeZone;
        record.context_timezone_utc_offset = new Date().getTimezoneOffset();
        const os = parsed.getOS();
        record.context_os_name = os.name;
        record.context_os_version = os.version;
        const browser = parsed.getBrowser();
        record.context_client_name = browser.name;
        record.context_client_version = browser.version;
        record.context_os_platform = parsed.getPlatformType(true);
        // @cpt-begin:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-return
        record.context_device_id = store.getDeviceId();
        // @cpt-end:cpt-frontx-telemetry-flow-identifier-storage-returning-user:p1:inst-ru-return
        record.context_user_data = {
          app_platform: 'Web',
          mobile_web: window.matchMedia('(max-width: 720px)').matches,
          locale: navigator.language,
          session_duration: context.config.sessionDuration,
        };

        if (!record.context_language) {
          record.context_language = navigator.language;
        }
      }
    },
  };
}
