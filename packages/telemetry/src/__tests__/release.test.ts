// The consent gate's scheduled release, the immediate path, the stop between two connectors of one
// record and the page-hide pass. Gate-level tests go through `createConsentGate` and the
// `MessageChannel` stand-in; client-level tests go through `connectedClient`.
// cpt-frontx-telemetry-dod-consent-gate-grant-releases-in-order
// cpt-frontx-telemetry-dod-consent-gate-hold-bound
// cpt-frontx-telemetry-dod-consent-gate-serialized-operations
// cpt-frontx-telemetry-dod-consent-gate-queue-drain-limit
// cpt-frontx-telemetry-dod-consent-gate-scheduled-release
// cpt-frontx-telemetry-dod-consent-gate-immediate-path
// cpt-frontx-telemetry-dod-consent-gate-denial-between-connectors
// cpt-frontx-telemetry-dod-consent-gate-page-hide-pass
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  createConsentGate,
  createGateStage,
  type ConsentChangeDeps,
  type IdentityDeps,
} from '../connectors/consentGate';
import { createConnectorDispatch } from '../connectors/dispatch';
import { createRelease } from '../connectors/release';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createInspector } from '../inspector/inspector';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { connectedClient } from './helpers/client';
import { currentMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { currentWebLocks } from './helpers/webLocks';

afterEach(() => vi.restoreAllMocks());

const channel = () => currentMessageChannel() as NonNullable<ReturnType<typeof currentMessageChannel>>;

type Log = string[];

// A gate wired to real dispatch over the given connectors, with the deps a client would pass.
function wire(
  connectors: TelemetryConnector[],
  options: {
    holdWhileUnknown?: boolean;
    kind?: 'development' | 'production';
    unsetCountsAsGranted?: boolean;
    writeOutstanding?: () => boolean;
    checkConsent?: () => boolean;
  } = {},
) {
  const notice = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const gate = createConsentGate({
    consent: { holdWhileUnknown: options.holdWhileUnknown, unsetCountsAsGranted: options.unsetCountsAsGranted },
    inspector: createInspector(options.kind ?? 'development'),
    checkConsent: options.checkConsent,
    writeOutstanding: options.writeOutstanding,
  });
  const dispatch = createConnectorDispatch(connectors);
  dispatch.open();
  const logger = { logError: vi.fn() };
  let destroyed = false;
  const known: { id?: string } = {};
  const deps: IdentityDeps & ConsentChangeDeps = {
    dispatchRecord: dispatch.dispatchRecord,
    dispatchConsentChange: dispatch.dispatchConsentChange,
    dispatchIdentityChange: dispatch.dispatchIdentityChange,
    isDispatchOpen: () => dispatch.getState() === 'OPEN',
    logger,
    isDestroyed: () => destroyed,
    userInfo: {
      identify: (id) => {
        known.id = String(id);
      },
      clear: () => {
        known.id = undefined;
      },
      current: () => known.id,
    },
  };
  const stage = createGateStage(connectors, dispatch.dispatchRecord, logger, gate, () => destroyed);
  return {
    gate,
    deps,
    dispatch,
    logger,
    notice,
    stage,
    record: (name: string) => stage({ name } as never, gate.accessor.generation()),
    setConsent: (state: TelemetryConsentState) => gate.setConsent(state, deps),
    identify: (id: string) => gate.identify(id as never, deps),
    reset: () => gate.resetIdentity(deps),
    destroy: () => {
      destroyed = true;
    },
  };
}

const recorder = (log: Log, tag = ''): TelemetryConnector => ({
  onRecord: (r) => void log.push(`${tag}rec:${(r as { name: string }).name}`),
  onConsentChange: (s) => void log.push(`${tag}consent:${s}`),
  onIdentityChange: (id) => void log.push(`${tag}id:${String(id)}`),
});

// The record names a client test's connector saw, without the session start record the client makes itself.
const recordNames = (calls: { kind: string; name?: string }[]) =>
  calls.filter((call) => call.kind === 'record' && call.name !== 'session_start').map((call) => call.name);

const names = (count: number, prefix = 'e') => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

describe('release: a grant releases what waited, in order', () => {
  it('the grant passes the consent change and the latest held identity and no record; the records follow in later tasks', () => {
    const { telemetry, calls } = connectedClient();
    telemetry.start();
    telemetry.identify('first');
    telemetry.identify('second');
    for (const name of names(3)) telemetry.logEvent(name);
    calls.length = 0;

    telemetry.setConsent('granted');
    telemetry.logEvent('late');

    // Inside the call: the consent change and the held identity, and no record.
    expect(calls).toEqual([
      { kind: 'consent', state: 'granted' },
      { kind: 'identity', id: 'second' },
    ]);
    settle();
    expect(recordNames(calls)).toEqual(['e0', 'e1', 'e2', 'late']);
    expect(calls.filter((call) => call.kind === 'identity')).toHaveLength(1);
    telemetry.destroy();
  });
});

describe('release: the pending list is bounded', () => {
  it('1005 records while unknown: a grant and the release deliver the newest 1000 in order', () => {
    const { telemetry, calls } = connectedClient();
    telemetry.start();
    const all = names(1005);
    for (const name of all) telemetry.logEvent(name);
    calls.length = 0;

    telemetry.setConsent('granted');
    settle();

    expect(recordNames(calls)).toEqual(all.slice(5));
    telemetry.destroy();
  });

  it('150 more shell records after the first portion drop the 50 oldest not yet passed; the size never exceeds 1000', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    for (const name of names(1000)) w.record(name);
    w.setConsent('granted');
    expect(w.gate.accessor.shellLimitSize()).toBe(1000);
    channel().deliverNext();
    expect(log.filter((line) => line.startsWith('rec:'))).toHaveLength(100);
    expect(w.gate.accessor.shellLimitSize()).toBe(900);
    let largest = 0;
    for (const name of names(150, 'n')) {
      w.record(name);
      largest = Math.max(largest, w.gate.accessor.shellLimitSize());
    }
    expect(largest).toBe(1000);
    channel().deliverAll();
    const passed = log.filter((line) => line.startsWith('rec:')).map((line) => line.slice(4));
    // The first portion passed e0..e99; e100..e149 were dropped; the rest and the new ones follow.
    expect(passed).toEqual([...names(100), ...names(1000).slice(150), ...names(150, 'n')]);
  });

  it('one development notice when the limit is full during a release, none in the production build', () => {
    for (const [kind, shown] of [
      ['development', 1],
      ['production', 0],
    ] as const) {
      vi.restoreAllMocks();
      const w = wire([recorder([])], { kind });
      for (const name of names(1000)) w.record(name);
      w.setConsent('granted');
      channel().deliverNext();
      for (const name of names(120, 'n')) w.record(name);
      expect(w.notice).toHaveBeenCalledTimes(shown);
      channel().deliverAll();
    }
  });
});

