// Verifies cpt-frontx-telemetry-dod-identifier-storage-ordering: every ordering of a client's
// events, and of a new client on the same browser storage, keeps the three promises.
//
// The test drives real clients on a storage stand-in with fake timers. It runs every sequence of
// up to five events, then a seeded random walk of longer ones. An event that cannot apply at its
// place is left out of a sequence: a start of a started client, a record with no started client,
// a storage switch to the state it is in, and anything on a destroyed client except a new client.
// Such a sequence does what the shorter one without that event does, and that one is run.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryService } from '../services/types';
import { ownStoredAnswer } from './helpers/consentSource';
import type { LogEvent, TelemetryPlugin } from '../utils/types';
import { DEVICE_KEY, SESSION_KEY, storageStandIn, storedSession } from './helpers/storageStandIn';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const SECOND = 1000;
const SESSION_DURATION = 30 * 60 * SECOND;
const MAX_LENGTH = 5;
const WALKS = 300;
const WALK_LENGTH = 24;
// Each test builds tens of thousands of clients; the default five seconds is too tight on a slow runner.
const TIMEOUT_MS = 120_000;

const EVENTS = [
  'start',
  'granted',
  'denied',
  'unknown',
  'reset',
  'record',
  'full-on',
  'full-off',
  'destroy',
  'new-client',
] as const;
type EventName = (typeof EVENTS)[number];
type Step = { event: EventName; gap: number };

type Scenario = { seeded: boolean; unsetCountsAsGranted: boolean };

type ClientState = {
  telemetry: TelemetryService;
  lifecycle: 'created' | 'started' | 'destroyed';
  consent: TelemetryConsentState;
  resetPending: boolean;
  /** Identifiers that existed before this client's last reset or denial; undefined with neither applied. */
  beforeReset: Set<string> | undefined;
  record: () => { session?: string; device?: string } | undefined;
};

class BrokenPromise extends Error {}

// Runs one ordering from a clean page and throws a BrokenPromise naming the promise.
function runOrdering(scenario: Scenario, steps: readonly Step[]) {
  const stand = storageStandIn(
    scenario.seeded
      ? { [DEVICE_KEY]: 'seed-device', [SESSION_KEY]: storedSession('seed-session', T0 - 60 * SECOND) }
      : {},
  );
  vi.stubGlobal('localStorage', stand.storage);
  let now = T0;
  vi.setSystemTime(now);
  // Every identifier that exists so far: seen in browser storage or on a record, or made by a
  // client, so an identifier that stayed in memory and was never recorded counts too.
  const seen = new Set<string>();
  const makeId = crypto.randomUUID.bind(crypto);
  const minted = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
    const id = makeId();
    seen.add(id);
    return id;
  });
  const clients: ClientState[] = [];

  const storedIds = () => {
    const ids: string[] = [];
    const device = stand.data.get(DEVICE_KEY);
    if (device) {
      ids.push(device);
    }
    const session = stand.data.get(SESSION_KEY);
    if (session) {
      ids.push((JSON.parse(session) as { id: string }).id);
    }
    return ids;
  };
  const noteStorage = () => storedIds().forEach((id) => seen.add(id));
  const effective = (client: ClientState) =>
    client.consent === 'unknown' && scenario.unsetCountsAsGranted ? 'granted' : client.consent;

  const build = () => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    // Each client reads its own stored answer, which its consent calls write first.
    const owned = ownStoredAnswer<TelemetryService>();
    const telemetry = owned.follow(
      createTelemetryWithBuildKind(
        {
          appName: 'app',
          appVersion: '1',
          autocapture: false,
          navigationCapture: false,
          connectors: [{}],
          consent: { unsetCountsAsGranted: scenario.unsetCountsAsGranted, source: owned.source },
        },
        'production',
      ).plugin(probe),
    );
    const client: ClientState = {
      telemetry,
      lifecycle: 'created',
      consent: 'unknown',
      resetPending: false,
      beforeReset: undefined,
      record: () => {
        const made = logEvent?.('probe');
        return made && { session: made.context_session_id, device: made.context_device_id };
      },
    };
    clients.push(client);
    return client;
  };

  // The second promise, on one record of a client.
  const checkRecord = (client: ClientState) => {
    const made = client.record();
    if (!made) {
      throw new BrokenPromise('a started client made no record');
    }
    if (!made.device || !made.session) {
      throw new BrokenPromise('a record lacks a session or a device identifier');
    }
    for (const id of [made.device, made.session]) {
      if (client.beforeReset?.has(id)) {
        throw new BrokenPromise(`after a reset or a denial a record carries ${id}, made before it`);
      }
      seen.add(id);
    }
    return made;
  };

  const applicable = (event: EventName): boolean => {
    const client = clients[clients.length - 1];
    switch (event) {
      case 'new-client':
        return client.lifecycle === 'destroyed' && clients.length < 2;
      case 'start':
        return client.lifecycle === 'created';
      case 'record':
        return client.lifecycle === 'started';
      case 'full-on':
        return !stand.fail.set;
      case 'full-off':
        return stand.fail.set;
      default:
        return client.lifecycle !== 'destroyed';
    }
  };

  const apply = (event: EventName) => {
    let client = clients[clients.length - 1];
    switch (event) {
      case 'new-client':
        client = build();
        break;
      case 'start': {
        noteStorage();
        const storedDevice = stand.data.get(DEVICE_KEY);
        if (client.resetPending || effective(client) === 'denied') {
          client.resetPending = false;
          client.beforeReset = new Set(seen);
        }
        const keepsStored = effective(client) === 'granted' && !!storedDevice && !client.beforeReset;
        client.telemetry.start();
        client.lifecycle = 'started';
        // The third promise: a client that starts granted keeps the stored device identifier.
        if (keepsStored) {
          if (stand.data.get(DEVICE_KEY) !== storedDevice) {
            throw new BrokenPromise('a client that started granted replaced the stored device identifier');
          }
          if (checkRecord(client).device !== storedDevice) {
            throw new BrokenPromise('a client that started granted does not stamp the stored device identifier');
          }
        }
        break;
      }
      case 'granted':
      case 'denied':
      case 'unknown':
        // A change to denied after start replaces the pair as a reset does.
        if (event === 'denied' && client.lifecycle === 'started' && client.consent !== 'denied') {
          noteStorage();
          client.beforeReset = new Set(seen);
        }
        client.telemetry.setConsent(event);
        client.consent = event;
        break;
      case 'reset':
        if (client.lifecycle === 'created') {
          client.resetPending = true;
        } else {
          noteStorage();
          client.beforeReset = new Set(seen);
        }
        client.telemetry.resetIdentity();
        break;
      case 'record':
        checkRecord(client);
        break;
      case 'full-on':
        stand.fail.set = true;
        break;
      case 'full-off':
        stand.fail.set = false;
        break;
      case 'destroy':
        client.telemetry.destroy();
        client.lifecycle = 'destroyed';
        break;
    }
    noteStorage();
    // The first promise: no key while a started client's effective state is not granted.
    if (client.lifecycle === 'started' && effective(client) !== 'granted' && stand.data.size > 0) {
      throw new BrokenPromise(`browser storage holds ${[...stand.data.keys()].join(', ')} while consent is ${effective(client)}`);
    }
  };

  build();
  try {
    for (const step of steps) {
      now += step.gap;
      vi.setSystemTime(now);
      apply(step.event);
    }
  } finally {
    for (const client of clients) {
      client.telemetry.destroy();
    }
    minted.mockRestore();
  }
  return { applicable };
}

