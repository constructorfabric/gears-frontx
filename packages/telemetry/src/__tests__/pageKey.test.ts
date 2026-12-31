// Verifies cpt-frontx-telemetry-dod-event-collection-page-key: the `pageKey` option says what a page
// is. A page view is recorded when the page key differs from the key of the last check and carries
// the key as its `url`; a `pageKey` that throws or returns no string is replaced by the path.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryReportContext } from '../reporting/payload';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';

const byScreen = (l: Location) => `${l.pathname}?screen=${new URLSearchParams(l.search).get('screen')}`;
const push = (url: string) => window.history.pushState({}, '', url);

let notices: string[] = [];

beforeEach(() => {
  notices = [];
  vi.useFakeTimers({ now: 1e12 });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  vi.stubGlobal('localStorage', storageStandIn().storage);
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  vi.spyOn(console, 'info').mockImplementation((line: unknown) => {
    if (String(line).includes('pageKey')) notices.push(String(line));
  });
  window.history.replaceState({}, '', '/shell?screen=home');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A started client under a granted consent; `urls` lists the `url` of each page view received. */
function started(config: Record<string, unknown> = {}, build: BuildKind = 'development') {
  const received: TelemetryRecord[] = [];
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      connectors: [{ onRecord: (record: TelemetryRecord) => void received.push(record) }],
      consent: consentOptions(sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' })),
      ...config,
    } as unknown as TelemetryConfig,
    build,
  );
  telemetry.start();
  onTestFinished(() => telemetry.destroy());
  settle();
  const views = () => received.filter((record) => record.name === 'page_view');
  const urls = () => views().map((record) => (record.data as { url: string }).url);
  return { telemetry, received, views, urls };
}

describe('without pageKey', () => {
  it('a change of the query alone makes no page view', () => {
    const { urls } = started();
    push('/shell?screen=home');
    push('/shell?screen=orders');
    expect(urls()).toEqual(['/shell']);
    push('/admin?screen=orders');
    expect(urls()).toEqual(['/shell', '/admin']);
  });

  it.each([['a string', 'screen'], ['an object', {}], ['null', null]])('%s as the option is ignored', (_case, value) => {
    const { urls } = started({ pageKey: value });
    push('/shell?screen=home');
    push('/shell?screen=orders');
    expect(urls()).toEqual(['/shell']);
    expect(notices).toEqual([]);
  });
});

describe('with pageKey', () => {
  it('makes a page view with the key as its url when the key changes, and only then', () => {
    const { urls } = started({ pageKey: byScreen });
    push('/shell?screen=home');
    expect(urls()).toEqual(['/shell?screen=home']);
    push('/shell?screen=orders');
    expect(urls().slice(1)).toEqual(['/shell?screen=orders']);
    push('/shell?screen=orders&sort=asc');
    expect(urls()).toHaveLength(2);
    push('/admin?screen=orders');
    expect(urls().slice(2)).toEqual(['/admin?screen=orders']);
    expect(notices).toEqual([]);
  });

  it('is called with window.location, and checks replaceState and popstate as it does pushState', () => {
    const pageKey = vi.fn(byScreen);
    const { urls } = started({ pageKey });
    expect(pageKey).not.toHaveBeenCalled();
    push('/shell?screen=a');
    window.history.replaceState({}, '', '/shell?screen=b');
    expect(urls()).toEqual(['/shell?screen=a', '/shell?screen=b']);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(urls()).toHaveLength(2);
    // The location changes without the wrapped methods, as it does on a back navigation.
    History.prototype.replaceState.call(window.history, {}, '', '/shell?screen=c');
    expect(urls()).toHaveLength(2);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(urls().slice(2)).toEqual(['/shell?screen=c']);
    expect(pageKey).toHaveBeenCalledTimes(4);
    expect(pageKey.mock.calls.every(([location]) => location === window.location)).toBe(true);
  });

  it('the page reference, its callback and caused_by_id follow the page view', () => {
    const told: TelemetryReportContext[] = [];
    const { telemetry, received, views } = started({
      pageKey: byScreen,
      onReportContextChange: (context: TelemetryReportContext) => void told.push({ ...context }),
    });
    push('/shell?screen=home');
    push('/shell?screen=orders');
    push('/shell?screen=orders&sort=asc');
    telemetry.logEvent('later');
    const [home, orders] = views();
    expect(telemetry.reportContext().page).toBe(orders.id);
    expect(told.map((context) => context.page)).toEqual([null, home.id, orders.id]);
    expect(received.find((record) => record.name === 'later')?.caused_by_id).toBe(orders.id);
  });

  it('an empty string is a key', () => {
    let key = '';
    const { urls } = started({ pageKey: () => key });
    push('/a');
    push('/b');
    expect(urls()).toEqual(['']);
    key = 'k';
    push('/c');
    key = '';
    push('/d');
    expect(urls()).toEqual(['', 'k', '']);
    expect(notices).toEqual([]);
  });

  it('a key over 1000 characters is cut, as the captured values are', () => {
    let key = 'x'.repeat(1000);
    const { urls } = started({ pageKey: () => key });
    push('/a');
    key = `${'y'.repeat(1000)}1`;
    push('/b');
    // The two keys differ past the limit only.
    key = `${'y'.repeat(1000)}2`;
    push('/c');
    expect(urls()).toEqual(['x'.repeat(1000), `${'y'.repeat(1000)}...`]);
  });
});

describe('a pageKey that fails', () => {
  it.each<[string, () => unknown]>([
    ['throws', () => { throw new Error('no key'); }],
    ['throws a value with no string form', () => { throw Object.create(null); }],
    ['returns undefined', () => undefined],
    ['returns a number', () => 7],
  ])('one that %s is replaced by the path, with one development notice', (_case, pageKey) => {
    const { urls } = started({ pageKey });
    expect(() => push('/first?screen=a')).not.toThrow();
    push('/first?screen=b');
    push('/second');
    expect(window.location.pathname).toBe('/second');
    expect(urls()).toEqual(['/first', '/second']);
    expect(notices).toHaveLength(1);
  });

  it('a promise it returns is no key, and its rejection is handled', () => {
    const then = vi.fn();
    const { urls } = started({ pageKey: () => ({ then }) });
    push('/first');
    expect(urls()).toEqual(['/first']);
    expect(then).toHaveBeenCalledWith(undefined, expect.any(Function));
    expect(notices).toHaveLength(1);
  });

  it('falls back for that check only', () => {
    let fail = true;
    const { urls } = started({
      pageKey: (l: Location) => {
        if (fail) throw new Error('no key');
        return byScreen(l);
      },
    });
    push('/shell?screen=a');
    fail = false;
    push('/shell?screen=b');
    expect(urls()).toEqual(['/shell', '/shell?screen=b']);
  });

  it('shows nothing in a production build', () => {
    const { urls } = started({ pageKey: () => undefined }, 'production');
    push('/first');
    expect(urls()).toEqual(['/first']);
    expect(notices).toEqual([]);
  });
});

describe('a pageKey that calls back', () => {
  it('a navigation it makes is not checked by itself', () => {
    let calls = 0;
    const { urls } = started({
      pageKey: (l: Location) => {
        calls += 1;
        if (calls < 20) window.history.replaceState({}, '', `/inside-${calls}`);
        return l.pathname;
      },
    });
    push('/outside');
    expect(calls).toBe(1);
    expect(urls()).toEqual(['/inside-1']);
  });

  it('records and stores nothing when it destroys the client', () => {
    // A client without connectors writes the session to localStorage on every refresh.
    const c = started({
      connectors: [],
      consent: undefined,
      pageKey: () => {
        c.telemetry.destroy();
        localStorage.clear();
        return 'key';
      },
    });
    push('/first');
    settle();
    expect(c.telemetry.getRecords().map((record) => record.name)).not.toContain('page_view');
    expect(localStorage.length).toBe(0);
  });
});

describe('when pageKey is not called', () => {
  it('with navigation capture off', () => {
    const pageKey = vi.fn(byScreen);
    started({ pageKey, navigationCapture: false });
    push('/shell?screen=a');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(pageKey).not.toHaveBeenCalled();
  });

  it('after destroy(), also through a wrapper that stays under another one', () => {
    const native = window.history.pushState;
    onTestFinished(() => void (window.history.pushState = native));
    const pageKey = vi.fn(byScreen);
    const { telemetry } = started({ pageKey });
    const wrapped = window.history.pushState;
    window.history.pushState = (...args) => wrapped.apply(window.history, args);
    telemetry.destroy();
    push('/shell?screen=a');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(window.location.search).toBe('?screen=a');
    expect(pageKey).not.toHaveBeenCalled();
  });

  it('without a window', () => {
    const pageKey = vi.fn(byScreen);
    vi.stubGlobal('window', undefined);
    const telemetry = createTelemetryWithBuildKind(
      { appName: 'shell', appVersion: '1', pageKey },
      'development',
    );
    telemetry.start();
    telemetry.logEvent('on-server');
    telemetry.destroy();
    vi.unstubAllGlobals();
    expect(pageKey).not.toHaveBeenCalled();
  });
});
