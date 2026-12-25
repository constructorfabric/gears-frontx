// Verifies cpt-frontx-telemetry-dod-identifier-storage-ordering: orderings of the events of two live
// clients on the same browser storage and one stored consent answer, and of a new client after either
// is destroyed, keep the three promises.
//
// The test drives real clients on a storage stand-in with fake timers. Consent writes are held back
// until a `release` event grants every pending lock. It runs every sequence of up to MAX_LENGTH
// events, then a seeded random walk of longer ones. An event that cannot apply at its place is left
// out of a sequence: a start of a started client, a record with no started client, a switch to the
// state it is in, and anything on a destroyed client except a new client in its place. Such a
// sequence does what the shorter one without that event does, and that one is run.
//
// The three promises:
// 1. Once every live started client's effective state is not granted, no own change of either is
//    outstanding or unsaved and each has run a consent check since, browser storage holds none of
//    the keys. Checked at the end of every run, after a drain that lets every write succeed, grants
//    every lock and runs the backup check; every prefix of a sequence is run on its own, so this
//    covers the state after every event.
// 2. After a reset or a denial a client applied, it never stamps a session or a device identifier
//    made before it: one stamped on a record a connector received, or held in browser storage,
//    before the step that made the reset or the denial. Checked on every record.
// 3. A client that starts granted with a stored pair the marker rule accepts or adopts, and with no
//    reset called before start, keeps its device identifier in memory and in browser storage.
//    Checked at every start.
// Beside them, the write basis: a client records a pair under the stored answer's current markers
// only while some live client's latest knowledge of the answer, the later of its last read and its
// last stored own write, is granted as its `unsetCountsAsGranted` counts it. A pair an unsettled
// client wrote breaks it. A pair recorded under other markers counts as absent for every client that
// has applied the stored ones. A markers write is noted when it is made and judged at the end of the
// step, if browser storage still holds it then: a pair one consent check writes for a reset it found
// and removes for the state it read in the same check is not judged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryService } from '../services/types';
import { sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { installMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { installWebLocks } from './helpers/webLocks';
import type { LogEvent, TelemetryConsentSnapshot, TelemetryPlugin } from '../utils/types';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedMarkers, storedSession } from './helpers/storageStandIn';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const SECOND = 1000;
const SESSION_DURATION = 30 * 60 * SECOND;
// Two live clients give about twenty events at each place, so every sequence of five events would
// be millions of runs per scenario: the exhaustive part stops at MAX_LENGTH and the walk goes longer.
const MAX_LENGTH = 3;
const WALKS = 200;
const WALK_LENGTH = 24;
const TIMEOUT_MS = 240_000;

const CLIENT_EVENTS = ['start', 'granted', 'denied', 'unknown', 'reset', 'record', 'destroy'] as const;
const SHARED_EVENTS = ['release', 'fail-writes-on', 'fail-writes-off', 'tick', 'full-on', 'full-off', 'write-back', 'new-client'] as const;
type ClientEvent = `${'a' | 'b'}:${(typeof CLIENT_EVENTS)[number]}`;
type EventName = ClientEvent | (typeof SHARED_EVENTS)[number];
const EVENTS: EventName[] = [
  ...(['a', 'b'] as const).flatMap((slot) => CLIENT_EVENTS.map((event) => `${slot}:${event}` as ClientEvent)),
  ...SHARED_EVENTS,
];
type Step = { event: EventName; gap: number };

type Stored = 'empty' | 'current' | 'differing' | 'malformed' | 'no-markers';
type Scenario = { stored: Stored; unsetCountsAsGranted: boolean };

type ClientState = {
  telemetry: TelemetryService;
  lifecycle: 'created' | 'started' | 'destroyed';
  /** The state this client's connector was last told. */
  told: TelemetryConsentState | undefined;
  /** A reset was called before start. */
  resetBeforeStart: boolean;
  /** The latest step that made a reset or a denial this client applied. */
  applied: number;
  record: () => { session?: string; device?: string } | undefined;
  /** The snapshot this client's source returned last. */
  lastRead: TelemetryConsentSnapshot | undefined;
  /** The state of the later of this client's last read and its last stored own write. */
  basis: TelemetryConsentState | undefined;
};

class BrokenPromise extends Error {}

const INITIAL_MARKERS = { revocation: '', reset: '' };

function seed(stored: Stored): Record<string, string> {
  const pair = { [DEVICE_KEY]: 'seed-device', [SESSION_KEY]: storedSession('seed-session', T0 - 60 * SECOND) };
  switch (stored) {
    case 'empty':
      return {};
    case 'current':
      return { ...pair, [MARKERS_KEY]: storedMarkers(INITIAL_MARKERS.revocation, INITIAL_MARKERS.reset) };
    case 'differing':
      return { ...pair, [MARKERS_KEY]: storedMarkers('r-earlier', '') };
    case 'malformed':
      return { ...pair, [MARKERS_KEY]: '{not json' };
    case 'no-markers':
      return pair;
  }
}

// Runs one ordering from a clean page and throws a BrokenPromise naming the promise.
function runOrdering(scenario: Scenario, steps: readonly Step[]) {
  const stand = storageStandIn(seed(scenario.stored));
  // Fresh stand-ins for every run: their call logs would grow over tens of thousands of runs.
  const locks = installWebLocks();
  installMessageChannel();
  vi.stubGlobal('localStorage', stand.storage);
  // The write basis: the last markers write a client made, with whether any live client had a
  // granted basis then; judged at the end of the step on what browser storage still holds.
  let lastMarkersWrite: { value: string; based: boolean } | undefined;
  const counted = (state: TelemetryConsentState | undefined) =>
    state !== undefined && (scenario.unsetCountsAsGranted ? state !== 'denied' : state === 'granted');
  const setItem = stand.storage.setItem.bind(stand.storage);
  stand.storage.setItem = (key: string, value: string) => {
    setItem(key, value);
    if (key === MARKERS_KEY) {
      lastMarkersWrite = { value, based: clients.some((client) => client.lifecycle === 'started' && counted(client.basis)) };
    }
  };
  const checkBasis = () => {
    const stored = answer.stored();
    const held = stand.data.get(MARKERS_KEY);
    if (
      lastMarkersWrite !== undefined &&
      !lastMarkersWrite.based &&
      held === lastMarkersWrite.value &&
      held === storedMarkers(stored.revocation, stored.reset) &&
      (stand.data.has(DEVICE_KEY) || stand.data.has(SESSION_KEY))
    ) {
      throw new BrokenPromise('a client recorded a pair under the stored markers while no live client had read or stored a granted answer');
    }
  };
  let now = T0;
  vi.setSystemTime(now);
  const answer: SharedAnswer = sharedAnswer({ state: 'unknown', ...INITIAL_MARKERS });
  // The step that made each marker, so a client applying another client's reset or denial is judged
  // against the identifiers exposed before that step, not before it learned of it.
  const markerOrigin = new Map<string, number>();
  // Every identifier exposed so far, with the first step at which it was: stamped on a record a
  // connector received, or held in browser storage.
  const exposed = new Map<string, number>();
  let stepIndex = 0;
  const expose = (id: string | undefined) => {
    if (id !== undefined && !exposed.has(id)) {
      exposed.set(id, stepIndex);
    }
  };
  const exposeStorage = () => {
    expose(stand.data.get(DEVICE_KEY));
    const session = stand.data.get(SESSION_KEY);
    if (session) {
      try {
        expose((JSON.parse(session) as { id?: string }).id);
      } catch {
        // Not a session record.
      }
    }
  };
  exposeStorage();
  const clients: ClientState[] = [];
  const slots: Record<'a' | 'b', ClientState | undefined> = { a: undefined, b: undefined };
  let failWrites = false;
  let currentOwnEvent: { client: ClientState; kind: 'reset' | 'denied' } | undefined;
  // The last own reset call and the last own denial call of each client, by step.
  const ownCalls = new Map<ClientState, { reset?: number; denial?: number }>();

  // A reset or a denial the client applied: own, made by the step running now, or another client's,
  // found through the markers its last read returned.
  const applyBreak = (client: ClientState, kind: 'reset' | 'denied') => {
    let origin: number;
    if (currentOwnEvent?.client === client && currentOwnEvent.kind === kind) {
      origin = stepIndex;
    } else {
      const read = client.lastRead;
      const key = kind === 'reset' ? read?.reset : read?.revocation;
      origin = (key !== undefined ? markerOrigin.get(key) : undefined) ?? stepIndex;
    }
    client.applied = Math.max(client.applied, origin);
  };

  const build = (slot: 'a' | 'b') => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const client: ClientState = {
      telemetry: undefined as unknown as TelemetryService,
      lifecycle: 'created',
      told: undefined,
      resetBeforeStart: false,
      applied: -1,
      lastRead: undefined,
      basis: undefined,
      record: () => {
        const made = logEvent?.('probe');
        return made && { session: made.context_session_id, device: made.context_device_id };
      },
    };
    client.telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (record) => {
              expose(record.context_session_id);
              expose(record.context_device_id);
            },
            onConsentChange: (state) => {
              const before = client.told;
              client.told = state;
              // The start pass tells the state once; only a later change to denied is a denial.
              if (state === 'denied' && before !== undefined && before !== 'denied') {
                applyBreak(client, 'denied');
              }
            },
            onIdentityChange: (id) => {
              if (id === undefined) {
                applyBreak(client, 'reset');
              }
            },
          },
        ],
        consent: {
          unsetCountsAsGranted: scenario.unsetCountsAsGranted,
          consentSource: () => {
            const read = answer.consentSource();
            client.lastRead = read;
            client.basis = read.state;
            return read;
          },
          consentWriter: (next) => {
            if (failWrites) {
              throw new Error('consent writer failed');
            }
            const before = answer.stored();
            answer.consentWriter(next);
            client.basis = next.state;
            const calls = ownCalls.get(client) ?? {};
            if (next.reset !== before.reset && !markerOrigin.has(next.reset)) {
              markerOrigin.set(next.reset, calls.reset ?? stepIndex);
            }
            if (next.revocation !== before.revocation && !markerOrigin.has(next.revocation)) {
              markerOrigin.set(next.revocation, calls.denial ?? stepIndex);
            }
          },
        },
      },
      'production',
    ).plugin(probe);
    clients.push(client);
    slots[slot] = client;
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
      const first = exposed.get(id);
      if (first !== undefined && first < client.applied) {
        throw new BrokenPromise(`after a reset or a denial made at step ${client.applied} a record carries ${id}, exposed at step ${first}`);
      }
    }
    return made;
  };

  // Whether the stored pair is one the marker rule accepts or adopts for a settled client starting now.
  const acceptedAtStart = () => {
    if (!stand.data.get(DEVICE_KEY)) {
      return false;
    }
    const read = answer.stored();
    const recorded = stand.data.get(MARKERS_KEY);
    if (recorded === undefined) {
      return read.state === 'granted' && read.revocation === '' && read.reset === '';
    }
    try {
      const markers = JSON.parse(recorded) as { revocation?: unknown; reset?: unknown };
      return markers.revocation === read.revocation && markers.reset === read.reset;
    } catch {
      return false;
    }
  };

  const slotOf = (event: EventName) => (event.startsWith('a:') ? 'a' : event.startsWith('b:') ? 'b' : undefined);

  const applicable = (event: EventName): boolean => {
    const slot = slotOf(event);
    if (slot !== undefined) {
      const client = slots[slot];
      if (!client || client.lifecycle === 'destroyed') {
        return false;
      }
      switch (event.slice(2)) {
        case 'start':
          return client.lifecycle === 'created';
        case 'record':
          return client.lifecycle === 'started';
        default:
          return true;
      }
    }
    switch (event) {
      case 'new-client':
        return clients.length < 3 && (['a', 'b'] as const).some((s) => slots[s]?.lifecycle === 'destroyed');
      case 'full-on':
        return !stand.fail.set;
      case 'full-off':
        return stand.fail.set;
      case 'fail-writes-on':
        return !failWrites;
      case 'fail-writes-off':
        return failWrites;
      case 'release':
        return locks.pending() > 0;
      default:
        return clients.some((client) => client.lifecycle === 'started');
    }
  };

  const applyClientEvent = (client: ClientState, name: string) => {
    const calls = ownCalls.get(client) ?? {};
    ownCalls.set(client, calls);
    switch (name) {
      case 'start': {
        const stored = answer.stored().state;
        const grantedAtStart = scenario.unsetCountsAsGranted ? stored !== 'denied' : stored === 'granted';
        const keepsStored = grantedAtStart && !client.resetBeforeStart && acceptedAtStart();
        const storedDevice = stand.data.get(DEVICE_KEY);
        if (client.resetBeforeStart) {
          client.applied = stepIndex;
        }
        // Live from the call on: the start itself writes under the answer it reads.
        client.lifecycle = 'started';
        client.telemetry.start();
        // The third promise: a client that starts granted on an accepted or adopted pair keeps the device.
        if (keepsStored) {
          const made = checkRecord(client);
          if (made.device !== storedDevice) {
            throw new BrokenPromise('a client that started granted on an accepted pair does not stamp its device identifier');
          }
          if (stand.data.get(DEVICE_KEY) !== storedDevice) {
            throw new BrokenPromise('a client that started granted on an accepted pair lost the stored device identifier');
          }
        }
        break;
      }
      case 'granted':
      case 'denied':
      case 'unknown':
        // A state set before start is replaced by the answer the source returns at start, so the
        // answer an earlier visit left is stored for it; after start the consent write stores it.
        // A denial stored that way carries a new revocation marker, as every stored denial does.
        if (client.lifecycle === 'created') {
          const stored = answer.stored();
          const revocation = name === 'denied' && stored.state !== 'denied' ? `r-before-start-${stepIndex}` : stored.revocation;
          answer.store({ ...stored, state: name, revocation });
          markerOrigin.set(revocation, markerOrigin.get(revocation) ?? stepIndex);
        }
        if (name === 'denied') {
          calls.denial = stepIndex;
          currentOwnEvent = { client, kind: 'denied' };
        }
        client.telemetry.setConsent(name);
        break;
      case 'reset':
        calls.reset = stepIndex;
        if (client.lifecycle === 'created') {
          client.resetBeforeStart = true;
        } else {
          currentOwnEvent = { client, kind: 'reset' };
        }
        client.telemetry.resetIdentity();
        break;
      case 'record':
        checkRecord(client);
        break;
      case 'destroy':
        client.telemetry.destroy();
        client.lifecycle = 'destroyed';
        break;
    }
  };

  const apply = (event: EventName) => {
    const slot = slotOf(event);
    if (slot !== undefined) {
      applyClientEvent(slots[slot] as ClientState, event.slice(2));
    } else {
      switch (event) {
        case 'release':
          settle();
          break;
        case 'fail-writes-on':
          failWrites = true;
          break;
        case 'fail-writes-off':
          failWrites = false;
          break;
        case 'tick':
          vi.advanceTimersByTime(SECOND);
          break;
        case 'full-on':
          stand.fail.set = true;
          break;
        case 'full-off':
          stand.fail.set = false;
          break;
        case 'write-back':
          // Another tab writes a pair back under the earlier markers.
          stand.data.set(DEVICE_KEY, 'back-device');
          stand.data.set(SESSION_KEY, storedSession('back-session', now));
          stand.data.set(MARKERS_KEY, storedMarkers(INITIAL_MARKERS.revocation, INITIAL_MARKERS.reset));
          lastMarkersWrite = undefined;
          break;
        case 'new-client':
          build((['a', 'b'] as const).find((s) => slots[s]?.lifecycle === 'destroyed') as 'a' | 'b');
          break;
      }
    }
    currentOwnEvent = undefined;
    exposeStorage();
    checkBasis();
  };

  // The first promise, after a drain in which every write succeeds and every client checks.
  const drainAndCheck = () => {
    failWrites = false;
    stand.fail.set = false;
    for (let round = 0; round < 4; round += 1) {
      settle();
      vi.advanceTimersByTime(SECOND);
      settle();
    }
    checkBasis();
    const live = clients.filter((client) => client.lifecycle === 'started');
    if (live.length > 0 && live.every((client) => (client.told ?? 'unknown') !== 'granted') && stand.data.size > 0) {
      throw new BrokenPromise(
        `browser storage holds ${[...stand.data.keys()].join(', ')} while every live client is ${live.map((client) => client.told).join(', ')}`,
      );
    }
    // Every live client's next record keeps the second promise after the drain too.
    for (const client of live) {
      checkRecord(client);
    }
  };

  build('a');
  build('b');
  try {
    for (const step of steps) {
      stepIndex += 1;
      now += step.gap;
      vi.setSystemTime(now);
      apply(step.event);
    }
    const following = EVENTS.filter((event) => applicable(event));
    stepIndex += 1;
    drainAndCheck();
    return { following };
  } finally {
    for (const client of clients) {
      client.telemetry.destroy();
    }
    settle();
  }
}

