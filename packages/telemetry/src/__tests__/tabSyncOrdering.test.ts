// Verifies cpt-frontx-telemetry-dod-tab-sync-ordering: every ordering of the tabs' events keeps
// the three promises, within the limits the tab-sync feature names. Verifies
// cpt-frontx-telemetry-dod-consent-source-ordering: every client has a consent source that reads
// one stored answer the tabs share, each consent call writes that answer first, and a consent
// change in one tab takes effect in the others: after every delivery of a consent message the
// receiving tab is under the stored answer, and every tab starts under it, also after a consent
// call before start.
//
// The test drives real clients, each tab a client on one browser-storage stand-in and one
// channel stand-in with held delivery, under fake timers. A delivery is its own event, so the
// orderings in which a message is still in flight are covered. An event that cannot apply at its
// place is left out of a sequence: that sequence does what the shorter one does, and that one is
// run. The first event of a sequence is always the first tab's, since the tabs are alike.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryService } from '../services/types';
import type { LogEvent, TelemetryPlugin } from '../utils/types';
import { channelStandIn, type StandInInstance } from './helpers/channelStandIn';
import { DEVICE_KEY, SESSION_KEY, storageStandIn, storedSession } from './helpers/storageStandIn';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const SECOND = 1000;
const SESSION_DURATION = 30 * 60 * SECOND;
const SEED_SESSION_START = T0 - 60 * SECOND;
const CHANNEL_NAME = 'telemetry_tab_sync';
const WALKS = 300;
const WALK_LENGTH = 24;
// Each test builds tens of thousands of clients; the default five seconds is too tight on a slow runner.
const TIMEOUT_MS = 240_000;

const TAB_EVENTS = [
  'start',
  'granted',
  'denied',
  'unknown',
  'reset',
  'record',
  'destroy',
  'new-client',
  'deliver',
] as const;
const CHANNEL_EVENTS = ['forge-reset', 'forge-consent', 'forge-malformed'] as const;
type TabEvent = (typeof TAB_EVENTS)[number];
type ChannelEvent = (typeof CHANNEL_EVENTS)[number];
/** `tab` is absent for an event of the channel itself. */
type Step = { tab?: number; event: TabEvent | ChannelEvent; gap: number };
type Move = Omit<Step, 'gap'>;

type Scenario = { tabs: number; seeded: boolean; unsetCountsAsGranted: boolean };

/** The identifiers that existed when a reset was made, each with the time it was made. */
type Snapshot = Map<string, number | undefined>;

type Tab = {
  telemetry: TelemetryService;
  lifecycle: 'created' | 'started' | 'destroyed';
  consent: TelemetryConsentState;
  /** The snapshot of the last reset called before start; posted as one pending announcement. */
  pendingReset: Snapshot | undefined;
  /** The channel instance this tab's client opened at start. */
  instance: StandInInstance | undefined;
  /** Every identifier of a delivered reset's snapshot: none may be stamped as the device again. */
  existed: Set<string>;
  /** The sessions among them that started before the tab applied the reset. */
  forbidden: Set<string>;
  record: () => { session?: string; device?: string } | undefined;
  spies: ReturnType<typeof vi.fn>[];
};

class BrokenPromise extends Error {}

