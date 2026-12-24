import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createTelemetry } from '../index';
import type { TelemetryApiPayload } from '../utils/eventTypes';
import { createMemoryStorage } from './helpers/memoryStorage';

describe('history wrapping', () => {
  const fetchMock = vi.fn();
  const nativePushState = window.history.pushState;
  const nativeReplaceState = window.history.replaceState;

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    window.history.pushState = nativePushState;
    window.history.replaceState = nativeReplaceState;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function startClient(name: string) {
    return createTelemetry({
      appName: name,
      appVersion: '1.0.0',
      url: `https://collector.example/${name}`,
      storagePrefix: name,
    }).start();
  }

  /** Paths of the page views the named client has sent since the last `fetchMock.mockClear()`. */
  function sentPageViews(name: string): string[] {
    vi.runAllTimers();
    return fetchMock.mock.calls
      .filter(([url]) => url === `https://collector.example/${name}`)
      .flatMap(([, init]) => (JSON.parse(init.body) as TelemetryApiPayload).records)
      .filter((record) => record.value.name === 'page_view')
      .map((record) => JSON.parse((record.value.data as { url: string }).url));
  }

  test('should put the original methods back on destroy', () => {
    const client = startClient('a');
    expect(window.history.pushState).not.toBe(nativePushState);

    client.destroy();

    expect(window.history.pushState).toBe(nativePushState);
    expect(window.history.replaceState).toBe(nativeReplaceState);
  });

  test('should keep a later client recording after an earlier one is destroyed', () => {
    const a = startClient('a');
    const b = startClient('b');
    a.destroy();
    fetchMock.mockClear();

    window.history.pushState({}, '', '/pushed');
    window.history.replaceState({}, '', '/replaced');

    expect(sentPageViews('b')).toEqual(['/pushed', '/replaced']);
    expect(sentPageViews('a')).toEqual([]);
    b.destroy();
  });

  test('should keep an earlier client recording after a later one is destroyed', () => {
    const a = startClient('a');
    const b = startClient('b');
    b.destroy();
    fetchMock.mockClear();

    window.history.pushState({}, '', '/pushed');

    expect(sentPageViews('a')).toEqual(['/pushed']);
    expect(sentPageViews('b')).toEqual([]);
    a.destroy();
  });

  test.each([
    ['first started first', ['a', 'b'], false],
    ['last started first', ['b', 'a'], true],
  ] as const)('should do nothing on a navigation after both are destroyed, %s', (_case, order, unwound) => {
    const clients = { a: startClient('a'), b: startClient('b') };
    order.forEach((name) => clients[name].destroy());
    vi.runAllTimers();
    fetchMock.mockClear();
    localStorage.clear();

    window.history.pushState({}, '', '/pushed');
    window.history.replaceState({}, '', '/replaced');
    vi.runAllTimers();

    expect(window.location.pathname).toBe('/replaced');
    expect(localStorage.length).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    if (unwound) {
      expect(window.history.pushState).toBe(nativePushState);
      expect(window.history.replaceState).toBe(nativeReplaceState);
    }
  });

  test('should leave a wrapper another tool installed after start in place', () => {
    const client = startClient('a');
    const seen: unknown[] = [];
    const wrapped = window.history.pushState;
    const toolPushState: typeof wrapped = (...args) => {
      seen.push(args[2]);
      wrapped.apply(window.history, args);
    };
    window.history.pushState = toolPushState;

    client.destroy();
    vi.runAllTimers();
    fetchMock.mockClear();
    localStorage.clear();
    window.history.pushState({}, '', '/tool');
    vi.runAllTimers();

    expect(window.history.pushState).toBe(toolPushState);
    // Each method is judged on its own: nothing wrapped `replaceState` after start.
    expect(window.history.replaceState).toBe(nativeReplaceState);
    expect(seen).toEqual(['/tool']);
    expect(window.location.pathname).toBe('/tool');
    expect(localStorage.length).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
