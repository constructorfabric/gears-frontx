// Verifies step `inst-stop-if-destroyed` of cpt-frontx-telemetry-algo-connector-delivery-start: a
// client destroyed by application code that start calls leaves no listener behind and throws nothing.
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot, TelemetryPlugin } from '../utils/types';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';

type Client = ReturnType<typeof createTelemetryWithBuildKind>;
type Listener = [target: string, type: string, listener: unknown];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The listeners added to `window` and `document` from here on and not removed.
function openListeners(): Listener[] {
  const open: Listener[] = [];
  for (const [label, target] of [['window', window], ['document', document]] as [string, EventTarget][]) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => {
      open.push([label, type, listener]);
      add(type, listener, options);
    });
    vi.spyOn(target, 'removeEventListener').mockImplementation((type, listener, options) => {
      const at = open.findIndex(([l, t, fn]) => l === label && t === type && fn === listener);
      if (at >= 0) {
        open.splice(at, 1);
      }
      remove(type, listener, options);
    });
  }
  return open;
}

type Callbacks = {
  onSource?: (reads: number) => void;
  onWriter?: () => void;
  connector?: (destroy: () => void) => TelemetryConnector;
  plugin?: (destroy: () => void) => TelemetryPlugin;
};

function build(callbacks: Callbacks, state: TelemetryConsentSnapshot['state'] = 'granted'): Client {
  let stored: TelemetryConsentSnapshot = { state, revocation: 'r0', reset: 'x0' };
  let reads = 0;
  const destroy = () => telemetry.destroy();
  const telemetry: Client = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      connectors: [callbacks.connector?.(destroy) ?? { onRecord: () => {} }],
      consent: {
        consentSource: () => {
          reads += 1;
          callbacks.onSource?.(reads);
          return stored;
        },
        consentWriter: (next: TelemetryConsentSnapshot) => {
          stored = next;
          callbacks.onWriter?.();
        },
      },
    } as TelemetryConfig,
    'production',
  );
  if (callbacks.plugin) {
    telemetry.plugin(callbacks.plugin(destroy));
  }
  onTestFinished(() => telemetry.destroy());
  return telemetry;
}

const types = (open: Listener[]) => open.map(([target, type]) => `${target}:${type}`);

describe('destroy called while the reset called before start is stored', () => {
  it('a started client has the listeners this file looks for', () => {
    const open = openListeners();
    const telemetry = build({});
    telemetry.resetIdentity();
    telemetry.start();
    expect(types(open)).toEqual(
      expect.arrayContaining(['document:visibilitychange', 'window:pagehide', 'window:error', 'window:unhandledrejection']),
    );
    telemetry.destroy();
    expect(types(open)).toEqual([]);
  });

  it('from the consent writer: no listener stays and nothing throws', () => {
    const open = openListeners();
    const onWriter = vi.fn(() => telemetry.destroy());
    const telemetry: Client = build({ onWriter });
    telemetry.resetIdentity();
    expect(() => telemetry.start()).not.toThrow();
    expect(onWriter).toHaveBeenCalledTimes(1);
    expect(types(open)).toEqual([]);
    expect(() => settle()).not.toThrow();
    expect(types(open)).toEqual([]);
  });

  it('from the consent source: no listener stays and nothing throws', () => {
    const open = openListeners();
    let destroyedAt = 0;
    // The first read is the read at start; the second is the one that stores the reset.
    const telemetry: Client = build({
      onSource: (reads) => {
        if (reads === 2) {
          destroyedAt = reads;
          telemetry.destroy();
        }
      },
    });
    telemetry.resetIdentity();
    expect(() => telemetry.start()).not.toThrow();
    expect(destroyedAt).toBe(2);
    expect(types(open)).toEqual([]);
    expect(() => settle()).not.toThrow();
    expect(types(open)).toEqual([]);
  });
});

describe('destroy called from the other application code start calls', () => {
  it.each<[string, (destroyed: () => void) => Callbacks]>([
    ['the consent source at the read at start', (hit) => ({ onSource: (reads) => reads === 1 && hit() })],
    ['a consent handler', (hit) => ({ connector: (destroy) => ({ onConsentChange: () => (hit(), destroy()) }) })],
    ['an identity handler', (hit) => ({ connector: (destroy) => ({ onIdentityChange: () => (hit(), destroy()) }) })],
    ['a record handler', (hit) => ({ connector: (destroy) => ({ onRecord: () => (hit(), destroy()) }) })],
    ['a plugin setup', (hit) => ({ plugin: (destroy) => ({ name: 'p', setup: () => (hit(), destroy()) }) })],
    [
      'a start hook',
      (hit) => ({ plugin: (destroy) => ({ name: 'p', setup: ({ addHook }) => addHook('start', () => (hit(), destroy())) }) }),
    ],
    [
      'an event hook',
      (hit) => ({ plugin: (destroy) => ({ name: 'p', setup: ({ addHook }) => addHook('event', () => (hit(), destroy())) }) }),
    ],
  ])('from %s: no listener stays and nothing throws', (_label, callbacksOf) => {
    vi.stubGlobal('localStorage', storageStandIn().storage);
    const open = openListeners();
    const hit = vi.fn(() => telemetry.destroy());
    const telemetry: Client = build(callbacksOf(hit));
    telemetry.identify('alice');
    expect(() => telemetry.start()).not.toThrow();
    expect(hit).toHaveBeenCalled();
    expect(types(open)).toEqual([]);
    expect(() => settle()).not.toThrow();
    expect(types(open)).toEqual([]);
  });
});