// Runs one ordering from a clean page and throws a BrokenPromise naming the promise.
function runOrdering(scenario: Scenario, steps: readonly Step[]) {
  const stand = storageStandIn(
    scenario.seeded
      ? { [DEVICE_KEY]: 'seed-device', [SESSION_KEY]: storedSession('seed-session', SEED_SESSION_START) }
      : {},
  );
  vi.stubGlobal('localStorage', stand.storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  let now = T0;
  vi.setSystemTime(now);
  // Every identifier that exists so far, with the time it was made: the start time of a session
  // made then. A stored identifier no client made has no time, except the seeded session.
  const made = new Map<string, number | undefined>();
  if (scenario.seeded) {
    made.set('seed-session', SEED_SESSION_START);
  }
  const makeId = crypto.randomUUID.bind(crypto);
  const minted = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
    const id = makeId();
    made.set(id, now);
    return id;
  });
  // Which reset message carries which snapshot, by the posted value itself.
  const snapshots = new Map<unknown, Snapshot>();
  let script: StandInInstance | undefined;
  // A pair left behind by a tab destroyed while granted, or seeded by an earlier page load.
  let leftBehind = scenario.seeded;
  // The consent answer the application stored, which every tab's consent source reads.
  let answer: TelemetryConsentState = 'unknown';
  const tabs: Tab[] = [];

  const noteStorage = () => {
    const device = stand.data.get(DEVICE_KEY);
    if (device && !made.has(device)) {
      made.set(device, undefined);
    }
    const session = stand.data.get(SESSION_KEY);
    if (session) {
      const parsed = JSON.parse(session) as { id: string; startTime: number };
      if (!made.has(parsed.id)) {
        made.set(parsed.id, parsed.startTime);
      }
    }
  };
  const snapshot = (): Snapshot => {
    noteStorage();
    return new Map(made);
  };
  const underOptions = (state: TelemetryConsentState) =>
    state === 'unknown' && scenario.unsetCountsAsGranted ? 'granted' : state;
  const effective = (tab: Tab) => underOptions(tab.consent);
  // A started tab's effective state as its connector last learned it.
  const observed = (tab: Tab) => tab.spies[1].mock.calls.at(-1)?.[0] as TelemetryConsentState | undefined;

  const build = (index: number) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const spies = [vi.fn(), vi.fn(), vi.fn()];
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [{ onRecord: spies[0], onConsentChange: spies[1], onIdentityChange: spies[2] }],
        consent: { unsetCountsAsGranted: scenario.unsetCountsAsGranted, source: () => answer },
      },
      'production',
    ).plugin(probe);
    const tab: Tab = {
      telemetry,
      lifecycle: 'created',
      consent: 'unknown',
      pendingReset: undefined,
      instance: undefined,
      existed: new Set(),
      forbidden: new Set(),
      record: () => {
        const record = logEvent?.('probe');
        return record && { session: record.context_session_id, device: record.context_device_id };
      },
      spies,
    };
    tabs[index] = tab;
    return tab;
  };

  // The first promise, on one record of a tab.
  const checkRecord = (tab: Tab) => {
    const record = tab.record();
    if (!record) {
      throw new BrokenPromise('a started tab made no record');
    }
    if (!record.device || !record.session) {
      throw new BrokenPromise('a record lacks a session or a device identifier');
    }
    if (tab.existed.has(record.device)) {
      throw new BrokenPromise(`after a delivered reset a record carries the device ${record.device}, which existed when the reset was made`);
    }
    if (tab.forbidden.has(record.session)) {
      throw new BrokenPromise(`after a delivered reset a record carries the session ${record.session}, which started before it`);
    }
  };

  const connectorCalls = (tab: Tab) => tab.spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  const openInstance = () => tabs.some((tab) => tab.instance && !tab.instance.closed);
  // A started tab that is not granted removes both keys, which ends the left-behind exception.
  const removesKeys = (tab: Tab) => {
    if (tab.lifecycle === 'started' && effective(tab) !== 'granted') {
      leftBehind = false;
    }
  };
  // Links the reset message a call posted, if it posted one, to the snapshot taken before it.
  const linkPostedReset = (postsBefore: number, taken: Snapshot | undefined) => {
    const reset = channel
      .posts()
      .slice(postsBefore)
      .find((call) => (call.value as { kind?: unknown }).kind === 'reset');
    if (reset && taken) {
      snapshots.set(reset.value, taken);
    }
  };

  const applicable = (move: Move): boolean => {
    if (move.tab === undefined) {
      return openInstance();
    }
    const tab = tabs[move.tab];
    switch (move.event) {
      case 'new-client':
        return tab.lifecycle === 'destroyed';
      case 'start':
        return tab.lifecycle === 'created';
      case 'record':
        return tab.lifecycle === 'started';
      case 'deliver':
        return tab.lifecycle === 'started' && !!tab.instance && !tab.instance.closed && tab.instance.held.length > 0;
      default:
        return tab.lifecycle !== 'destroyed';
    }
  };

  const forge = (event: ChannelEvent) => {
    script ??= new channel.BroadcastChannel(CHANNEL_NAME);
    if (event === 'forge-reset') {
      const value = { kind: 'reset' };
      snapshots.set(value, snapshot());
      script.postMessage(value);
    } else if (event === 'forge-consent') {
      script.postMessage({ kind: 'consent', state: 'granted' });
    } else {
      script.postMessage({ kind: 'grant', state: 'granted' });
    }
  };

  const deliver = (tab: Tab) => {
    const instance = tab.instance as StandInInstance;
    const value = instance.held[0];
    const kind = (value as { kind?: unknown }).kind;
    const callsBefore = connectorCalls(tab);
    const storageBefore = stand.calls.length;
    channel.deliverNext(instance);
    if (kind === 'reset') {
      // The tab applied the reset now. A session of the snapshot that started in this very
      // millisecond is not from before the reset under the reset rule, so it is let through as a
      // session. No identifier of the snapshot may come back as the device.
      for (const [id, madeAt] of snapshots.get(value) ?? []) {
        tab.existed.add(id);
        if (madeAt === undefined || madeAt < now) {
          tab.forbidden.add(id);
        }
      }
      removesKeys(tab);
      return;
    }
    // A consent message, forged or not, makes the tab read its source: it is now under the stored
    // answer, which is the third promise with sources and the change taking effect in this tab.
    if (kind === 'consent') {
      tab.consent = answer;
      if (observed(tab) !== underOptions(answer)) {
        throw new BrokenPromise(
          `after a consent message the tab is ${String(observed(tab))}, not ${underOptions(answer)} as the stored answer ${answer} gives`,
        );
      }
      removesKeys(tab);
      return;
    }
    // The third promise: a malformed value passes nothing to the tab's connectors and leads to no
    // browser-storage call.
    if (connectorCalls(tab) !== callsBefore) {
      throw new BrokenPromise(`a ${String(kind)} message reached the tab's connector`);
    }
    if (stand.calls.length !== storageBefore) {
      throw new BrokenPromise(`a ${String(kind)} message led to a browser-storage call`);
    }
  };

  const apply = (move: Move) => {
    if (move.tab === undefined) {
      forge(move.event as ChannelEvent);
    } else {
      const tab = tabs[move.tab];
      const postsBefore = channel.posts().length;
      switch (move.event as TabEvent) {
        case 'new-client':
          build(move.tab);
          break;
        case 'start': {
          const instancesBefore = channel.instances.length;
          tab.telemetry.start();
          tab.lifecycle = 'started';
          // The read at start replaces any state a consent call before start set.
          tab.consent = answer;
          if (observed(tab) !== effective(tab)) {
            throw new BrokenPromise(`the tab started ${String(observed(tab))}, not ${effective(tab)} as the stored answer ${answer} gives`);
          }
          tab.instance = channel.instances[instancesBefore];
          linkPostedReset(postsBefore, tab.pendingReset);
          tab.pendingReset = undefined;
          removesKeys(tab);
          break;
        }
        case 'granted':
        case 'denied':
        case 'unknown':
          answer = move.event as TelemetryConsentState;
          tab.telemetry.setConsent(move.event as TelemetryConsentState);
          tab.consent = move.event as TelemetryConsentState;
          removesKeys(tab);
          break;
        case 'reset': {
          const taken = snapshot();
          tab.telemetry.resetIdentity();
          if (tab.lifecycle === 'created') {
            tab.pendingReset = taken;
          } else {
            linkPostedReset(postsBefore, taken);
            removesKeys(tab);
          }
          break;
        }
        case 'record':
          checkRecord(tab);
          break;
        case 'destroy':
          if (tab.lifecycle === 'started' && effective(tab) === 'granted') {
            leftBehind = true;
          }
          tab.telemetry.destroy();
          tab.lifecycle = 'destroyed';
          break;
        case 'deliver':
          deliver(tab);
          break;
      }
    }
    if (script) {
      script.held = [];
    }
    noteStorage();
    // The second promise: no key while a tab is started and no started tab is granted, unless a
    // pair was left behind and no started tab has removed it yet.
    const startedTabs = tabs.filter((tab) => tab.lifecycle === 'started');
    if (
      startedTabs.length > 0 &&
      startedTabs.every((tab) => effective(tab) !== 'granted') &&
      !leftBehind &&
      stand.data.size > 0
    ) {
      throw new BrokenPromise(`browser storage holds ${[...stand.data.keys()].join(', ')} while no started tab is granted`);
    }
  };

  for (let index = 0; index < scenario.tabs; index += 1) {
    build(index);
  }
  const everyBuilt: Tab[] = [...tabs];
  // Read before the clients are torn down: a destroyed client's channel holds nothing.
  let following: Move[];
  let pending: number[];
  try {
    for (const step of steps) {
      now += step.gap;
      vi.setSystemTime(now);
      apply(step);
      for (const tab of tabs) {
        if (!everyBuilt.includes(tab)) {
          everyBuilt.push(tab);
        }
      }
    }
    following = moves(scenario, steps.length === 0).filter((move) => applicable(move));
    pending = tabs.map((tab) => (tab.instance && !tab.instance.closed ? tab.instance.held.length : 0));
  } finally {
    for (const tab of everyBuilt) {
      tab.telemetry.destroy();
    }
    minted.mockRestore();
  }
  return { following, pendingFor: (tab: number) => pending[tab] };
}

