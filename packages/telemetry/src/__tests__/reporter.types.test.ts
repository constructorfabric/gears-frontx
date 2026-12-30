import { describe, expect, it } from 'vitest';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportsSource } from '../reporter';
import { generationZero } from './helpers/report';

const source: TelemetryReportsSource = () => undefined;
const base = {
  entryId: 'billing-mfe',
  send: () => undefined,
  acceptsReportsSource: source,
  reportContext: generationZero,
};

type BillingCatalog = {
  'billing.invoice_opened': { invoiceId: string };
  'billing.invoice_paid': { invoiceId: string; amount: number };
};

type MixedCatalog = { 'a.x': { v: number }; 'b.y': { v: number } };

function positives() {
  const reporter = createTelemetryReporter<BillingCatalog>({
    ...base,
    namespace: 'billing',
  });
  reporter.record('billing.invoice_opened', { invoiceId: 'a1' });
  reporter.record('billing.invoice_paid', { invoiceId: 'a1', amount: 3 });
  reporter.flush();
  reporter.dispose();
  createTelemetryReporter<BillingCatalog>({ ...base, namespace: 'billing', catalogVersion: 'v7' });
  createTelemetryReporter({ ...base, namespace: 'billing' }).recordDialogOpened('invoice_edit');
  return reporter;
}

function negatives() {
  // @ts-expect-error the catalog version is a string
  createTelemetryReporter<BillingCatalog>({ ...base, namespace: 'billing', catalogVersion: 7 });
  // @ts-expect-error a microfrontend catalog with an upper-case name
  createTelemetryReporter<{ 'billing.Invoice_opened': { x: 1 } }>({ ...base, namespace: 'billing' });
  // @ts-expect-error catalog names do not start with the namespace the option demands
  createTelemetryReporter<MixedCatalog>({ ...base, namespace: 'a' });
  // @ts-expect-error the namespace option does not match the catalog
  createTelemetryReporter<BillingCatalog>({ ...base, namespace: 'shipping' });
  // @ts-expect-error the namespace option is required without a catalog
  createTelemetryReporter({ ...base });
  // @ts-expect-error the namespace option is required with a catalog
  createTelemetryReporter<BillingCatalog>({ ...base });

  const reporter = createTelemetryReporter<BillingCatalog>({
    ...base,
    namespace: 'billing',
  });
  // @ts-expect-error undeclared name
  reporter.record('billing.unknown', { invoiceId: 'a1' });
  // @ts-expect-error data of the wrong shape
  reporter.record('billing.invoice_opened', { invoiceId: 1 });
  // @ts-expect-error no identify member
  void reporter.identify;
  // @ts-expect-error no reset member
  void reporter.reset;
  // @ts-expect-error no setConsent member
  void reporter.setConsent;
  // @ts-expect-error no resetIdentity member
  void reporter.resetIdentity;
  const { reportContext: _omitted, ...withoutContext } = base;
  // @ts-expect-error the report-context function is required
  createTelemetryReporter<BillingCatalog>({ ...withoutContext, namespace: 'billing' });
  // @ts-expect-error it returns the shell client's report context, a generation and a page reference
  createTelemetryReporter<BillingCatalog>({ ...base, namespace: 'billing', reportContext: () => ({ generation: '0', page: null }) });
}

describe('reporter types', () => {
  it('compiles a correct call and rejects the wrong ones at type level', () => {
    expect(typeof positives).toBe('function');
    expect(typeof negatives).toBe('function');
  });
});
