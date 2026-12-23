import { createTelemetry } from '../src/index';
import type { TelemetryConsentSnapshot, TelemetryConsentState } from '../src/index';

// The page of the consent-change end-to-end test: a client whose consent source and writer keep the
// snapshot in `localStorage`, opened in two tabs of one browser context. The connector notes each
// consent state it is told and each record it receives. Tab messages work here; the tab-reset page
// drops them.

const ANSWER_KEY = 'app_consent';

const states: string[] = [];
const received: { name: string; user: unknown }[] = [];
let draftSize = 0;

const consentSource = (): TelemetryConsentSnapshot =>
  JSON.parse(localStorage.getItem(ANSWER_KEY) ?? '{"state":"unknown","revocation":"","reset":""}');
// With a draft size set, a large write goes to `localStorage` just before the snapshot, so a test can
// check that a consent change stored right after one reaches the other tab.
const consentWriter = (snapshot: TelemetryConsentSnapshot): void => {
  if (draftSize > 0) localStorage.setItem('app_draft', 'x'.repeat(draftSize));
  localStorage.setItem(ANSWER_KEY, JSON.stringify(snapshot));
};

const client = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  consent: { consentSource, consentWriter },
  connectors: [
    {
      onRecord: (record) => void received.push({ name: record.name, user: record.context_user_id }),
      onConsentChange: (state) => void states.push(state),
    },
  ],
});
client.start();

window.__consent = {
  answer: (state, size = 0) => {
    draftSize = size;
    client.setConsent(state);
  },
  identify: (id) => void client.identify(id),
  log: (name) => client.logEvent(name),
  states: () => states.slice(),
  received: () => received.slice(),
  storedKeys: () => ['telemetry_session', 'telemetry_device_id'].filter((key) => localStorage.getItem(key) !== null),
};

declare global {
  interface Window {
    __consent: {
      answer: (state: TelemetryConsentState, draftSize?: number) => void;
      identify: (id: string) => void;
      log: (name: string) => void;
      states: () => string[];
      received: () => { name: string; user: unknown }[];
      storedKeys: () => string[];
    };
  }
}