describe('release: one operation at a time', () => {
  it('onConsentChange denying during a grant: every connector sees granted then denied, no record reaches either', () => {
    const log: Log = [];
    const denier: TelemetryConnector = {
      ...recorder(log, '1:'),
      onConsentChange: (s) => {
        log.push(`1:consent:${s}`);
        if (s === 'granted') w.setConsent('denied');
      },
    };
    const w = wire([denier, recorder(log, '2:')]);
    w.record('a');
    w.record('b');
    w.setConsent('granted');
    channel().deliverAll();
    expect(log.filter((line) => line.includes(':consent:'))).toEqual([
      '1:consent:granted',
      '2:consent:granted',
      '1:consent:denied',
      '2:consent:denied',
    ]);
    expect(log.some((line) => line.includes('rec:'))).toBe(false);
  });

  it('a record handler denying in a portion stops it after that record; nothing is passed twice', () => {
    const log: Log = [];
    const c: TelemetryConnector = {
      ...recorder(log),
      onRecord: (r) => {
        log.push(`rec:${(r as { name: string }).name}`);
        w.setConsent('denied');
      },
    };
    const w = wire([c]);
    for (const name of ['a', 'b', 'c']) w.record(name);
    w.identify('u');
    w.setConsent('granted');
    channel().deliverAll();
    expect(log).toEqual(['consent:granted', 'id:u', 'rec:a', 'consent:denied']);
    expect(w.gate.testHooks.heldRecords()).toHaveLength(0);
    w.setConsent('granted');
    channel().deliverAll();
    expect(log.filter((line) => line.startsWith('rec:') || line.startsWith('id:'))).toEqual(['id:u', 'rec:a']);
  });

  it('a record handler asking for unknown keeps the records not yet taken pending for the next grant', () => {
    const log: Log = [];
    let asked = false;
    const c: TelemetryConnector = {
      ...recorder(log),
      onRecord: (r) => {
        log.push(`rec:${(r as { name: string }).name}`);
        if (!asked) {
          asked = true;
          w.setConsent('unknown');
        }
      },
    };
    const w = wire([c]);
    for (const name of ['a', 'b', 'c']) w.record(name);
    w.setConsent('granted');
    channel().deliverAll();
    expect(log).toEqual(['consent:granted', 'rec:a', 'consent:unknown']);
    expect(w.gate.testHooks.heldRecords()).toHaveLength(2);
    w.setConsent('granted');
    channel().deliverAll();
    expect(log.filter((line) => line.startsWith('rec:'))).toEqual(['rec:a', 'rec:b', 'rec:c']);
  });

  it('a throw inside an operation with calls queued behind it: the queue ran in order, the gate is idle, the error reaches the caller', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    expect(() =>
      w.gate.runBusy(() => {
        w.setConsent('granted');
        w.setConsent('denied');
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(log).toEqual(['consent:granted', 'consent:denied']);
    expect(w.gate.accessor.busy()).toBe(false);
    expect(w.gate.accessor.queueSize()).toBe(0);
  });
});

describe('release: the queue drain is capped', () => {
  it('a connector flipping consent on every call: the first call returns, one notice, the queue is empty, no second notice', () => {
    const notices: string[] = [];
    const w = wire([
      {
        onConsentChange: (s) => {
          w.setConsent(s === 'granted' ? 'denied' : 'granted');
        },
      },
    ]);
    w.notice.mockImplementation((...args: unknown[]) => void notices.push(String(args[0])));
    w.setConsent('granted');
    expect(w.gate.accessor.queueSize()).toBe(0);
    expect(notices.filter((line) => line.includes('queued calls were dropped'))).toHaveLength(1);
    w.setConsent('granted');
    expect(notices.filter((line) => line.includes('queued calls were dropped'))).toHaveLength(1);
  });

  it('more than 100 identifies of one user, then a reset and a grant: the reset is applied and no identify reaches a connector', () => {
    const log: Log = [];
    let first = true;
    const w = wire([
      {
        ...recorder(log),
        onConsentChange: (s) => {
          log.push(`consent:${s}`);
          if (s === 'granted' && first) {
            first = false;
            // One user: no identify after the first is a reset, so each waits as one call.
            for (let index = 0; index < 150; index += 1) w.identify('i');
            w.reset();
            w.setConsent('granted');
          }
        },
      },
    ]);
    w.setConsent('granted');
    // The first 100 identifies run while the reset waits behind them, so each identity stays held
    // and the reset drops it. Past the limit the last identify is not kept: the reset was asked after
    // it, so the stamp, and the records, carry no user.
    const identities = log.filter((line) => line.startsWith('id:'));
    expect(identities).toEqual(['id:undefined']);
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
    expect(w.gate.accessor.queueSize()).toBe(0);
  });

  it('more than 100 identifies of different users, then a reset and a grant: each waits as a reset and an identify, and no identify reaches a connector', () => {
    const log: Log = [];
    let first = true;
    const w = wire([
      {
        ...recorder(log),
        onConsentChange: (s) => {
          log.push(`consent:${s}`);
          if (s === 'granted' && first) {
            first = false;
            for (let index = 0; index < 150; index += 1) w.identify(`i${index}`);
            w.reset();
            w.setConsent('granted');
          }
        },
      },
    ]);
    const before = w.gate.accessor.generation();
    w.setConsent('granted');
    // 300 calls wait for the 150 identifies: the first 100 run as 50 resets, each followed by an
    // identify that stays held while a later reset waits; past the limit the last reset runs and no
    // identify is kept, as the reset was asked after the last one. Each reset passes the cleared
    // identity and starts a generation.
    const identities = log.filter((line) => line.startsWith('id:'));
    expect(identities).toEqual(Array.from({ length: 51 }, () => 'id:undefined'));
    expect(w.gate.accessor.generation()).toBe(before + 51);
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
    expect(w.gate.accessor.queueSize()).toBe(0);
  });

  it('more than 100 identifies of one user with no reset after them: past the limit the last identify is kept and reaches the connector', () => {
    const log: Log = [];
    let first = true;
    const w = wire([
      {
        ...recorder(log),
        onConsentChange: (s) => {
          log.push(`consent:${s}`);
          if (s === 'granted' && first) {
            first = false;
            for (let index = 0; index < 150; index += 1) w.identify('i');
          }
        },
      },
    ]);
    w.setConsent('granted');
    // The first 100 pass `i` once each; past the limit the last identify is kept and passes it again.
    expect(log.filter((line) => line.startsWith('id:'))).toEqual(Array.from({ length: 101 }, () => 'id:i'));
    expect(w.gate.accessor.queueSize()).toBe(0);
  });

  it('past the limit a kept identify waits for a kept unknown: it is held, not passed', () => {
    const log: Log = [];
    let first = true;
    const w = wire([
      {
        ...recorder(log),
        onConsentChange: (s) => {
          log.push(`consent:${s}`);
          if (s === 'granted' && first) {
            first = false;
            for (let index = 0; index < 150; index += 1) w.identify(`i${index}`);
            w.setConsent('unknown');
          }
        },
      },
    ]);
    w.setConsent('granted');
    expect(log.filter((line) => line.startsWith('id:i'))).toEqual([]);
    expect(w.gate.accessor.heldIdentity()).toEqual({ id: 'i149' });
    w.setConsent('granted');
    expect(log.at(-1)).toBe('id:i149');
  });

  it('a denial among the dropped calls followed by a grant: the denial is applied, then the gate ends granted', () => {
    const log: Log = [];
    let first = true;
    const w = wire([
      {
        ...recorder(log),
        onConsentChange: (s) => {
          log.push(`consent:${s}`);
          if (s === 'granted' && first) {
            first = false;
            for (let index = 0; index < 101; index += 1) w.identify(`i${index}`);
            w.setConsent('denied');
            w.setConsent('granted');
          }
        },
      },
    ]);
    w.setConsent('granted');
    expect(log.filter((line) => line.startsWith('consent:'))).toEqual([
      'consent:granted',
      'consent:denied',
      'consent:granted',
    ]);
    expect(w.gate.testHooks.effectiveState()).toBe('granted');
  });

  it('past the limit a handler answers the kept grant with a denial and that denial with a grant: the gate ends denied', () => {
    let phase = 0;
    const w = wire([
      {
        onConsentChange: (s) => {
          if (s === 'granted' && phase === 0) {
            phase = 1;
            for (let index = 0; index < 100; index += 1) w.identify(`i${index}`);
            w.setConsent('denied');
            w.setConsent('granted');
          } else if (s === 'granted') {
            w.setConsent('denied');
          } else if (s === 'denied') {
            w.setConsent('granted');
          }
        },
      },
    ]);
    w.setConsent('granted');
    expect(w.gate.testHooks.effectiveState()).toBe('denied');
    expect(w.gate.accessor.queueSize()).toBe(0);
  });
});

describe('release: a grant passes no record inside the call', () => {
  it('a grant passes no record inside the call and the client releases them in arrival order', () => {
    const { telemetry, calls } = connectedClient();
    telemetry.start();
    const all = names(250);
    for (const name of all) telemetry.logEvent(name);
    calls.length = 0;

    telemetry.setConsent('granted');
    expect(calls.filter((call) => call.kind === 'record')).toHaveLength(0);
    // The release waits for the consent write; the write schedules it once it has finished.
    expect(channel().pending()).toBe(0);
    settle();
    expect(recordNames(calls)).toEqual(all);
    telemetry.destroy();
  });

  it('250 pending records are passed in portions of 100, 100 and 50 in three tasks, in arrival order', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    const all = names(250);
    for (const name of all) w.record(name);
    w.setConsent('granted');
    expect(log).toEqual(['consent:granted']);
    const seen = () => log.filter((line) => line.startsWith('rec:')).map((line) => line.slice(4));
    expect(channel().deliverNext()).toBe(true);
    expect(seen()).toEqual(all.slice(0, 100));
    expect(channel().deliverNext()).toBe(true);
    expect(seen()).toEqual(all.slice(0, 200));
    expect(channel().deliverNext()).toBe(true);
    expect(seen()).toEqual(all);
    expect(channel().deliverNext()).toBe(false);
  });

  it('the consent check runs before each portion', () => {
    const check = vi.fn(() => true);
    const w = wire([recorder([])], { checkConsent: check });
    for (const name of names(250)) w.record(name);
    w.setConsent('granted');
    expect(check).not.toHaveBeenCalled();
    channel().deliverNext();
    expect(check).toHaveBeenCalledTimes(1);
    channel().deliverAll();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('a change to unknown between portions keeps the rest pending', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    for (const name of names(250)) w.record(name);
    w.setConsent('granted');
    channel().deliverNext();
    w.setConsent('unknown');
    channel().deliverAll();
    expect(log.filter((line) => line.startsWith('rec:'))).toHaveLength(100);
    expect(w.gate.testHooks.heldRecords()).toHaveLength(150);
  });

  it('a change to unknown between portions with holding off empties the list', () => {
    const w = wire([recorder([])], { holdWhileUnknown: true });
    const off = wire([recorder([])], { holdWhileUnknown: false });
    // With holding off records are dropped while unknown, so pending ones exist only under a grant.
    off.setConsent('granted');
    for (const name of names(250)) off.record(name);
    expect(off.gate.testHooks.heldRecords()).toHaveLength(0);
    for (const name of names(250)) w.record(name);
    w.setConsent('granted');
    expect(w.gate.testHooks.heldRecords()).toHaveLength(250);
    // Under a grant with records pending, holding off empties the list when consent goes unknown.
    const mixed = wire([recorder([])], { holdWhileUnknown: false });
    mixed.setConsent('granted');
    mixed.gate.testHooks.holdAdd({ name: 'a' } as never);
    mixed.gate.testHooks.holdAdd({ name: 'b' } as never);
    mixed.setConsent('unknown');
    expect(mixed.gate.testHooks.heldRecords()).toHaveLength(0);
  });

  it('a second grant in a row leaves one portion scheduled at a time', () => {
    const w = wire([recorder([])]);
    for (const name of names(250)) w.record(name);
    w.setConsent('granted');
    w.setConsent('granted');
    expect(channel().pending()).toBe(1);
    w.record('late');
    expect(channel().pending()).toBe(1);
    expect(w.gate.accessor.releaseState()).toBe('scheduled');
    channel().deliverNext();
    expect(channel().pending()).toBe(1);
  });

  it('no portion runs while a consent write is outstanding; the write ending schedules it', () => {
    let outstanding = true;
    const log: Log = [];
    const w = wire([recorder(log)], { writeOutstanding: () => outstanding });
    w.record('a');
    w.setConsent('granted');
    expect(channel().pending()).toBe(0);
    w.record('b');
    channel().deliverAll();
    expect(log.some((line) => line.startsWith('rec:'))).toBe(false);
    outstanding = false;
    w.gate.requestRelease();
    channel().deliverAll();
    expect(log.filter((line) => line.startsWith('rec:'))).toEqual(['rec:a', 'rec:b']);
  });

  it('no portion runs while the gate is paused', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    for (const name of ['a', 'b']) w.record(name);
    w.setConsent('granted');
    w.gate.testHooks.setPaused(true);
    channel().deliverAll();
    expect(log.some((line) => line.startsWith('rec:'))).toBe(false);
    expect(w.gate.accessor.releaseState()).toBe('idle');
    w.gate.testHooks.setPaused(false);
    w.gate.requestRelease();
    channel().deliverAll();
    expect(log.filter((line) => line.startsWith('rec:'))).toEqual(['rec:a', 'rec:b']);
  });

  it('destroying the client with a portion scheduled closes the channel and runs no portion', () => {
    const { telemetry, calls } = connectedClient();
    telemetry.start();
    for (const name of names(5)) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    // The consent write has finished, so it scheduled the release.
    currentWebLocks()?.grantAll();
    expect(channel().pending()).toBe(1);
    telemetry.destroy();
    expect(channel().closes().length).toBeGreaterThan(0);
    // Destroy's own page-hide pass passed what was pending; no portion runs afterwards.
    calls.length = 0;
    channel().deliverAll();
    expect(calls.filter((call) => call.kind === 'record')).toHaveLength(0);
  });

  it('a gate destroy drop cancels a scheduled portion and closes the channel', () => {
    const w = wire([recorder([])]);
    w.record('a');
    w.setConsent('granted');
    w.gate.destroyDrop();
    expect(w.gate.accessor.releaseState()).toBe('idle');
    expect(channel().closes()).toHaveLength(1);
  });

  it('a locked gate opens no channel', () => {
    const gate = createConsentGate({
      inspector: createInspector('production'),
      lockCause: 'no-source',
    });
    gate.startPass({
      dispatchRecord: () => undefined,
      dispatchConsentChange: () => undefined,
      dispatchIdentityChange: () => undefined,
      isDispatchOpen: () => true,
      logger: { logError: () => undefined },
      isDestroyed: () => false,
      userInfo: { identify: () => undefined, clear: () => undefined },
    });
    expect(channel().log).toEqual([]);
  });
});

describe('release: the release machine', () => {
  it('a message that arrives after a cancel runs nothing, and a later schedule runs once', () => {
    const run = vi.fn(() => 'done' as const);
    const release = createRelease({ run });
    release.schedule();
    expect(release.state()).toBe('scheduled');
    release.cancel();
    expect(release.state()).toBe('idle');
    release.schedule();
    channel().deliverAll();
    expect(run).toHaveBeenCalledTimes(1);
    expect(release.state()).toBe('idle');
  });

  it('a portion answering more schedules the next one; close ends it for good', () => {
    let rounds = 0;
    const release = createRelease({ run: () => (++rounds < 3 ? 'more' : 'done') });
    release.schedule();
    channel().deliverNext();
    expect(release.state()).toBe('scheduled');
    release.close();
    channel().deliverAll();
    expect(rounds).toBe(1);
    release.schedule();
    expect(release.state()).toBe('idle');
  });
});

describe('release: the immediate path', () => {
  it('after a grant, the end of the release and a record: the connector has it before the call returns', () => {
    const { telemetry, calls } = connectedClient();
    telemetry.start();
    telemetry.setConsent('granted');
    settle();
    calls.length = 0;
    telemetry.logEvent('now');
    expect(calls.filter((call) => call.kind === 'record')).toEqual([{ kind: 'record', name: 'now' }]);
    telemetry.destroy();
  });

  it('a record made with one pending arrives after it, in a later task', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    w.record('first');
    w.setConsent('granted');
    w.record('second');
    expect(log).toEqual(['consent:granted']);
    channel().deliverAll();
    expect(log.filter((line) => line.startsWith('rec:'))).toEqual(['rec:first', 'rec:second']);
  });

  it('a record made while a consent write is outstanding arrives only after the write', () => {
    let outstanding = false;
    const log: Log = [];
    const w = wire([recorder(log)], { writeOutstanding: () => outstanding, unsetCountsAsGranted: true });
    w.record('direct');
    expect(log).toEqual(['rec:direct']);
    outstanding = true;
    w.record('waits');
    expect(log).toEqual(['rec:direct']);
    outstanding = false;
    w.gate.requestRelease();
    channel().deliverAll();
    expect(log).toEqual(['rec:direct', 'rec:waits']);
  });

  it('a record made while the gate was busy goes pending and is released when the operation ends', () => {
    const log: Log = [];
    const w = wire([recorder(log)], { unsetCountsAsGranted: true });
    w.gate.runBusy(() => {
      w.record('inside');
      expect(log).toEqual([]);
    });
    expect(log).toEqual([]);
    channel().deliverAll();
    expect(log).toEqual(['rec:inside']);
  });
});

