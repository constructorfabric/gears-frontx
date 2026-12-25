// A real reporter piped into a real client's receiver: what a microfrontend with no declared events
// sends is accepted and reaches a connector. Verifies
// cpt-frontx-telemetry-dod-interaction-error-events-reporter-calls and
// cpt-frontx-telemetry-dod-flow-events-reporter-tracker end to end.
import { expect, it, onTestFinished, vi } from 'vitest';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryRecord } from '../utils/eventTypes';
import { make, setup } from './helpers/gapClient';

setup();

it('delivers the dialog, action, error and flow records of a reporter with no catalog', () => {
  vi.useFakeTimers();
  const records: TelemetryRecord[] = [];
  const client = make({ connectors: [{ onRecord: (record: TelemetryRecord) => void records.push(record) }] }).start();
  const reporter = createTelemetryReporter({
    namespace: 'billing',
    entryId: 'billing-mfe',
    send: (payload) => client.receiveReport(JSON.parse(JSON.stringify(payload))),
    acceptsReportsSource: (listener) => listener(client.acceptsReports()),
    reportContext: () => client.reportContext(),
  });
  onTestFinished(() => void reporter.dispose());
  records.length = 0;
  // The microfrontend mounts after the millisecond the client started in.
  vi.advanceTimersByTime(1);
  reporter.recordDialogOpened('invoice_edit');
  reporter.recordDialogClosed('invoice_edit');
  reporter.recordAction('invoice.pay', 'primary');
  reporter.reportError('invoice_load_failed');
  reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] }).start();
  reporter.flush();
  expect(records.map((record) => record.name)).toEqual([
    'frontx.dialog_opened',
    'frontx.dialog_closed',
    'frontx.action_performed',
    'frontx.error_occurred',
    'frontx.flow_started',
  ]);
  for (const record of records) {
    expect(record.context_mfe_namespace).toBe('billing');
  }
});
