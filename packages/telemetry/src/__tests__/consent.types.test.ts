import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../index';
import type {
  TelemetryConfig,
  TelemetryConnector,
  TelemetryConsentOptions,
  TelemetryConsentSnapshot,
  TelemetryConsentSource,
  TelemetryConsentState,
  TelemetryConsentWriter,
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
  // The consent source and writer: both required with connectors, optional without them.
  const consentSource: TelemetryConsentSource = () => ({ state: 'unknown', revocation: '', reset: '' });
  const consentWriter: TelemetryConsentWriter = (snapshot: TelemetryConsentSnapshot) => void snapshot;
  const withSource: TelemetryConfig = { ...base, connectors: [connector], consent: { consentSource, consentWriter } };
  const withSourceAndFlags: TelemetryConfig = {
    ...base,
    connectors: [connector],
    consent: {
      consentSource: () => ({ state: 'granted', revocation: 'r', reset: 'x' }),
      consentWriter,
      unsetCountsAsGranted: true,
    },
  };
  const noConnectorNoSource: TelemetryConfig = { ...base, connectors: [] };
  const noConnectorWithSource: TelemetryConfig = { ...base, consent: { consentSource, consentWriter } };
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
    createTelemetry({ ...base, connectors: [connector], consent: { consentSource, consentWriter } }),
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
  const consentSource: TelemetryConsentSource = () => ({ state: 'unknown', revocation: '', reset: '' });
  const consentWriter: TelemetryConsentWriter = () => undefined;
  // @ts-expect-error a connector needs a consent source and a consent writer
  const noSource: TelemetryConfig = { ...base, connectors: [connector] };
  // @ts-expect-error a connector needs a consent source, also beside the consent flags and a writer
  const flagsOnly: TelemetryConfig = { ...base, connectors: [connector], consent: { consentWriter, unsetCountsAsGranted: true } };
  // @ts-expect-error a connector needs a consent writer beside the source
  const noWriter: TelemetryConfig = { ...base, connectors: [connector], consent: { consentSource } };
  // @ts-expect-error createTelemetry refuses connectors without a consent source
  const client = createTelemetry({ ...base, connectors: [connector] });
  // @ts-expect-error a consent source returns a snapshot, not a state
  const wrongSource: TelemetryConsentSource = () => 'granted';
  // @ts-expect-error a snapshot carries both markers
  const noMarkers: TelemetryConsentSource = () => ({ state: 'granted' });
  // @ts-expect-error a consent source takes no argument
  const sourceWithArgument: TelemetryConsentSource = (_stored: string) => ({ state: 'granted', revocation: '', reset: '' });
  // @ts-expect-error a consent writer takes one snapshot
  const writerWithState: TelemetryConsentWriter = (_state: 'granted') => undefined;
  return [bad, wrong, connector, noSource, flagsOnly, noWriter, client, wrongSource, noMarkers, sourceWithArgument, writerWithState];
}

// The compile-time check is `npm run type-check:test`; the vitest case only keeps the functions referenced.
describe('consent types', () => {
  it('keeps the type-only cases out of the runtime', () => {
    expect(typeof positives).toBe('function');
    expect(typeof negatives).toBe('function');
  });
});