type Path = 'immediate' | 'portion' | 'pass';
type Ask = 'denied' | 'reset' | 'unknown';

describe('release: a denial between two connectors', () => {
  it.each(
    (['immediate', 'portion', 'pass'] as const).flatMap((path) => (['denied', 'reset', 'unknown'] as const).map((ask) => [path, ask] as const)),
  )('on the %s path a handler asking for %s ends the record and the operation at once', (path: Path, ask: Ask) => {
    const log: Log = [];
    let seen = 0;
    const first: TelemetryConnector = {
      ...recorder(log, '1:'),
      onRecord: (r) => {
        log.push(`1:rec:${(r as { name: string }).name}`);
        seen += 1;
        if (seen === 3) {
          if (ask === 'reset') w.reset();
          else w.setConsent(ask);
        }
      },
    };
    const w = wire([first, recorder(log, '2:')]);
    const all = ['a', 'b', 'c', 'd', 'e'];
    if (path === 'immediate') {
      // A set grant, not an unknown state that counts as one: asking for unknown ends only the first.
      w.setConsent('granted');
      for (const name of all.slice(0, 3)) w.record(name);
    } else {
      for (const name of all) w.record(name);
      w.setConsent('granted');
      if (path === 'portion') channel().deliverNext();
      else w.gate.pageHidePass(w.deps, { closing: false });
    }
    const secondSaw = log.filter((line) => line.startsWith('2:rec:')).map((line) => line.slice(6));
    expect(secondSaw).toEqual(['a', 'b']);
    // Nothing reaches either connector after the call; the queued call ran first.
    expect(log.filter((line) => line.includes(':rec:d') || line.includes(':rec:e'))).toEqual([]);
    if (ask === 'denied') {
      expect(log.filter((line) => line.endsWith('consent:denied'))).toEqual(['1:consent:denied', '2:consent:denied']);
      expect(w.gate.testHooks.heldRecords()).toHaveLength(0);
    } else if (ask === 'reset') {
      expect(log.filter((line) => line.endsWith('id:undefined'))).toEqual(['1:id:undefined', '2:id:undefined']);
    } else if (path !== 'immediate') {
      expect(w.gate.testHooks.heldRecords().map((r) => (r as { name: string }).name)).toEqual(['d', 'e']);
    }
    // Nothing is replayed later.
    channel().deliverAll();
    expect(log.filter((line) => line.includes(':rec:c')).length).toBe(1);
  });

  it('a handler identifying a different user ends the record before the next connector', () => {
    const log: Log = [];
    const first: TelemetryConnector = {
      ...recorder(log, '1:'),
      onRecord: () => void w.identify('other'),
    };
    const w = wire([first, recorder(log, '2:')], { unsetCountsAsGranted: true });
    w.identify('mine');
    w.record('a');
    expect(log.filter((line) => line.startsWith('2:rec:'))).toEqual([]);
  });
});

