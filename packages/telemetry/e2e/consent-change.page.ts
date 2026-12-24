import { createTelemetry } from '../src/index';
import type { TelemetryConsentState } from '../src/index';

// The page of the consent-change end-to-end test: a client whose consent source reads the answer
// the page stores in `localStorage`, opened in two tabs of one browser context. The connector notes
// each consent state it is told and each record it receives.

const ANSWER_KEY = 'app_consent';

const states: string[] = [];
const received: { name: string; user: unknown }[] = [];

const client = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  consent: { source: () => (localStorage.getItem(ANSWER_KEY) ?? 'unknown') as TelemetryConsentState },
  connectors: [
    {
      onRecord: (record) => void received.push({ name: record.name, user: record.context_user_id }),
      onConsentChange: (state) => void states.push(state),
    },
  ],
});
client.start();

window.__consent = {
  answer: (state, draftSize = 0) => {
    // A large write just before the answer makes the answer visible to the other tab later than
    // the message that announces it.
    if (draftSize > 0) localStorage.setItem('app_draft', 'x'.repeat(draftSize));
    localStorage.setItem(ANSWER_KEY, state);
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