function moves(scenario: Scenario, first: boolean): Move[] {
  const all: Move[] = [];
  for (let tab = 0; tab < (first ? 1 : scenario.tabs); tab += 1) {
    for (const event of TAB_EVENTS) {
      all.push({ tab, event });
    }
  }
  for (const event of CHANNEL_EVENTS) {
    all.push({ event });
  }
  return all;
}

// Replays a prefix and reports which events can follow it. A prefix is replayed from a clean page
// each time, because a real client cannot be copied.
function nextMoves(scenario: Scenario, prefix: readonly Step[]): Move[] {
  return runOrdering(scenario, prefix).following;
}

function describeOrdering(scenario: Scenario, steps: readonly Step[], error: unknown) {
  const ordering = steps.map((step) => {
    const name = step.tab === undefined ? step.event : `${step.tab}:${step.event}`;
    return step.gap === SECOND ? name : `${name}(+${step.gap}ms)`;
  });
  return new Error(
    `${(error as Error).message}\n  ${scenario.tabs} tabs, storage ${scenario.seeded ? 'seeded' : 'empty'}, unsetCountsAsGranted ${scenario.unsetCountsAsGranted}\n  ordering: ${ordering.join(' > ')}`,
  );
}

function run(scenario: Scenario, steps: readonly Step[]) {
  try {
    return runOrdering(scenario, steps);
  } catch (error) {
    throw describeOrdering(scenario, steps, error);
  }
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

describe.each([
  { tabs: 2, length: 4, atLeast: 5000 },
  { tabs: 3, length: 3, atLeast: 1000 },
])('every sequence of up to $length events for $tabs tabs', ({ tabs, length, atLeast }) => {
  it.each([false, true])('keeps the three promises, unsetCountsAsGranted %s', (unsetCountsAsGranted) => {
    const scenario: Scenario = { tabs, seeded: false, unsetCountsAsGranted };
    let count = 0;
    const visit = (prefix: Step[]) => {
      let following: Move[];
      try {
        following = nextMoves(scenario, prefix);
      } catch (error) {
        throw describeOrdering(scenario, prefix, error);
      }
      count += 1;
      if (prefix.length === length) {
        return;
      }
      for (const move of following) {
        visit([...prefix, { ...move, gap: SECOND }]);
      }
    };
    visit([]);
    // Guards the enumeration itself: far fewer sequences would mean it stopped early.
    expect(count).toBeGreaterThan(atLeast);
  }, TIMEOUT_MS);
});

describe('targeted sequences among three tabs', () => {
  const step = (tab: number | undefined, event: Step['event'], gap = 0): Step => ({ tab, event, gap });
  // Three started tabs with nothing pending: each start posts what was asked for before it.
  const threeStarted = (third: 'granted' | 'unknown'): Step[] => {
    const scenario: Scenario = { tabs: 3, seeded: false, unsetCountsAsGranted: false };
    const steps: Step[] = [
      step(0, 'granted'),
      step(0, 'start'),
      step(1, 'granted'),
      step(1, 'start'),
      ...(third === 'granted' ? [step(2, 'granted')] : []),
      step(2, 'start'),
    ];
    for (const tab of [0, 1, 2]) {
      for (let pending = run(scenario, steps).pendingFor(tab); pending > 0; pending -= 1) {
        steps.push(step(tab, 'deliver'));
      }
    }
    // Each start posted one consent message at most, so something was pending and is delivered.
    expect(steps.length).toBeGreaterThan(third === 'granted' ? 6 : 5);
    expect([0, 1, 2].map((tab) => run(scenario, steps).pendingFor(tab))).toEqual([0, 0, 0]);
    return steps;
  };
  const scenario: Scenario = { tabs: 3, seeded: false, unsetCountsAsGranted: false };

  it.each(['granted', 'unknown'] as const)(
    'one reset delivered in both orders with gaps of 0 and 1 ms, third tab %s',
    (third) => {
      const setup = threeStarted(third);
      for (const order of [
        [1, 2],
        [2, 1],
      ]) {
        for (const resetGap of [0, 1]) {
          for (const firstGap of [0, 1]) {
            for (const secondGap of [0, 1]) {
              const result = run(scenario, [
                ...setup,
                step(0, 'reset', resetGap),
                step(order[0], 'deliver', firstGap),
                step(order[1], 'deliver', secondGap),
                step(0, 'record'),
                step(1, 'record'),
                step(2, 'record'),
                step(0, 'record', 1),
                step(1, 'record'),
                step(2, 'record'),
              ]);
              expect(result.pendingFor(1) + result.pendingFor(2)).toBe(0);
            }
          }
        }
      }
    },
    TIMEOUT_MS,
  );

  it.each(['granted', 'unknown'] as const)(
    'a session made through expiry in the millisecond of a reset and its delivery, third tab %s',
    (third) => {
      // The second tab makes a session through expiry at t, the first resets at t, and the message
      // reaches both others at t. Each tab then reads the session another tab made at t.
      for (const order of [
        [1, 2],
        [2, 1],
      ]) {
        const result = run(scenario, [
          ...threeStarted(third),
          step(1, 'record', SESSION_DURATION + SECOND),
          step(0, 'reset'),
          step(order[0], 'deliver'),
          step(order[1], 'deliver'),
          step(0, 'record'),
          step(1, 'record'),
          step(2, 'record'),
          step(2, 'granted'),
          step(0, 'deliver'),
          step(1, 'deliver'),
          step(2, 'record'),
          step(0, 'record'),
        ]);
        expect(result.pendingFor(1) + result.pendingFor(2)).toBe(0);
      }
    },
  );

  it('a granted tab destroyed and another started not granted in the same millisecond', () => {
    for (const second of ['unknown', 'denied'] as const) {
      run(scenario, [
        step(0, 'granted'),
        step(0, 'start'),
        step(0, 'record'),
        step(0, 'destroy'),
        ...(second === 'denied' ? [step(1, 'denied')] : []),
        step(1, 'start'),
        step(1, 'record'),
      ]);
    }
  });
});

describe.each([2, 3])('a seeded random walk for %i tabs', (tabs) => {
  it.each([
    { seeded: false, unsetCountsAsGranted: false },
    { seeded: false, unsetCountsAsGranted: true },
    { seeded: true, unsetCountsAsGranted: false },
    { seeded: true, unsetCountsAsGranted: true },
  ])('keeps the three promises, storage seeded $seeded, unsetCountsAsGranted $unsetCountsAsGranted', (setting) => {
    const scenario: Scenario = { tabs, ...setting };
    const random = generator(20300200 + tabs * 10 + (setting.seeded ? 2 : 0) + (setting.unsetCountsAsGranted ? 1 : 0));
    const gaps = [0, 1, SECOND, 60 * SECOND, SESSION_DURATION + SECOND];
    for (let walk = 0; walk < WALKS; walk += 1) {
      const steps: Step[] = [];
      for (let i = 0; i < WALK_LENGTH; i += 1) {
        let following: Move[];
        try {
          following = nextMoves(scenario, steps);
        } catch (error) {
          throw describeOrdering(scenario, steps, error);
        }
        if (following.length === 0) {
          break;
        }
        steps.push({
          ...following[Math.floor(random() * following.length)],
          gap: gaps[Math.floor(random() * gaps.length)],
        });
      }
      run(scenario, steps);
    }
  }, TIMEOUT_MS);
});