describe('release: the page-hide pass', () => {
  const flushOrder = (extra: Partial<TelemetryConnector> = {}) => {
    const events: string[] = [];
    const answer = sharedAnswer();
    const connector: TelemetryConnector = {
      onRecord: (r) => void events.push(`rec:${r.name}`),
      onFlush: () => void events.push('flush'),
      onShutdown: () => void events.push('shutdown'),
      ...extra,
    };
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [connector],
        consent: consentOptions(answer),
      } as TelemetryConfig,
      'production',
    );
    return { telemetry, events };
  };
  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  afterEach(() => setVisibility('visible'));

  it('150 pending records under a grant with a portion scheduled all reach the connector before its flush, inside the event', () => {
    const { telemetry, events } = flushOrder();
    onTestFinished(() => telemetry.destroy());
    telemetry.start();
    for (const name of names(150)) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    currentWebLocks()?.grantAll();
    events.length = 0;
    expect(channel().pending()).toBe(1);

    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    const records = events.filter((event) => event.startsWith('rec:e'));
    expect(records).toHaveLength(150);
    expect(events.at(-1)).toBe('flush');
    expect(events.indexOf('flush')).toBeGreaterThan(events.lastIndexOf(records.at(-1) as string));
  });

  it('pagehide runs the same pass before the flush', () => {
    const { telemetry, events } = flushOrder();
    onTestFinished(() => telemetry.destroy());
    telemetry.start();
    for (const name of names(5)) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    events.length = 0;
    window.dispatchEvent(new Event('pagehide'));
    expect(events.filter((event) => event.startsWith('rec:e'))).toHaveLength(5);
    expect(events.at(-1)).toBe('flush');
  });

  it('under unknown the pass passes nothing and the flush still follows', () => {
    const { telemetry, events } = flushOrder();
    onTestFinished(() => telemetry.destroy());
    telemetry.start();
    for (const name of names(5)) telemetry.logEvent(name);
    events.length = 0;
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(events).toEqual(['flush']);
  });

  it('while the gate is paused the pass passes nothing and the list stays', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    w.record('a');
    w.setConsent('granted');
    w.gate.testHooks.setPaused(true);
    w.gate.pageHidePass(w.deps, { closing: false });
    expect(log.some((line) => line.startsWith('rec:'))).toBe(false);
    expect(w.gate.testHooks.heldRecords()).toHaveLength(1);
  });

  it('destroy passes the pending records before the connector flush and shutdown', () => {
    const { telemetry, events } = flushOrder();
    telemetry.start();
    for (const name of names(4)) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    events.length = 0;
    telemetry.destroy();
    const lastRecord = events.map((event) => event.startsWith('rec:e')).lastIndexOf(true);
    expect(events.filter((event) => event.startsWith('rec:e'))).toHaveLength(4);
    expect(lastRecord).toBeLessThan(events.indexOf('flush'));
    expect(events.indexOf('flush')).toBeLessThan(events.indexOf('shutdown'));
  });

  it('a handler asking for unknown during the destroy pass does not stop it; one asking for a reset does', () => {
    for (const [ask, expected] of [
      ['unknown', ['a', 'b', 'c', 'd']],
      ['reset', ['a', 'b']],
    ] as const) {
      const log: Log = [];
      let seen = 0;
      const c: TelemetryConnector = {
        ...recorder(log),
        onRecord: (r) => {
          log.push(`rec:${(r as { name: string }).name}`);
          seen += 1;
          if (seen === 2) {
            if (ask === 'reset') w.reset();
            else w.setConsent('unknown');
          }
        },
      };
      const w = wire([c]);
      for (const name of ['a', 'b', 'c', 'd']) w.record(name);
      w.setConsent('granted');
      w.destroy();
      w.gate.pageHidePass(w.deps, { closing: true });
      expect(log.filter((line) => line.startsWith('rec:')).map((line) => line.slice(4))).toEqual(expected);
    }
  });

  it('a denial asked for during the destroy pass is applied although the client is destroyed, and stops the pass', () => {
    const log: Log = [];
    let seen = 0;
    const c: TelemetryConnector = {
      ...recorder(log),
      onRecord: (r) => {
        log.push(`rec:${(r as { name: string }).name}`);
        seen += 1;
        if (seen === 1) w.setConsent('denied');
      },
    };
    const w = wire([c]);
    for (const name of ['a', 'b', 'c']) w.record(name);
    w.setConsent('granted');
    w.destroy();
    w.gate.pageHidePass(w.deps, { closing: true });
    expect(log).toEqual(['consent:granted', 'rec:a', 'consent:denied']);
  });
});

