import { createTelemetry } from '../src/index';
import { createTelemetryReporter } from '../src/reporter';

// The page of the page-close end-to-end test: a shell client whose test connector posts what it
// holds with keepalive, and a reporter wired straight to the client's receiveReport, standing in
// for the template wiring.

type BillingEvents = {
  'billing.invoice_opened': { n: number; step: string };
};

type FlushPost = { seq: number; phase: 'visible' | 'hidden' | 'pagehide'; records: string[] };

let phase: FlushPost['phase'] = 'visible';
// Registered first, in the capture phase, so it runs before the reporter's and the shell's listeners.
document.addEventListener(
  'visibilitychange',
  () => {
    if (document.visibilityState === 'hidden') phase = 'hidden';
  },
  true,
);
window.addEventListener('pagehide', () => void (phase = 'pagehide'), true);

let held: string[] = [];
let seq = 0;

// The page's consent answer: a source and a writer over one localStorage key of this page.
const CONSENT_KEY = 'e2e_consent';
const consentSource = (): { state: 'unknown' | 'granted' | 'denied'; revocation: string; reset: string } => {
  const stored = localStorage.getItem(CONSENT_KEY);
  return stored === null ? { state: 'unknown', revocation: '', reset: '' } : JSON.parse(stored);
};
const consentWriter = (snapshot: { state: 'unknown' | 'granted' | 'denied'; revocation: string; reset: string }): void =>
  localStorage.setItem(CONSENT_KEY, JSON.stringify(snapshot));

const shell = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  // Nothing is stored at start; the page grants right after start.
  consent: { consentSource, consentWriter },
  connectors: [
    {
      onRecord: (record) => {
        if (record.name === 'billing.invoice_opened') {
          const data = record.data as { n: number; step: string };
          held.push(`${data.step}:${data.n}`);
        }
      },
      onFlush: () => {
        const body: FlushPost = { seq: (seq += 1), phase, records: held };
        held = [];
        void fetch('/collect', { method: 'POST', body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
      },
    },
  ],
}).start();
shell.setConsent('granted');

const reporter = createTelemetryReporter<BillingEvents>({
  namespace: 'billing',
  entryId: 'billing-mfe',
  send: (payload) => shell.receiveReport(payload),
  acceptsReportsSource: (listener) => {
    listener(true);
  },
  // Stands in for the template wiring: the shell client's report context, read for each record.
  reportContext: () => shell.reportContext(),
});

window.__e2e = {
  record: (n: number, step: string) => {
    reporter.record('billing.invoice_opened', { n, step });
  },
};

declare global {
  interface Window {
    __e2e: { record: (n: number, step: string) => void };
  }
}