function describeOrdering(scenario: Scenario, steps: readonly Step[], error: unknown) {
  const ordering = steps.map((step) => (step.gap === SECOND ? step.event : `${step.event}(+${step.gap}ms)`));
  return new Error(
    `${(error as Error).message}\n  storage ${scenario.stored}, unsetCountsAsGranted ${scenario.unsetCountsAsGranted}\n  ordering: ${ordering.join(' > ')}`,
  );
}

// Replays a prefix, checks every promise on it, and reports which events can follow it. A prefix is
// replayed from a clean page each time, because a real client cannot be copied.
function nextEvents(scenario: Scenario, prefix: readonly Step[]): EventName[] {
  try {
    return runOrdering(scenario, prefix).following;
  } catch (error) {
    throw describeOrdering(scenario, prefix, error);
  }
}

// A small seeded generator, so a failing walk can be run again.
function generator(seedValue: number) {
  let state = seedValue;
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
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The ordering walk that found a settle at a single-marker handover: the refused write handed over the
// revocation marker before the missed denial was applied, the store settled there and wrote its pair
// from before the denial under the new marker, and its switch back to browser storage took it up again.
describe('regressions', () => {
  it('a settle at the handover before a missed denial is applied does not bring back the pair from before it', () => {
    const steps: Step[] = (
      [
        ['a:unknown', 1],
        ['full-on', SECOND],
        ['b:start', SESSION_DURATION + SECOND],
        ['fail-writes-on', 1],
        ['a:start', SECOND],
        ['full-off', 60 * SECOND],
        ['b:denied', SECOND],
        ['a:record', SECOND],
        ['b:reset', 1],
        ['release', 60 * SECOND],
        ['a:record', 1],
        ['write-back', 1],
        ['b:granted', 60 * SECOND],
        ['b:destroy', SESSION_DURATION + SECOND],
        ['tick', SESSION_DURATION + SECOND],
        ['a:unknown', SESSION_DURATION + SECOND],
      ] as const
    ).map(([event, gap]) => ({ event, gap }));
    expect(nextEvents({ stored: 'no-markers', unsetCountsAsGranted: true }, steps)).toBeDefined();
  });
});

const scenarios: Scenario[] = (['empty', 'current', 'differing', 'malformed', 'no-markers'] as const).flatMap((stored) =>
  [false, true].map((unsetCountsAsGranted) => ({ stored, unsetCountsAsGranted })),
);

describe.each(scenarios)('orderings of two clients, storage $stored, unsetCountsAsGranted $unsetCountsAsGranted', (scenario) => {
  it(`keeps the three promises in every sequence of up to ${MAX_LENGTH} events and on a seeded random walk of longer ones`, () => {
    let count = 0;
    const visit = (prefix: Step[]) => {
      const following = nextEvents(scenario, prefix);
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
    expect(count).toBeGreaterThan(1000);

    const random = generator(20300101 + scenarios.indexOf(scenario));
    const gaps = [0, 1, SECOND, 60 * SECOND, SESSION_DURATION + SECOND];
    for (let walk = 0; walk < WALKS; walk += 1) {
      const steps: Step[] = [];
      for (let i = 0; i < WALK_LENGTH; i += 1) {
        const following = nextEvents(scenario, steps);
        if (following.length === 0) {
          break;
        }
        steps.push({
          event: following[Math.floor(random() * following.length)] as EventName,
          gap: gaps[Math.floor(random() * gaps.length)] as number,
        });
      }
      nextEvents(scenario, steps);
    }
  }, TIMEOUT_MS);
});