describe('release: the consent check inside destroy', () => {
  // A client over a stored answer whose connector logs each record with its user field.
  const client = (answer: ReturnType<typeof sharedAnswer>, log: Log) =>
    createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (r) => void log.push(`rec:${r.name}:${String((r as { context_user_id?: unknown }).context_user_id)}`),
            onConsentChange: (s) => void log.push(`consent:${s}`),
            onIdentityChange: (id) => void log.push(`id:${String(id)}`),
          },
        ],
        consent: consentOptions(answer),
      } as TelemetryConfig,
      'production',
    );

  it('applies a denial another tab stored: no pending record is passed and connectors are told denied', () => {
    const answer = sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const log: Log = [];
    const telemetry = client(answer, log);
    telemetry.start();
    telemetry.logEvent('p1');
    telemetry.logEvent('p2');
    // The grant's write stays outstanding, so the records stay pending.
    telemetry.setConsent('granted');
    answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    log.length = 0;
    telemetry.destroy();
    expect(log.filter((line) => line.startsWith('rec:'))).toEqual([]);
    expect(log).toContain('consent:denied');
  });

  // The reset starts a new generation, so the record pending before it is dropped, not passed without its user.
  it('applies a reset another tab stored: the record pending before it is not passed, and no record carries the earlier user', () => {
    const answer = sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const log: Log = [];
    const telemetry = client(answer, log);
    telemetry.start();
    telemetry.identify('userA');
    telemetry.logEvent('p1');
    telemetry.setConsent('granted');
    answer.store({ state: 'granted', revocation: 'r0', reset: 'x1' });
    log.length = 0;
    telemetry.destroy();
    expect(log).toContain('id:undefined');
    expect(log.filter((line) => line.startsWith('rec:p1'))).toEqual([]);
    expect(log.join(' ')).not.toContain('userA');
  });
});

