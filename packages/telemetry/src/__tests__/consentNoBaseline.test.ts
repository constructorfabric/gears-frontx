// The denial another tab stored survives a consent write of a tab that has no applied snapshot
// yet. A tab reaches that state in the product when the consent source's read at start fails
// (ADR/0005 pause: "no baseline until the first successful read"), the source can be read again
// later, and the application asks for a grant while the gate still pauses; the write's own read
// inside the lock is then that tab's first successful read. The control is the same write of a
// tab that did apply a snapshot at start: it is refused inside the lock, as ADR/0003 says a grant
// or unknown whose check finds another tab's denial is refused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig } from '../utils/types';
import { sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

const baseConfig: TelemetryConfig = {
  appName: 'app',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  verbose: true,
};

const built: { destroy: () => void }[] = [];

beforeEach(() => {
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'info', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    try {
      telemetry.destroy();
    } catch {
      // A test that made a teardown step throw has asserted on it already.
    }
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// One page: the shared stored answer, a storage stand-in and a client with application
// connectors, the consent source and the consent writer. `heard` is what its connector was told.
function page(initial: Parameters<typeof sharedAnswer>[0] = {}) {
  const answer = sharedAnswer(initial);
  const storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  const heard: TelemetryConsentState[] = [];
  const reached: string[] = [];
  const connector: TelemetryConnector = {
    onRecord: (record) => {
      reached.push(`rec:${record.name}`);
    },
    onConsentChange: (state) => {
      heard.push(state);
    },
    onIdentityChange: (id) => {
      reached.push(`id:${String(id)}`);
    },
  };
  const client = () => {
    const telemetry = createTelemetryWithBuildKind(
      {
        ...baseConfig,
        connectors: [connector],
        consent: { consentSource: answer.consentSource, consentWriter: answer.consentWriter },
      },
      'production',
    );
    built.push(telemetry);
    return telemetry;
  };
  return { answer, client, heard, reached };
}

describe('a consent write of a tab without an applied snapshot', () => {
  // The read at start fails: the gate pauses and the tab has no baseline. The source works again;
  // another tab stores a denial; this tab asks for a grant while its gate still pauses.
  it('does not store a grant over the denial another tab stored', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    p.answer.failReads('throw');
    const b = p.client();
    b.start();
    p.answer.restoreReads();
    // Another tab denies.
    p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    b.setConsent('granted');
    // The write waits for the lock; its read inside the lock is this tab's first successful one.
    expect(currentWebLocks()?.pending()).toBe(1);
    settle();
    expect(p.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
    expect(p.answer.writes).toEqual([]);
  });

  // The control: the tab applied the snapshot at start, so the write's read inside the lock
  // finds the changed revocation marker and is refused before the writer is called.
  it('refuses the same write inside the lock when the tab applied a snapshot at start', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const b = p.client();
    b.start();
    // Another tab denies.
    p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    b.setConsent('granted');
    expect(currentWebLocks()?.pending()).toBe(1);
    settle();
    expect(p.answer.writes).toEqual([]);
    expect(p.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
    expect(p.heard).toContain('denied');
  });
});
