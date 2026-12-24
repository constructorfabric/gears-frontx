import { createTelemetry } from '../src/index';
import { createTelemetryReporter } from '../src/reporter';

// The page of the error-capture end-to-end test: a shell client with a test connector that keeps
// each record, and a reporter wired straight to the client's receiveReport. With `?loop` in the
// address, the connector also sends a request for each record that always fails, and neither
// catches nor returns it, so each failure becomes an unhandled rejection in the page.

const records: Array<Record<string, unknown>> = [];
const loop = new URLSearchParams(location.search).has('loop');

const shell = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  consent: { source: () => 'granted' },
  connectors: [
    {
      onRecord: (record) => {
        records.push(record as unknown as Record<string, unknown>);
        if (loop) {
          // The server closes the connection, so the request rejects.
          void fetch('/fail');
        }
      },
    },
  ],
}).start();

type BillingEvents = { 'billing.invoice_opened': { id: string } };

const reporter = createTelemetryReporter<BillingEvents>({
  namespace: 'billing',
  entryId: 'billing-mfe',
  send: (payload) => shell.receiveReport(payload),
  acceptsReportsSource: (listener) => {
    listener(true);
  },
});

window.__errorCapture = {
  records: () => JSON.parse(JSON.stringify(records)) as Array<Record<string, unknown>>,
  reporterCalls: () => {
    reporter.recordDialogOpened('invoice_edit');
    reporter.reportError('invoice_load_failed');
    reporter.flush();
  },
};

declare global {
  interface Window {
    __errorCapture: { records: () => Array<Record<string, unknown>>; reporterCalls: () => void };
  }
}