describe('release: a record made by a destroy hook', () => {
  it('reaches every connector', () => {
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const log: Log = [];
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          { onRecord: (r) => void log.push(`1:${r.name}`) },
          { onRecord: (r) => void log.push(`2:${r.name}`) },
        ],
        consent: consentOptions(answer),
      } as TelemetryConfig,
      'production',
    ).plugin({
      name: 'parting',
      setup: (context) => {
        context.addHook('destroy', () => {
          context.logEvent('parting');
        });
      },
    });
    telemetry.start();
    log.length = 0;
    telemetry.destroy();
    expect(log).toEqual(['1:parting', '2:parting']);
  });
});

describe('release: without MessageChannel', () => {
  it('a portion runs in a later task from a timer', () => {
    vi.useFakeTimers();
    vi.stubGlobal('MessageChannel', undefined);
    onTestFinished(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });
    let rounds = 0;
    const run = vi.fn(() => (++rounds < 2 ? ('more' as const) : ('done' as const)));
    const release = createRelease({ run });
    release.schedule();
    expect(release.state()).toBe('scheduled');
    expect(run).not.toHaveBeenCalled();
    vi.runOnlyPendingTimers();
    expect(run).toHaveBeenCalledTimes(1);
    expect(release.state()).toBe('scheduled');
    vi.runOnlyPendingTimers();
    expect(run).toHaveBeenCalledTimes(2);
    expect(release.state()).toBe('idle');
    // A cancelled portion runs nothing when its timer fires.
    release.schedule();
    release.cancel();
    vi.runOnlyPendingTimers();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('release: destroy called from a connector handler during a portion', () => {
  // Two connectors; the first one's record handler runs `onP1` for the record p1.
  const client = (answer: ReturnType<typeof sharedAnswer>, log: Log, onP1: () => void) =>
    createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (r) => {
              log.push(`1:rec:${r.name}:${String((r as { context_user_id?: unknown }).context_user_id)}`);
              if (r.name === 'p1') onP1();
            },
            onConsentChange: (s) => void log.push(`1:consent:${s}`),
            onIdentityChange: (id) => void log.push(`1:id:${String(id)}`),
          },
          {
            onRecord: (r) => void log.push(`2:rec:${r.name}:${String((r as { context_user_id?: unknown }).context_user_id)}`),
            onConsentChange: (s) => void log.push(`2:consent:${s}`),
          },
        ],
        consent: consentOptions(answer),
      } as TelemetryConfig,
      'production',
    );

  it('a denial the check inside destroy finds stops the pass before any further record, and connectors are told denied', () => {
    const answer = sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const log: Log = [];
    const telemetry = client(answer, log, () => {
      answer.store({ state: 'denied', revocation: 'r9', reset: 'x0' });
      telemetry.destroy();
    });
    telemetry.start();
    for (const name of ['p1', 'p2', 'p3']) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    currentWebLocks()?.grantAll();
    log.length = 0;
    settle();
    expect(log.filter((line) => line.includes(':rec:') && !line.includes('session_start'))).toEqual(['1:rec:p1:undefined']);
    expect(log).toContain('1:consent:denied');
    expect(log).toContain('2:consent:denied');
  });

  it('a reset the check inside destroy finds passes no further record with the earlier user', () => {
    const answer = sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const log: Log = [];
    const telemetry = client(answer, log, () => {
      answer.store({ state: 'granted', revocation: 'r0', reset: 'x9' });
      telemetry.destroy();
    });
    telemetry.start();
    telemetry.identify('userA');
    for (const name of ['p1', 'p2', 'p3']) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    currentWebLocks()?.grantAll();
    log.length = 0;
    settle();
    expect(log.filter((line) => line.includes(':rec:') && line.endsWith(':userA'))).toEqual(['1:rec:p1:userA']);
    expect(log).toContain('1:id:undefined');
  });
});

describe('release: a consent call a handler made before destroy', () => {
  it('a grant asked for before destroy found another tab\'s denial is not stored', () => {
    const answer = sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const log: Log = [];
    const ref: { telemetry?: ReturnType<typeof createTelemetryWithBuildKind> } = {};
    ref.telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (r) => {
              log.push(`rec:${r.name}`);
              if (r.name === 'p1') {
                answer.store({ state: 'denied', revocation: 'r9', reset: 'x0' });
                // Queued behind the running portion; it runs only once destroy's check has read the denial.
                ref.telemetry?.setConsent('granted');
                ref.telemetry?.destroy();
              }
            },
            onConsentChange: (s) => void log.push(`consent:${s}`),
          },
        ],
        consent: consentOptions(answer),
      } as TelemetryConfig,
      'production',
    );
    const telemetry = ref.telemetry;
    telemetry.start();
    for (const name of ['p1', 'p2']) telemetry.logEvent(name);
    telemetry.setConsent('granted');
    currentWebLocks()?.grantAll();
    settle();
    expect(answer.stored()).toEqual({ state: 'denied', revocation: 'r9', reset: 'x0' });
    expect(log.filter((line) => line.startsWith('rec:p'))).toEqual(['rec:p1']);
  });
});
