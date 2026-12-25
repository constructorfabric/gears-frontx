// Verifies the type half of cpt-frontx-telemetry-dod-interaction-error-events-client-calls and
// cpt-frontx-telemetry-dod-interaction-error-events-reporter-calls: no label parameter, the two
// action kinds only, and `undefined` returned.
import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../index';
import type { TelemetryActionKind } from '../index';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryActionKind as ReporterActionKind, TelemetryReportsSource } from '../reporter';
import { generationZero } from './helpers/report';

const source: TelemetryReportsSource = () => undefined;

function clientPositives() {
  const telemetry = createTelemetry({ appName: 'app', appVersion: '1' });
  const opened: undefined = telemetry.recordDialogOpened('delete_user');
  const closed: undefined = telemetry.recordDialogClosed('delete_user');
  const primary: undefined = telemetry.recordAction('invoice.save', 'primary');
  const destructive: undefined = telemetry.recordAction('delete_user.confirm', 'destructive');
  const error: undefined = telemetry.reportError('save_failed');
  const kind: TelemetryActionKind = 'primary';
  return [opened, closed, primary, destructive, error, kind];
}

function clientNegatives() {
  const telemetry = createTelemetry({ appName: 'app', appVersion: '1' });
  // @ts-expect-error no label parameter
  telemetry.recordAction('delete_user.confirm', 'destructive', 'Delete user');
  // @ts-expect-error no label parameter
  telemetry.recordDialogOpened('delete_user', 'Delete user');
  // @ts-expect-error no label parameter
  telemetry.recordDialogClosed('delete_user', 'Delete user');
  // @ts-expect-error an action kind other than the two values
  telemetry.recordAction('delete_user.confirm', 'secondary');
  // @ts-expect-error the kind is a string, not an Error
  telemetry.reportError(new Error('boom'));
  // @ts-expect-error no second parameter
  telemetry.reportError('save_failed', 'message');
}

function reporterPositives() {
  const reporter = createTelemetryReporter({ namespace: 'billing', entryId: 'billing-mfe', send: () => undefined, acceptsReportsSource: source, reportContext: generationZero });
  const opened: undefined = reporter.recordDialogOpened('invoice_edit');
  const closed: undefined = reporter.recordDialogClosed('invoice_edit');
  // The reporter entry names the action kind itself, for a microfrontend that imports only it.
  const kind: ReporterActionKind = 'primary';
  const action: undefined = reporter.recordAction('invoice.pay', kind);
  const error: undefined = reporter.reportError('invoice_load_failed');
  reporter.dispose();
  return [opened, closed, action, error];
}

function reporterNegatives() {
  const reporter = createTelemetryReporter({ namespace: 'billing', entryId: 'billing-mfe', send: () => undefined, acceptsReportsSource: source, reportContext: generationZero });
  // @ts-expect-error no label parameter
  reporter.recordAction('invoice.pay', 'primary', 'Pay');
  // @ts-expect-error no label parameter
  reporter.recordDialogOpened('invoice_edit', 'Edit invoice');
  // @ts-expect-error no label parameter
  reporter.recordDialogClosed('invoice_edit', 'Edit invoice');
  // @ts-expect-error an action kind other than the two values
  reporter.recordAction('invoice.pay', 'secondary');
  // @ts-expect-error the kind is a string, not an Error
  reporter.reportError(new Error('boom'));
}

describe('interaction and error call types', () => {
  it('compiles the correct calls and rejects the wrong ones at type level', () => {
    expect(typeof clientNegatives).toBe('function');
    expect(typeof reporterNegatives).toBe('function');
    expect(clientPositives().slice(0, 5)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(reporterPositives()).toEqual([undefined, undefined, undefined, undefined]);
  });
});
