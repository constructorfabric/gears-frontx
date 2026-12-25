// Edge cases at the client: what counts as a recorded record, what a report's receipt asks for, and
// what start does when a plugin destroys the client. Verifies parts of
// cpt-frontx-telemetry-dod-event-collection-page-reference-cleared,
// cpt-frontx-telemetry-dod-microfrontend-reporting-hidden-page,
// cpt-frontx-telemetry-dod-microfrontend-reporting-payload-check and
// cpt-frontx-telemetry-dod-declared-events-typed-record.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryRecord } from '../utils/eventTypes';
import { entry, errors, has, hide, hook, make, plugin, report, setup, state } from './helpers/gapClient';
import { settle } from './helpers/settle';

setup();

describe('the page view later records name', () => {
  const home = window.location.pathname;
  afterEach(() => window.history.replaceState(null, '', home));

  // A client with navigation capture; `causes` maps a record name to its `caused_by_id`.
  const navigating = (consent: object = {}) => {
    const views: string[] = [];
    const causes: Record<string, string | undefined> = {};
    const client = make(
      {
        navigationCapture: true,
        connectors: [
          {
            onRecord: (record: TelemetryRecord) => {
              if (record.name === 'page_view') views.push(record.id);
              else causes[record.name] = record.caused_by_id;
              state.on(record.name);
            },
          },
        ],
      },
      consent,
    ).start();
    return { client, views, causes };
  };

  it('is not one dropped while consent was denied', () => {
    const { client, views, causes } = navigating();
    client.setConsent('denied');
    window.history.pushState(null, '', '/while-denied');
    client.setConsent('granted');
    client.logEvent('after');
    settle();
    expect(views).toEqual([]);
    expect(causes).toHaveProperty('after', undefined);
    window.history.pushState(null, '', '/after');
    client.logEvent('later');
    expect(views).toHaveLength(1);
    expect(causes.later).toBe(views[0]);
  });

  it('is the last delivered one when a later page view was dropped inside a handler', () => {
    const { client, views, causes } = navigating();
    window.history.pushState(null, '', '/one');
    state.on = (name) => {
      if (name === 'go') window.history.pushState(null, '', '/two');
    };
    client.logEvent('go');
    client.logEvent('after');
    expect(views).toHaveLength(1);
    expect(causes.after).toBe(views[0]);
  });

  it('is one held while consent was unknown, once a grant delivers it', () => {
    state.answer = 'unknown';
    const { client, views, causes } = navigating();
    window.history.pushState(null, '', '/held');
    client.setConsent('granted');
    client.logEvent('after');
    settle();
    expect(views).toHaveLength(1);
    expect(causes.after).toBe(views[0]);
  });
});

describe('a report on a hidden page', () => {
  const flushes = () => state.log.filter((line) => line === 'flush').length;

  it('asks for no flush when its records were dropped inside a connector handler', () => {
    const client = make().start();
    hide();
    const before = flushes();
    state.on = (what) => {
      if (what.startsWith('go:')) client.receiveReport(report([entry('billing.paid')]));
    };
    client.logEvent('go');
    expect(has('billing.paid')).toBe(false);
    expect(flushes()).toBe(before);
    state.on = () => {};
    client.receiveReport(report([entry('billing.paid')]));
    expect(has('billing.paid')).toBe(true);
    expect(flushes()).toBe(before + 1);
  });

  it('asks for no flush when the consent gate dropped its records', () => {
    const client = make().start();
    client.setConsent('denied');
    hide();
    const before = flushes();
    client.receiveReport(report([entry('billing.paid')]));
    expect(flushes()).toBe(before);
  });
});

it('a report whose entry count changes between reads records no more than the count it was checked with', () => {
  const client = make().start();
  let reads = 0;
  const entries = new Proxy(
    Array.from({ length: 150 }, () => entry('billing.paid')),
    {
      get: (target, key) => {
        if (key !== 'length') return Reflect.get(target, key) as unknown;
        reads += 1;
        return reads <= 2 ? 1 : 150;
      },
    },
  );
  client.receiveReport(report(entries));
  expect(state.log.filter((line) => line.startsWith('billing.paid:'))).toHaveLength(1);
});

it('a plugin that destroys the client in its setup stops the setup pass', () => {
  const added = vi.spyOn(document, 'addEventListener');
  const client = make({ autocapture: true });
  const later = vi.fn();
  client.plugin(plugin(() => client.destroy()), { name: 'later', setup: later });
  client.start();
  expect(later).not.toHaveBeenCalled();
  expect(added.mock.calls.map(([type]) => type).filter((type) => ['click', 'change', 'submit'].includes(type))).toEqual([]);
});

it('record() refuses a name that is not a string, and nothing is recorded', () => {
  const client = make();
  const seen: string[] = [];
  hook(client, 'event', (record) => void seen.push(record.name));
  client.start();
  seen.length = 0;
  const call = client.record as unknown as (name: unknown, data?: unknown) => unknown;
  expect(call({ name: 'shell.opened', context_mfe_namespace: 'billing' })).toBeUndefined();
  expect(call(undefined)).toBeUndefined();
  expect(seen).toEqual([]);
  expect(errors().filter((line) => line.includes('not a string'))).toHaveLength(2);
});
