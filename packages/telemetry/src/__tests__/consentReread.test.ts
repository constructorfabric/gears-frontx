// Verifies the later reads after a consent message, cpt-frontx-telemetry-dod-consent-source-reread,
// through two clients linked on one channel stand-in. The receiving client's source can go on
// returning the earlier answer for a while, as `localStorage` can across browser processes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryUserId } from '../utils/eventTypes';
import { channelStandIn } from './helpers/channelStandIn';
import { storageStandIn } from './helpers/storageStandIn';

const built: { destroy: () => void }[] = [];
let storage: ReturnType<typeof storageStandIn>;
let channel: ReturnType<typeof channelStandIn>;

beforeEach(() => {
  vi.useFakeTimers();
  storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    telemetry.destroy();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function tab(initial: TelemetryConsentState, handlers: Partial<TelemetryConnector> = {}) {
  // What this tab's next read of the application's store returns.
  const visible = { answer: initial };
  const source = vi.fn(() => visible.answer);
  const states: TelemetryConsentState[] = [];
  const records: { name: string; user: TelemetryUserId | undefined }[] = [];
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      verbose: true,
      connectors: [
        {
          onRecord: (record) => void records.push({ name: record.name, user: record.context_user_id }),
          onConsentChange: (state) => void states.push(state),
        },
        handlers,
      ],
      consent: { source },
    },
    'production',
  );
  built.push(telemetry);
  telemetry.start();
  const instance = channel.instances.at(-1);
  const posts = () => channel.posts().filter((call) => call.instance === instance).length;
  return { telemetry, visible, source, states, records, posts };
}

// The first tab stores and announces `next`; the second still sees the earlier answer.
function changeInFirst(from: TelemetryConsentState, next: TelemetryConsentState, handlers?: Partial<TelemetryConnector>) {
  const a = tab(from);
  const b = tab(from, handlers);
  b.telemetry.identify('u1');
  b.source.mockClear();
  a.visible.answer = next;
  a.telemetry.setConsent(next);
  channel.deliverAll();
  return { a, b };
}

describe('the later reads after a consent message', () => {
  it.each([
    ['the first later read', 100],
    ['the second later read', 1000],
  ])('a denial the message came before is applied at %s', (_, delay) => {
    const { b } = changeInFirst('granted', 'denied');
    expect(b.states).toEqual(['granted']);
    vi.advanceTimersByTime(delay - 1);
    b.visible.answer = 'denied';
    vi.advanceTimersByTime(1);
    expect(b.states).toEqual(['granted', 'denied']);
    expect(storage.data.size).toBe(0);
    const passed = b.records.length;
    b.telemetry.logEvent('after');
    expect(b.records).toHaveLength(passed);
    expect(b.posts()).toBe(0);
  });

  it('a grant the message came before is applied, and what was held is passed once', () => {
    const { b } = changeInFirst('unknown', 'granted');
    b.telemetry.logEvent('held');
    expect(b.records).toEqual([]);
    b.visible.answer = 'granted';
    vi.advanceTimersByTime(5000);
    expect(b.states).toEqual(['unknown', 'granted']);
    expect(b.records.filter((record) => record.name === 'held')).toHaveLength(1);
    expect(b.posts()).toBe(0);
  });

  it('with nothing changed: two more reads, no connector call, no storage call and no further read', () => {
    const { b } = changeInFirst('granted', 'denied');
    const calls = storage.calls.length;
    vi.advanceTimersByTime(1000);
    expect(b.source).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(60_000);
    expect(b.source).toHaveBeenCalledTimes(3);
    expect(b.states).toEqual(['granted']);
    expect(storage.calls.length).toBe(calls);
    expect(b.posts()).toBe(0);
  });

  it('a denial the message read saw is applied once, and the later reads remove nothing again', () => {
    const a = tab('granted');
    const b = tab('granted');
    a.visible.answer = b.visible.answer = 'denied';
    a.telemetry.setConsent('denied');
    channel.deliverAll();
    expect(b.states).toEqual(['granted', 'denied']);
    const calls = storage.calls.length;
    vi.advanceTimersByTime(5000);
    expect(b.states).toEqual(['granted', 'denied']);
    expect(storage.calls.length).toBe(calls);
  });

  it('further messages start the later reads again, and do not add to them', () => {
    const { a, b } = changeInFirst('granted', 'denied');
    vi.advanceTimersByTime(50);
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('denied');
    channel.deliverAll();
    b.source.mockClear();
    vi.advanceTimersByTime(5000);
    expect(b.source).toHaveBeenCalledTimes(2);
  });

  it('a call a connector handler makes at a later read stays in its tab', () => {
    const holder: { b?: ReturnType<typeof tab> } = {};
    const { b } = changeInFirst('granted', 'denied', {
      onConsentChange: (state) => {
        if (state === 'denied') {
          holder.b?.telemetry.setConsent('denied');
          holder.b?.telemetry.resetIdentity();
        }
      },
    });
    holder.b = b;
    b.visible.answer = 'denied';
    vi.advanceTimersByTime(1000);
    expect(b.states).toEqual(['granted', 'denied']);
    expect(b.posts()).toBe(0);
  });

  it('destroy before the timer: the source is not read again', () => {
    const { b } = changeInFirst('granted', 'denied');
    b.telemetry.destroy();
    b.source.mockClear();
    b.visible.answer = 'denied';
    vi.advanceTimersByTime(5000);
    expect(b.source).not.toHaveBeenCalled();
    expect(b.states).toEqual(['granted']);
  });

  it('a destroy the source makes at the message read or at a later read ends the reads', () => {
    for (const at of [1, 2]) {
      const a = tab('granted');
      const b = tab('granted');
      let reads = 0;
      b.source.mockImplementation(() => {
        reads += 1;
        if (reads === at) {
          b.telemetry.destroy();
        }
        return at === reads ? 'denied' : 'granted';
      });
      a.telemetry.setConsent('denied');
      channel.deliverAll();
      vi.advanceTimersByTime(5000);
      expect(reads).toBe(at);
      expect(b.states).toEqual(['granted']);
    }
  });
});
