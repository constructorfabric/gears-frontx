// A grant waiting in the consent gate's queue when a consent check's first successful read finds
// another tab's denial: FEATURE.md step `inst-chk-apply-denial` says every grant or unknown whose
// setConsent call was made before the tab learned of that denial is discarded, whatever it waits
// on - "however long the call waited in the consent gate's queue". This scenario queues the grant
// there: the client starts paused on a failed read, and the cleared-identity handler of a
// resetIdentity call asks for a grant (the gate is busy, so the call waits) and then triggers the
// first successful read that finds the denial, through either in-product route: a synchronous
// pagehide dispatch (page-hide check) or destroy() (destroy check, documented for a connector
// handler, services/telemetry.ts:1069-1072). The no-denial control shows the grant is kept when
// nothing was denied, so the red cases are caused by the denial and not by the route itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig } from '../utils/types';
import { sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';

const T0 = 1_800_000_000_000;
const baseConfig: TelemetryConfig = {
  appName: 'app',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
};
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'info', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  vi.useFakeTimers({ now: T0 });
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    try {
      telemetry.destroy();
    } catch {
      // A test that made a teardown step throw has asserted on it already.
    }
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function page(initial: Parameters<typeof sharedAnswer>[0] = {}) {
  const answer = sharedAnswer(initial);
  vi.stubGlobal('localStorage', storageStandIn().storage);
  const heard: TelemetryConsentState[] = [];
  const reached: string[] = [];
  const hook: { onCleared?: () => void; onDenied?: () => void } = {};
  const connector: TelemetryConnector = {
    onRecord: (record) => {
      reached.push(`rec:${record.name}`);
    },
    onConsentChange: (state) => {
      heard.push(state);
      if (state === 'denied') {
        const denied = hook.onDenied;
        hook.onDenied = undefined;
        denied?.();
      }
    },
    onIdentityChange: (id) => {
      reached.push(`id:${String(id)}`);
      if (id === null || id === undefined) {
        const cleared = hook.onCleared;
        hook.onCleared = undefined;
        cleared?.();
      }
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
  return { answer, client, heard, reached, hook };
}

// The start read fails; the source then recovers with a denial another tab stored.
async function pausedBeforeDenial() {
  const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
  p.answer.failReads('throw');
  const client = p.client();
  client.start();
  await settle();
  expect(p.heard).toEqual(['unknown']);
  p.answer.restoreReads();
  p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
  return { p, client };
}

describe('a grant waiting in the consent gate queue when the first successful read finds a denial', () => {
  it('tells connectors nothing: the check discards it before it runs and connectors hear denied only', async () => {
    const { p, client } = await pausedBeforeDenial();
    p.hook.onCleared = () => {
      client.setConsent('granted');
      window.dispatchEvent(new Event('pagehide'));
    };
    client.resetIdentity();
    await settle();
    // The grant was asked before the tab learned of the denial and waited in the gate's queue; the
    // page-hide check found the denial. It must not tell connectors granted (FEATURE.md
    // `inst-chk-apply-denial`: "however long the call waited in the consent gate's queue").
    expect(p.heard).toEqual(['unknown', 'denied']);
    expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
  });

  it('the same through the destroy check: a handler that grants and destroys hears denied only', async () => {
    const { p, client } = await pausedBeforeDenial();
    p.hook.onCleared = () => {
      client.setConsent('granted');
      client.destroy();
    };
    client.resetIdentity();
    await settle();
    // Second in-product route to the same window, with no dispatch: the destroy check runs inside
    // the gate operation with the grant queued (destroy from a connector handler is documented,
    // services/telemetry.ts:1063-1072). The grant was asked before the tab learned of the denial;
    // the check that found the denial must discard it before it runs.
    expect(p.heard).toEqual(['unknown', 'denied']);
    expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
  });

  it('control: without the handler grant the same first read ends the pause with denied', async () => {
    const { p, client } = await pausedBeforeDenial();
    client.resetIdentity();
    await settle();
    expect(p.heard).toEqual(['unknown', 'denied']);
    expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
  });

  it('control: a grant a connector handler asks for when it hears the denial is kept and takes effect', async () => {
    const { p, client } = await pausedBeforeDenial();
    p.hook.onCleared = () => {
      window.dispatchEvent(new Event('pagehide'));
    };
    p.hook.onDenied = () => client.setConsent('granted');
    client.resetIdentity();
    await settle();
    expect(p.heard).toEqual(['unknown', 'denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
  });

  it('control: the same handler grant and destroy with no denial stored is kept and no denial is told', async () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    p.answer.failReads('throw');
    const client = p.client();
    client.start();
    await settle();
    expect(p.heard).toEqual(['unknown']);
    p.answer.restoreReads();
    p.hook.onCleared = () => {
      client.setConsent('granted');
      try {
        client.destroy();
      } catch {
        // Asserted through the values below.
      }
    };
    client.resetIdentity();
    await settle();
    // Nothing was denied, so the same queued grant that the red cases must discard is kept: it is
    // told to connectors and stored, and no denial reaches them.
    expect(p.heard).toEqual(['unknown', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
    expect(p.answer.writes.map((write) => write.state)).toEqual(['granted']);
  });

  it('control: the ordinary handler grant with no wait and no dispatch does not reach the window', async () => {
    const { p, client } = await pausedBeforeDenial();
    p.hook.onCleared = () => {
      client.setConsent('granted');
      client.identify('user-1');
    };
    client.resetIdentity();
    await settle();
    // Negative space of the fix: with no pagehide and no destroy, the reset write first read (no
    // baseline) learns the denial before the queued grant runs, so the ordinary route ends denied
    // without the grant - the fix must not need to drop anything here and must not drop more.
    expect(p.heard).toEqual(['unknown', 'denied']);
    expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
    expect(p.reached).not.toContain('id:user-1');
  });

  it('control: a grant asked after the 1 s backup tick learned the denial is kept', async () => {
    const { p, client } = await pausedBeforeDenial();
    vi.advanceTimersByTime(1000);
    await settle();
    expect(p.heard).toEqual(['unknown', 'denied']);
    p.hook.onCleared = () => {
      client.setConsent('granted');
      client.identify('user-1');
    };
    client.resetIdentity();
    await settle();
    // The tab learned the denial before the handler asked (the backup check ended the pause), so
    // inst-chk-keep-unsaved keeps this grant: the fix must not over-drop grants asked after the
    // denial is learned.
    expect(p.heard).toEqual(['unknown', 'denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied', 'granted']);
    expect(p.reached).toContain('id:user-1');
  });
});
