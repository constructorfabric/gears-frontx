import { createTelemetry } from '../src/index';

// The page of the tab-reset end-to-end test: a client with one test connector, opened in two tabs
// of one browser context. The connector notes when a cleared identity reaches it, which is when a
// reset, this tab's own or one another tab announced, has been applied here.

type Pair = { device?: string; session?: string };

let last: Pair = {};
const applied: number[] = [];

const client = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  // The answer both tabs read: granted, as each tab sets before start.
  consent: { source: () => 'granted' },
  connectors: [
    {
      onRecord: (record) => {
        if (record.name === 'probe') {
          last = { device: record.context_device_id, session: record.context_session_id };
        }
      },
      onIdentityChange: (id) => {
        if (id === undefined) applied.push(Date.now());
      },
    },
  ],
});
client.setConsent('granted');
client.start();

window.__tabs = {
  ids: () => {
    client.logEvent('probe');
    return last;
  },
  reset: () => {
    const at = Date.now();
    client.resetIdentity();
    return at;
  },
  applied: () => applied.slice(),
};

declare global {
  interface Window {
    __tabs: { ids: () => Pair; reset: () => number; applied: () => number[] };
  }
}