// Replays a prefix and reports which events can follow it. A prefix is replayed from a clean page
// each time, because a real client cannot be copied.
function nextEvents(scenario: Scenario, prefix: readonly Step[]): EventName[] {
  const { applicable } = runOrdering(scenario, prefix);
  return EVENTS.filter((event) => applicable(event));
}

function describeOrdering(scenario: Scenario, steps: readonly Step[], error: unknown) {
  const ordering = steps.map((step) => (step.gap === SECOND ? step.event : `${step.event}(+${step.gap}ms)`));
  return new Error(
    `${(error as Error).message}\n  storage ${scenario.seeded ? 'seeded' : 'empty'}, unsetCountsAsGranted ${scenario.unsetCountsAsGranted}\n  ordering: ${ordering.join(' > ')}`,
  );
}

// A small seeded generator, so a failing walk can be run again.
function generator(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const scenarios: Scenario[] = [
  { seeded: false, unsetCountsAsGranted: false },
  { seeded: false, unsetCountsAsGranted: true },
  { seeded: true, unsetCountsAsGranted: false },
  { seeded: true, unsetCountsAsGranted: true },
];

describe.each(scenarios)('orderings, storage seeded $seeded, unsetCountsAsGranted $unsetCountsAsGranted', (scenario) => {
  it(`keeps the three promises in every sequence of up to ${MAX_LENGTH} events`, () => {
    let count = 0;
    const visit = (prefix: Step[]) => {
      let following: EventName[];
      try {
        following = nextEvents(scenario, prefix);
      } catch (error) {
        throw describeOrdering(scenario, prefix, error);
      }
      count += 1;
      if (prefix.length === MAX_LENGTH) {
        return;
      }
      for (const event of following) {
        visit([...prefix, { event, gap: SECOND }]);
      }
    };
    visit([]);
    // Guards the enumeration itself: far fewer sequences would mean it stopped early.
    expect(count).toBeGreaterThan(5000);
  }, TIMEOUT_MS);

  it('keeps the three promises on a seeded random walk of longer sequences', () => {
    const random = generator(scenario.seeded ? 20300101 : 20300102);
    const gaps = [0, 1, SECOND, 60 * SECOND, SESSION_DURATION + SECOND];
    for (let walk = 0; walk < WALKS; walk += 1) {
      const steps: Step[] = [];
      for (let i = 0; i < WALK_LENGTH; i += 1) {
        let following: EventName[];
        try {
          following = nextEvents(scenario, steps);
        } catch (error) {
          throw describeOrdering(scenario, steps, error);
        }
        if (following.length === 0) {
          break;
        }
        steps.push({
          event: following[Math.floor(random() * following.length)],
          gap: gaps[Math.floor(random() * gaps.length)],
        });
      }
      try {
        runOrdering(scenario, steps);
      } catch (error) {
        throw describeOrdering(scenario, steps, error);
      }
    }
  }, TIMEOUT_MS);
});
