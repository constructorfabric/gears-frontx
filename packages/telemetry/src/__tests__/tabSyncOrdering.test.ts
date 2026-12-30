// Verifies cpt-frontx-telemetry-dod-tab-sync-ordering: every ordering of the tabs' events keeps
// the three promises, within the limits the tab-sync feature names. Verifies
// cpt-frontx-telemetry-dod-consent-source-ordering: every client, a new one in a destroyed tab
// included, has a consent source and a consent writer over one shared stored snapshot and the Web
// Locks stand-in. The grant of a tab's next pending lock request and a tick of its backup check
// are events, so a write is stored only when its grant comes. A grant event runs the write's read,
// build and store under the lock, then releases it and runs the write's steps after the lock (the
// comparison, the announcement, a check that waited, the release request) in the same event, as
// the continuation of the browser's lock promise does. After every delivery of a message
// and every tick the receiving tab is under the shared snapshot unless it has an unsaved change,
// and every tab starts under it, also after a consent call before start, which the read at start
// replaces and which is neither written nor announced.
//
// A reset is found through the shared answer's reset marker, not through the message: the
// identifiers that existed at each `resetIdentity()` call are linked to the marker its write stores,
// and a tab's forbidden set grows when its own consent check (or a consent write's comparison)
// reads that marker as changed. A delivered message of either kind only makes the tab read: a
// forged one changes nothing unless the shared snapshot changed.
//
// The test drives real clients, each tab a client on one browser-storage stand-in, one channel
// stand-in with held delivery and one Web Locks stand-in with held grants, under fake timers.
// A message of the client's own release channel is delivered after every event; it is no event. A delivery is its own event, so the
// orderings in which a message is still in flight are covered. An event that cannot apply at its
// place is left out of a sequence: that sequence does what the shorter one does, and that one is
// run. The first event of a sequence is always the first tab's, since the tabs are alike.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryService } from '../services/types';
import type { LogEvent, TelemetryConsentSnapshot, TelemetryPlugin } from '../utils/types';
import { channelStandIn, type StandInInstance } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { installMessageChannel } from './helpers/messageChannel';
import { currentOwner, withOwner } from './helpers/owner';
import { settleMessages } from './helpers/settle';
import { installWebLocks } from './helpers/webLocks';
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
  'grant',
  'tick',
] as const;
const CHANNEL_EVENTS = ['forge-reset', 'forge-consent', 'forge-malformed'] as const;
type TabEvent = (typeof TAB_EVENTS)[number];
type ChannelEvent = (typeof CHANNEL_EVENTS)[number];
/** `tab` is absent for an event of the channel itself. */
type Step = { tab?: number; event: TabEvent | ChannelEvent; gap: number };
type Move = Omit<Step, 'gap'>;

// A connector handler that records its calls. A `vi.fn` mock would stay registered with vitest and
// keep every record it was called with for the whole file, over tens of thousands of clients.
type CallLog = { (...args: unknown[]): void; mock: { calls: unknown[][] } };
const callLog = (): CallLog => {
  const calls: unknown[][] = [];
  const log = ((...args: unknown[]) => void calls.push(args)) as CallLog;
  log.mock = { calls };
  return log;
};

type Scenario = { tabs: number; seeded: boolean; unsetCountsAsGranted: boolean; dropMessages?: boolean };

/** The identifiers that existed when a reset was made, each with the time it was made. */
type Snapshot = Map<string, number | undefined>;

type Tab = {
  telemetry: TelemetryService;
  lifecycle: 'created' | 'started' | 'destroyed';
  /** Tags the Web Locks requests, the channel and the backup timer of this client. */
  owner: number;
  /** The snapshot of the last reset called before start; its write is requested at start. */
  pendingReset: Snapshot | undefined;
  /** The snapshots of the resets whose writes are not stored yet, oldest first. */
  resets: Snapshot[];
  /** The channel instance this tab's client opened at start. */
  instance: StandInInstance | undefined;
  /** Every identifier of a delivered reset's snapshot: none may be stamped as the device again. */
  existed: Set<string>;
  /** The sessions among them that started before the tab applied the reset. */
  forbidden: Set<string>;
  record: () => { session?: string; device?: string } | undefined;
  spies: CallLog[];
};

class BrokenPromise extends Error {}

