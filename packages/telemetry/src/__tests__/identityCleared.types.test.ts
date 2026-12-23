// Type tests for the `onIdentityCleared` configuration callback,
// cpt-frontx-telemetry-dod-consent-source-identity-cleared.
import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../index';
import type { TelemetryIdentityClearedReason } from '../index';

const base = {
  appName: 'app',
  appVersion: '1',
  connectors: [{}],
  consent: { consentSource: () => ({ state: 'unknown' as const, revocation: '', reset: '' }), consentWriter: () => undefined },
};

function positives() {
  const reasons: TelemetryIdentityClearedReason[] = ['consent-revoked', 'remote-reset'];
  const sync = createTelemetry({ ...base, onIdentityCleared: ({ reason }) => void reasons.push(reason) });
  const async = createTelemetry({ ...base, onIdentityCleared: async () => undefined });
  const withoutConnectors = createTelemetry({ appName: 'app', appVersion: '1', onIdentityCleared: () => undefined });
  return [sync, async, withoutConnectors];
}

function negatives() {
  // @ts-expect-error a reason outside the two values
  const reason: TelemetryIdentityClearedReason = 'user-logged-out';
  createTelemetry({
    ...base,
    onIdentityCleared: (event: { reason: 'consent-revoked' | 'remote-reset' | 'other' }) => {
      // @ts-expect-error the callback is not given a user identifier
      void event.userId;
    },
  });
  // @ts-expect-error the callback is a function
  createTelemetry({ ...base, onIdentityCleared: 'clear' });
  return [reason];
}

describe('onIdentityCleared type tests', () => {
  it('keeps the type-only cases out of the runtime', () => {
    expect(typeof positives).toBe('function');
    expect(typeof negatives).toBe('function');
  });
});
