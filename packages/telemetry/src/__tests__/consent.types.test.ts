import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../index';
import type {
  TelemetryConfig,
  TelemetryConnector,
  TelemetryConsentOptions,
  TelemetryConsentSource,
  TelemetryConsentState,
} from '../index';

const base = { appName: 'app', appVersion: '1' };

// Positive cases: compile, and run harmlessly.
function positives() {
  const none: TelemetryConfig = { ...base };
  const both: TelemetryConfig = { ...base, consent: { unsetCountsAsGranted: true, holdWhileUnknown: false } };
  const empty: TelemetryConfig = { ...base, consent: {} };
  const options: TelemetryConsentOptions = { unsetCountsAsGranted: false };
  const connector: TelemetryConnector = {
    onConsentChange: (state: TelemetryConsentState) => {
      const known: 'unknown' | 'granted' | 'denied' = state;
      return void known;
    },
  };
  // The consent source: required with connectors, optional without them.
  const source: TelemetryConsentSource = () => 'unknown';
  const withSource: TelemetryConfig = { ...base, connectors: [connector], consent: { source } };
  const withSourceAndFlags: TelemetryConfig = {
    ...base,
    connectors: [connector],
    consent: { source: () => 'granted', unsetCountsAsGranted: true },
  };
  const noConnectorNoSource: TelemetryConfig = { ...base, connectors: [] };
  const noConnectorWithSource: TelemetryConfig = { ...base, consent: { source } };
  return [
    none,
    both,
    empty,
    options,
    connector,
    withSource,
    withSourceAndFlags,
    noConnectorNoSource,
    noConnectorWithSource,
    createTelemetry({ ...base, consent: { holdWhileUnknown: true } }),
    createTelemetry({ ...base, connectors: [connector], consent: { source } }),
  ];
}

// Negative cases: each line must fail to compile.
function negatives() {
  // @ts-expect-error 'yes' is not a consent state
  const bad: TelemetryConsentState = 'yes';
  // @ts-expect-error the consent option's flags are booleans, not strings
  const wrong: TelemetryConfig = { ...base, consent: { unsetCountsAsGranted: 'yes' } };
  const connector: TelemetryConnector = {
    // @ts-expect-error a state handler cannot take a number
    onConsentChange: (state: number) => void state,
  };
  // @ts-expect-error a connector needs a consent source
  const noSource: TelemetryConfig = { ...base, connectors: [connector] };
  // @ts-expect-error a connector needs a consent source, also beside the consent flags
  const flagsOnly: TelemetryConfig = { ...base, connectors: [connector], consent: { unsetCountsAsGranted: true } };
  // @ts-expect-error createTelemetry refuses connectors without a consent source
  const client = createTelemetry({ ...base, connectors: [connector] });
  // @ts-expect-error a consent source returns a consent state
  const wrongSource: TelemetryConsentSource = () => 'yes';
  // @ts-expect-error a consent source takes no argument
  const sourceWithArgument: TelemetryConsentSource = (_stored: string) => 'granted';
  return [bad, wrong, connector, noSource, flagsOnly, client, wrongSource, sourceWithArgument];
}

// The compile-time check is `npm run type-check:test`; the vitest case only keeps the functions referenced.
describe('consent types', () => {
  it('keeps the type-only cases out of the runtime', () => {
    expect(typeof positives).toBe('function');
    expect(typeof negatives).toBe('function');
  });
});
