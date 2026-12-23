// The user of a microfrontend record, cpt-frontx-telemetry-dod-consent-gate-different-user-walk and
// cpt-frontx-telemetry-dod-consent-gate-different-user: the user is context the shell adds when it
// receives a microfrontend record. A record a microfrontend made while no user was known, handed over
// after an `identify` after anonymous use, which is no reset, carries that user. A record made under
// one user and handed over after an `identify` of another is never received: that identify is a
// reset, so the record's generation is older.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function wired() {
  const received: { name: string; user: unknown }[] = [];
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [{ onRecord: (record) => void received.push({ name: record.name, user: record.context_user_id }) }],
      consent: consentOptions(sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' })),
    } as TelemetryConfig,
    'production',
  ).start();
  const reporter = createTelemetryReporter<{ 'mfe.made': Record<string, never> }>({
    namespace: 'mfe',
    entryId: 'mfe-entry',
    send: (payload) => telemetry.receiveReport(payload),
    acceptsReportsSource: (listener) => listener(true),
    reportContext: () => telemetry.reportContext(),
  });
  const made = () => received.filter((record) => record.name === 'mfe.made');
  const close = () => {
    reporter.dispose();
    telemetry.destroy();
  };
  // Later than the client's start, so only the generation can keep a record out.
  vi.advanceTimersByTime(1);
  return { telemetry, reporter, made, close };
}

describe('the user a microfrontend record carries', () => {
  it('a record made while no user was known, handed over after identify(a), carries a', () => {
    const w = wired();
    w.reporter.record('mfe.made', {});
    w.telemetry.identify('a');
    w.reporter.flush();
    expect(w.made()).toEqual([{ name: 'mfe.made', user: 'a' }]);
    w.close();
  });

  it('a record made under a, handed over after identify(b), is never received', () => {
    const w = wired();
    w.telemetry.identify('a');
    w.reporter.record('mfe.made', {});
    w.telemetry.identify('b');
    w.reporter.flush();
    expect(w.made()).toEqual([]);
    w.close();
  });
});