// Runs one ordering from a clean page and throws a BrokenPromise naming the promise.
function runOrdering(scenario: Scenario, steps: readonly Step[]) {
  const stand = storageStandIn(
    scenario.seeded
      ? { [DEVICE_KEY]: 'seed-device', [SESSION_KEY]: storedSession('seed-session', SEED_SESSION_START) }
      : {},
  );
  // Fresh stand-ins for every run: their call logs would grow over tens of thousands of runs.
  const locks = installWebLocks();
  installMessageChannel();
  vi.stubGlobal('localStorage', stand.storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  channel.dropPosts(scenario.dropMessages === true);
  // The backup timers by the client that set them, so a tick runs one tab's backup check. Time
  // never advances by itself under these fake timers, so a timer runs only as a tick event.
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const timers = new Map<unknown, { owner: unknown; callback: () => void }>();
  globalThis.setInterval = ((callback: () => void, delay?: number, ...rest: unknown[]) => {
    const handle = (realSetInterval as (...args: unknown[]) => unknown)(callback, delay, ...rest);
    if (delay === SECOND && currentOwner() !== undefined) {
      timers.set(handle, { owner: currentOwner(), callback });
    }
    return handle;
  }) as typeof setInterval;
  globalThis.clearInterval = ((handle: unknown) => {
    timers.delete(handle);
    (realClearInterval as (handle: unknown) => void)(handle);
  }) as typeof clearInterval;
  let nextOwner = 1;
  const timerOf = (tab: Tab) => [...timers.values()].find((timer) => timer.owner === tab.owner);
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
  // Which reset marker was made by which call, with the identifiers that existed at that call.
  const snapshots = new Map<string, Snapshot>();
  // What each tab's source returned and its writer stored, in order, for the oracle's own model of
  // the consent check. A read followed at once by a write of the same tab is the write's read inside the lock.
  // `atCall` marks a read or a write made inside a `setConsent` or `resetIdentity` call: the store at
  // the call of a denial or a reset, which applies nothing it reads.
  type TabLog = { kind: 'read' | 'write'; snapshot: TelemetryConsentSnapshot; atCall: boolean };
  let inCall = false;
  const call = (run: () => void) => {
    inCall = true;
    try {
      run();
    } finally {
      inCall = false;
    }
  };
  const logs: TabLog[][] = [];
  const modelApplied: ({ revocation: string; reset: string } | undefined)[] = [];
  let script: StandInInstance | undefined;
  // A pair left behind by a tab destroyed while granted, or seeded by an earlier page load.
  let leftBehind = scenario.seeded;
  // The consent answer the application stored, which every tab's consent source reads.
  const shared = sharedAnswer();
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
  // A started tab's effective state as its connector last learned it.
  const observed = (tab: Tab) => tab.spies[1].mock.calls.at(-1)?.[0] as TelemetryConsentState | undefined;
  const granted = (tab: Tab) => observed(tab) === 'granted';
  // The state the shared snapshot gives under the options, which a tab without an unsaved change is under.
  const stored = () => underOptions(shared.stored().state);
  // A tab has an unsaved change while a write of its client waits for its lock.
  const unsaved = (tab: Tab) => locks.pending(tab.owner) > 0;

  const build = (index: number) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const spies = [callLog(), callLog(), callLog()];
    const log: TabLog[] = [];
    logs[index] = log;
    modelApplied[index] = undefined;
    const source = () => {
      const read = shared.consentSource();
      log.push({ kind: 'read', snapshot: { ...read }, atCall: inCall });
      return read;
    };
    const writer = (next: TelemetryConsentSnapshot) => {
      log.push({ kind: 'write', snapshot: { ...next }, atCall: inCall });
      shared.consentWriter(next);
    };
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [{ onRecord: spies[0], onConsentChange: spies[1], onIdentityChange: spies[2] }],
        consent: consentOptions(
          { consentSource: source, consentWriter: writer },
          { unsetCountsAsGranted: scenario.unsetCountsAsGranted },
        ),
      },
      'production',
    ).plugin(probe);
    const tab: Tab = {
      telemetry,
      lifecycle: 'created',
      owner: nextOwner++,
      pendingReset: undefined,
      resets: [],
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
  const checkRecord = (tab: Tab, record: { session?: string; device?: string } | undefined) => {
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
  // A started tab that is not granted after an event that made it start, call `setConsent`, apply
  // a reset or run its consent check has removed both keys, which ends the left-behind exception.
  const removesKeys = (tab: Tab) => {
    if (tab.lifecycle === 'started' && !granted(tab)) {
      leftBehind = false;
    }
  };
  // The tab's consent check, or a consent write's comparison, read a changed reset marker: it
  // applied the reset that made it. No identifier of the snapshot may come back as the device.
  const appliesMarker = (tab: Tab, marker: string) => {
    // A session of the snapshot that started in this very millisecond is not from before the
    // reset under the reset rule, so it is let through as a session.
    for (const [id, madeAt] of snapshots.get(marker) ?? []) {
      tab.existed.add(id);
      if (madeAt === undefined || madeAt < now) {
        tab.forbidden.add(id);
      }
    }
  };
  // Replays what each tab's source returned and its writer stored since the last event, in order.
  const processLogs = () => {
    tabs.forEach((tab, index) => {
      const log = logs[index] ?? [];
      for (let at = 0; at < log.length; at += 1) {
        const entry = log[at];
        if (entry.kind === 'write') {
          // A write that changed the reset marker stores the oldest reset of this client not stored yet;
          // a write under the lock that stores again a marker the store at the call stored stores none.
          const before = log[at - 1];
          if (
            before?.kind === 'read' &&
            before.snapshot.reset !== entry.snapshot.reset &&
            !snapshots.has(entry.snapshot.reset)
          ) {
            const taken = tab.resets.shift();
            if (taken) {
              snapshots.set(entry.snapshot.reset, taken);
            }
          }
          continue;
        }
        // A read at the call applies nothing: the client only builds the snapshot it stores there.
        if (tab.lifecycle === 'destroyed' || entry.atCall) {
          continue;
        }
        const read = entry.snapshot;
        const next = log[at + 1];
        const applied = modelApplied[index];
        if (applied === undefined) {
          // The read at start, or the first read of a client whose read at start failed: the baseline.
          modelApplied[index] = { revocation: read.revocation, reset: read.reset };
        } else if (next?.kind === 'write') {
          // A consent write applies a missed reset itself; a reset write needs nothing more for it.
          const resetWrite = next.snapshot.reset !== read.reset;
          if (!resetWrite && read.reset !== applied.reset) {
            appliesMarker(tab, read.reset);
          }
          modelApplied[index] = { revocation: next.snapshot.revocation, reset: next.snapshot.reset };
        } else {
          if (read.reset !== applied.reset) {
            appliesMarker(tab, read.reset);
          }
          modelApplied[index] = { revocation: read.revocation, reset: read.reset };
        }
      }
      log.length = 0;
    });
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
      case 'grant':
        return tab.lifecycle === 'started' && unsaved(tab);
      case 'tick':
        return tab.lifecycle === 'started' && timerOf(tab) !== undefined;
      case 'deliver':
        return tab.lifecycle === 'started' && !!tab.instance && !tab.instance.closed && tab.instance.held.length > 0;
      default:
        return tab.lifecycle !== 'destroyed';
    }
  };

  const forge = (event: ChannelEvent) => {
    script ??= new channel.BroadcastChannel(CHANNEL_NAME);
    if (event === 'forge-reset') {
      script.postMessage({ kind: 'reset' });
    } else if (event === 'forge-consent') {
      script.postMessage({ kind: 'consent', state: 'granted' });
    } else {
      script.postMessage({ kind: 'grant', state: 'granted' });
    }
  };

  // The consent-source check after a delivery of a consent or reset message and after a tick: the
  // tab is under the shared snapshot, unless it had an unsaved change.
  const checkUnderSnapshot = (tab: Tab, what: string, hadUnsaved: boolean) => {
    if (!hadUnsaved && observed(tab) !== stored()) {
      throw new BrokenPromise(
        `after ${what} the tab is ${String(observed(tab))}, not ${stored()} as the shared snapshot ${shared.stored().state} gives`,
      );
    }
  };

  const deliver = (tab: Tab) => {
    const instance = tab.instance as StandInInstance;
    const value = instance.held[0];
    const kind = (value as { kind?: unknown }).kind;
    const callsBefore = connectorCalls(tab);
    const storageBefore = stand.calls.length;
    // Nothing the tab applied before is changed in the shared answer, and the state it holds is the stored one.
    const snapshotNow = shared.stored();
    const applied = modelApplied[tabs.indexOf(tab)];
    const hadUnsaved = unsaved(tab);
    const unchanged =
      applied !== undefined &&
      applied.reset === snapshotNow.reset &&
      applied.revocation === snapshotNow.revocation &&
      observed(tab) === stored();
    channel.deliverNext(instance);
    // A message of either kind makes the tab read its source once, and no more: it is now under the
    // shared snapshot, which is the third promise with sources and the change taking effect in this tab.
    if (kind === 'consent' || kind === 'reset') {
      checkUnderSnapshot(tab, `a ${String(kind)} message`, hadUnsaved);
      // A forged message of either kind changes nothing unless the shared snapshot changed.
      if (unchanged && connectorCalls(tab) !== callsBefore) {
        throw new BrokenPromise(`a ${String(kind)} message reached the tab's connector although no marker and no state changed`);
      }
      processLogs();
      // A check that waited for an outstanding write applied nothing and removed nothing.
      if (!hadUnsaved) {
        removesKeys(tab);
      }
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

  const applyTab = (index: number, event: TabEvent) => {
    const tab = tabs[index];
    switch (event) {
      case 'new-client':
        build(index);
        break;
      case 'start': {
        const instancesBefore = channel.instances.length;
        tab.telemetry.start();
        tab.lifecycle = 'started';
        // The read at start replaces any state a consent call before start set: the tab starts
        // under the shared snapshot.
        if (observed(tab) !== stored()) {
          throw new BrokenPromise(
            `the tab started ${String(observed(tab))}, not ${stored()} as the shared snapshot ${shared.stored().state} gives`,
          );
        }
        tab.instance = channel.instances[instancesBefore];
        // A reset called before start is written after the start pass.
        if (tab.pendingReset) {
          tab.resets.push(tab.pendingReset);
        }
        tab.pendingReset = undefined;
        removesKeys(tab);
        break;
      }
      case 'granted':
      case 'denied':
      case 'unknown':
        // After start the client's consent write stores the answer once its lock is granted, and a
        // denial or a reset already at the call; before start the call is replaced by the read at
        // start and nothing is stored.
        {
          const before = observed(tab);
          call(() => tab.telemetry.setConsent(event));
          // A call removes both keys when it moves the effective state from granted or into denied; one
          // that leaves a state that is not granted as it is, or moves it from denied to unknown, removes nothing.
          const after = observed(tab);
          if (before === 'granted' || (after === 'denied' && before !== 'denied')) {
            removesKeys(tab);
          }
        }
        break;
      case 'reset': {
        const taken = snapshot();
        call(() => tab.telemetry.resetIdentity());
        if (tab.lifecycle === 'created') {
          tab.pendingReset = taken;
        } else {
          tab.resets.push(taken);
          removesKeys(tab);
        }
        break;
      }
      case 'record': {
        const record = tab.record();
        // A check the record's own stale check ran is replayed before the record is judged.
        processLogs();
        checkRecord(tab, record);
        break;
      }
      case 'destroy': {
        const wasGranted = tab.lifecycle === 'started' && granted(tab);
        tab.telemetry.destroy();
        // The consent check inside destroy applies what it reads, so a tab can end granted there
        // and leave its pair as a tab destroyed while granted does.
        if (wasGranted || (tab.lifecycle === 'started' && granted(tab))) {
          leftBehind = true;
        }
        tab.lifecycle = 'destroyed';
        break;
      }
      case 'deliver':
        deliver(tab);
        break;
      case 'grant':
        // A write that is stored applies nothing to this tab, so it removes no key.
        locks.grantNext(tab.owner);
        break;
      case 'tick': {
        const hadUnsaved = unsaved(tab);
        (timerOf(tab) as { callback: () => void }).callback();
        processLogs();
        checkUnderSnapshot(tab, 'a tick of the backup check', hadUnsaved);
        if (!hadUnsaved) {
          removesKeys(tab);
        }
        break;
      }
    }
  };

  const apply = (move: Move) => {
    if (move.tab === undefined) {
      forge(move.event as ChannelEvent);
    } else {
      const index = move.tab;
      withOwner(tabs[index].owner, () => applyTab(index, move.event as TabEvent));
    }
    // Every pending message of a client's own release channel is delivered after every event; no
    // lock is granted but by a grant event.
    settleMessages();
    processLogs();
    if (script) {
      script.held = [];
    }
    noteStorage();
    // The second promise: no key while a tab is started and no started tab is granted, unless a
    // pair was left behind and no started tab has removed it yet.
    const startedTabs = tabs.filter((tab) => tab.lifecycle === 'started');
    if (
      startedTabs.length > 0 &&
      startedTabs.every((tab) => !granted(tab)) &&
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
      withOwner(tab.owner, () => tab.telemetry.destroy());
    }
    minted.mockRestore();
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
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
  { tabs: 2, length: 4, atLeast: 10000 },
  { tabs: 3, length: 3, atLeast: 2000 },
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
  const scenarioOf = (dropMessages: boolean): Scenario => ({ tabs: 3, seeded: false, unsetCountsAsGranted: false, dropMessages });
  const scenario = scenarioOf(false);
  // Three started tabs with nothing pending: the first tab stores a grant after its start, the
  // second starts under it, and the third either granted before its start, so all three are
  // granted, or made no consent call before its start and starts under the shared snapshot.
  const threeStarted = (third: 'granted' | 'unknown', dropMessages = false): Step[] => {
    const steps: Step[] = [
      step(0, 'start'),
      step(0, 'granted'),
      step(0, 'grant'),
      step(1, 'start'),
      ...(third === 'granted' ? [step(2, 'granted')] : []),
      step(2, 'start'),
    ];
    // Whatever message is still pending is delivered, so no tab has anything left.
    for (const tab of [0, 1, 2]) {
      for (let pending = run(scenarioOf(dropMessages), steps).pendingFor(tab); pending > 0; pending -= 1) {
        steps.push(step(tab, 'deliver'));
      }
    }
    expect([0, 1, 2].map((tab) => run(scenarioOf(dropMessages), steps).pendingFor(tab))).toEqual([0, 0, 0]);
    return steps;
  };

  // One reset in the first tab, its write granted, then both other tabs learn of it, each in
  // both orders and with gaps of 0 and 1 ms between the write and the two ways of learning,
  // then a record in each tab. Learning is a delivery of the message, or, with every message
  // dropped, a tick of the backup check.
  const resetThenLearn = (third: 'granted' | 'unknown', dropMessages: boolean) => {
    const learn = dropMessages ? 'tick' : 'deliver';
    const setup = threeStarted(third, dropMessages);
    for (const order of [
      [1, 2],
      [2, 1],
    ]) {
      for (const writeGap of [0, 1]) {
        for (const firstGap of [0, 1]) {
          for (const secondGap of [0, 1]) {
            const result = run(scenarioOf(dropMessages), [
              ...setup,
              step(0, 'reset'),
              step(0, 'grant', writeGap),
              step(order[0], learn, firstGap),
              step(order[1], learn, secondGap),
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
  };

  it.each(['granted', 'unknown'] as const)(
    'one reset delivered in both orders with gaps of 0 and 1 ms, third tab %s',
    (third) => resetThenLearn(third, false),
    TIMEOUT_MS,
  );

  it.each(['granted', 'unknown'] as const)(
    'one reset with every message dropped, found by the backup check in both orders, third tab %s',
    (third) => resetThenLearn(third, true),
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
          step(0, 'grant'),
          step(order[0], 'deliver'),
          step(order[1], 'deliver'),
          step(0, 'record'),
          step(1, 'record'),
          step(2, 'record'),
          step(2, 'granted'),
          // The stored answer is granted already, so this write stores and announces nothing.
          step(2, 'grant'),
          step(2, 'record'),
          step(0, 'record'),
        ]);
        expect(result.pendingFor(1) + result.pendingFor(2)).toBe(0);
      }
    },
    TIMEOUT_MS,
  );

  it('a granted tab destroyed and another started not granted in the same millisecond', () => {
    for (const second of ['unknown', 'denied'] as const) {
      run(scenario, [
        step(0, 'start'),
        step(0, 'granted'),
        step(0, 'grant'),
        step(0, 'record'),
        step(0, 'destroy'),
        step(1, 'start'),
        ...(second === 'denied' ? [step(1, 'denied'), step(1, 'grant')] : []),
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
