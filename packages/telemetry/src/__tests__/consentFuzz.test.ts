// A seeded random walk over one client and another tab's writes to the shared stored answer:
// application consent calls, resets and identifies, connector handlers that call the client back
// or destroy it, failing writes and reads, lock grants, timer advances, sleeps in which the page's
// clock moves on and no timer fires, page hides and records.
// A sleep lets a record meet a consent check on arrival, so the walk holds the arrival rule that drops
// a record made before the reset or the denial that check reads. The walk does not notice a missing
// stale check, as it notes another tab's change only when a read returns it: backupCheck.test.ts
// covers that check.
// After every step it checks the promises the consent gate makes, and at quiescence that delivery
// follows the stored answer:
// - no record reaches a connector after it was told denied or unknown, until it is told granted;
// - after an own reset, no record and no identity of the user identified before it reaches a connector;
// - once the writes and reads succeed again and the backup check has run, a record is delivered
//   exactly when the stored state is granted (or, with `unsetCountsAsGranted`, not denied);
// - after this tab's own denial, no record, no user's identity and no `granted` reaches a connector
//   until this tab sets another state, or until the denial is stored and another tab then stores a
//   state that is not denied;
// - no connector is called after `destroy()` returns or, when a connector handler called it, after the
//   gate operation that called the handler has ended;
// - no state that is not denied is written over a stored denial whose revocation marker this tab
//   had not read when the change was called (a marker it wrote itself counts as read);
// - once destroy's consent check has read a denial another tab stored, no record reaches any
//   connector, and once it has read another tab's reset, no record carries a user's identifier,
//   judged from what the walk stored and the source returned, not from what connectors were told;
// - no record made before a reset or an applied denial reaches a connector after it, judged from the
//   harness side: a reset when the walk calls `resetIdentity()` or when a read the client uses returns
//   a reset marker the other tab stored that no such read returned before; a denial when the walk
//   calls `setConsent('denied')` while the client's effective state, as its connectors were last
//   told it, is not denied, or when a read the client uses returns a revocation marker the other tab
//   stored that no such read returned before. A read the client discards, one that returns after
//   `destroy()` began outside destroy's own check, notes nothing;
// - at quiescence, when this tab's last own reset call is later than the other tab's last reset,
//   the stored reset marker is not one the other tab wrote: an own reset is never dropped because
//   another tab's reset was found;
// - no call throws;
// - the identifier oracle: no record a connector of either tab receives carries a session identifier
//   or a device identifier that a received record carried before a reset or a denial that tab applied
//   before the record was made: after a reset, no identifier of the earlier user's records; after a
//   denial followed by a grant, not the pair records carried before the denial. Records of both tabs
//   count, and each tab is judged by the resets and denials it applied, its own and the other's;
// - at quiescence, the second tab's next record is judged by every own reset and every own denial of
//   this tab that changed its effective state, as the second tab has had its check since;
// - the storage oracle, at quiescence: while the stored answer is not granted, browser storage holds
//   none of the three keys; while it is granted, the pair stored under the stored answer's markers is
//   not one a received record carried before the last reset or denial either tab applied.
// Browser-storage writes fail at random steps, for every key or for one key.
// The other tab is two things: writes to the shared stored answer the walk makes directly, and a
// second live client on the same browser storage and stored answer that follows that answer, makes
// records and writes its pair back, with the markers it has applied, interleaved with this tab's steps.
// Tab messages travel through the channel stand-in: the other tab posts after some of its writes.
// Each walk is deterministic for its seed; a failure prints the seed and the steps that led to it.
// cpt-frontx-telemetry-dod-consent-gate-no-delivery-before-grant
// cpt-frontx-telemetry-dod-consent-gate-reset-identity
// cpt-frontx-telemetry-dod-consent-source-other-tab
// cpt-frontx-telemetry-dod-consent-gate-generation-walk
// cpt-frontx-telemetry-dod-identifier-storage-identifier-oracle
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { installMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks, installWebLocks } from './helpers/webLocks';

// Walks per option set, and steps per walk. Two option sets give 2 × WALKS walks.
const WALKS = 6000;
const STEPS = 60;

// How long the walks' page has slept: the page's clock moves on and no timer fires, as in a page
// whose timers the browser throttles.
let slept = 0;

beforeEach(() => {
  vi.useFakeTimers({ now: 1e12 });
  slept = 0;
  const now = performance.now.bind(performance);
  performance.now = () => now() + slept;
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A linear congruential generator: the same seed gives the same walk.
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

type Failure = { seed: number; unset: boolean; violations: string[]; steps: string[]; tail: string[] };

// The generation oracle's trace, in the order the harness sees it: the walk making a record, a reset
// or an applied denial the walk notes, and a connector receiving a record.
type GenerationEvent =
  | { kind: 'make'; name: string }
  | { kind: 'break'; what: string }
  | { kind: 'receive'; name: string; tag: string };

// Every record a connector received that was made before a reset or a denial noted before it was
// received. A record the walk did not make, such as one a plugin made at start, is not judged.
function generationViolations(trace: readonly GenerationEvent[]): string[] {
  const made = new Map<string, number>();
  let lastBreak: { index: number; what: string } | undefined;
  const found: string[] = [];
  trace.forEach((event, index) => {
    if (event.kind === 'make') {
      made.set(event.name, index);
    } else if (event.kind === 'break') {
      lastBreak = { index, what: event.what };
    } else {
      const at = made.get(event.name);
      if (at !== undefined && lastBreak !== undefined && at < lastBreak.index) {
        found.push(`${event.tag} received ${event.name}, made before the ${lastBreak.what} noted after it`);
      }
    }
  });
  return found;
}

// The identifier oracle's trace, in the order the harness sees it: a record made, the origin of a
// reset or a denial (the step that made it; `sameAs` names an earlier origin a marker belongs to),
// a tab applying one (keyed by the origin), and a connector receiving a record with the identifiers
// it carries. `tab` is 'main' for this tab and 'T' for the second live tab; each tab's records are
// judged by the resets and denials that tab applied.
type IdentifierEvent =
  | { kind: 'make'; name: string }
  | { kind: 'origin'; key: string; sameAs?: string }
  | { kind: 'apply'; key: string; what: string; tab?: string }
  | { kind: 'receive'; name: string; tag: string; session?: unknown; device?: unknown; judged: boolean; tab?: string };

// Every judged record a connector received that carries an identifier some record carried before
// the origin of a reset or a denial its tab applied before the record was made.
function identifierViolations(trace: readonly IdentifierEvent[]): string[] {
  const made = new Map<string, number>();
  const origins = new Map<string, number>();
  const applied: { index: number; origin: number; what: string; tab: string }[] = [];
  // Each identifier with the first index at which a received record carried it.
  const carried = new Map<string, number>();
  const found: string[] = [];
  trace.forEach((event, index) => {
    if (event.kind === 'make') {
      made.set(event.name, index);
    } else if (event.kind === 'origin') {
      origins.set(event.key, (event.sameAs !== undefined ? origins.get(event.sameAs) : undefined) ?? index);
    } else if (event.kind === 'apply') {
      applied.push({ index, origin: origins.get(event.key) ?? index, what: event.what, tab: event.tab ?? 'main' });
    } else {
      const at = made.get(event.name) ?? index;
      if (event.judged) {
        // The latest origin among the resets and denials applied before the record was made.
        let last: { origin: number; what: string } | undefined;
        for (const apply of applied) {
          if (apply.tab === (event.tab ?? 'main') && apply.index < at && (last === undefined || apply.origin > last.origin)) {
            last = apply;
          }
        }
        for (const [field, value] of [
          ['session', event.session],
          ['device', event.device],
        ] as const) {
          const first = typeof value === 'string' ? carried.get(value) : undefined;
          if (last !== undefined && first !== undefined && first < last.origin) {
            found.push(`${event.tag} received ${event.name} with the ${field} identifier ${String(value)}, carried before the ${last.what}`);
          }
        }
      }
      for (const value of [event.session, event.device]) {
        if (typeof value === 'string' && !carried.has(value)) {
          carried.set(value, index);
        }
      }
    }
  });
  return found;
}

// The storage oracle, at quiescence: while the stored answer is not granted, none of the three keys is
// in browser storage; while it is granted, the pair stored under the stored answer's markers is not
// one a received record carried before the last reset or denial either tab applied.
function storageViolations(
  trace: readonly IdentifierEvent[],
  data: ReadonlyMap<string, string>,
  stored: TelemetryConsentSnapshot,
  unset: boolean,
): string[] {
  const granted = unset ? stored.state !== 'denied' : stored.state === 'granted';
  const keys = [SESSION_KEY, DEVICE_KEY, MARKERS_KEY].filter((key) => data.has(key));
  if (!granted) {
    return keys.length > 0 ? [`at quiescence the stored answer is ${stored.state} and browser storage holds ${keys.join(', ')}`] : [];
  }
  let recorded: { revocation?: unknown; reset?: unknown } | undefined;
  try {
    recorded = JSON.parse(data.get(MARKERS_KEY) ?? 'null') as typeof recorded;
  } catch {
    recorded = undefined;
  }
  if (recorded?.revocation !== stored.revocation || recorded?.reset !== stored.reset) {
    return [];
  }
  const origins = new Map<string, number>();
  const carried = new Map<string, number>();
  let last: { origin: number; what: string } | undefined;
  trace.forEach((event, index) => {
    if (event.kind === 'origin') {
      origins.set(event.key, (event.sameAs !== undefined ? origins.get(event.sameAs) : undefined) ?? index);
    } else if (event.kind === 'apply') {
      const origin = origins.get(event.key) ?? index;
      if (last === undefined || origin > last.origin) {
        last = { origin, what: event.what };
      }
    } else if (event.kind === 'receive') {
      for (const value of [event.session, event.device]) {
        if (typeof value === 'string' && !carried.has(value)) {
          carried.set(value, index);
        }
      }
    }
  });
  let session: unknown;
  try {
    session = (JSON.parse(data.get(SESSION_KEY) ?? 'null') as { id?: unknown } | null)?.id;
  } catch {
    session = undefined;
  }
  const found: string[] = [];
  for (const [field, value] of [
    ['session', session],
    ['device', data.get(DEVICE_KEY)],
  ] as const) {
    const first = typeof value === 'string' ? carried.get(value) : undefined;
    if (last !== undefined && first !== undefined && first < last.origin) {
      found.push(`at quiescence browser storage holds the ${field} identifier ${String(value)}, carried before the ${last.what}`);
    }
  }
  return found;
}

const STATES: TelemetryConsentState[] = ['unknown', 'granted', 'denied'];

function walk(seed: number, unset: boolean): Failure | undefined {
  installWebLocks();
  installMessageChannel();
  // A fresh browser storage for every walk, shared by this tab and the second live tab.
  const storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  // The other tab's end of the channel.
  const otherEnd = new channel.BroadcastChannel('telemetry_tab_sync');
  const next = random(seed);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const answer = sharedAnswer({ state: pick(STATES), revocation: 'r0', reset: 'x0' });
  // A connector that answers a denial, or a cleared identity, with a consent call of its own, for the
  // first two of them in some walks.
  let answers = next() < 0.25 ? 2 : 0;
  const answerWith = (what: string) => {
    if (answers > 0) {
      answers -= 1;
      const state = pick(STATES);
      steps.push(`  connector answers ${what} with ${state}`);
      ownConsent(state);
    }
  };
  // The revocation markers this tab wrote itself, and the ones its source had returned when it last
  // called for a state that is not denied.
  const ownMarkers = new Set<string>();
  let readWhenCalled: Set<string> | undefined;
  // Set by a handler that stores another tab's denial or reset and then destroys the client; the
  // first read during that destroy that returns it starts the stop or the strip rule.
  let planted: { revocation?: string; reset?: string } | undefined;
  let destroying = false;
  let noRecords = false;
  let noUsers = false;
  // The own-denial oracle: this tab's own denial is in force, and whether it has been stored since.
  let ownDenial: { stored: boolean } | undefined;
  const log: string[] = [];
  const steps: string[] = [];
  const violations: string[] = [];
  // The generation oracle: its trace, the markers the other tab stored, the markers a read the client
  // used has returned, and the effective state as connector A was last told it.
  const trace: GenerationEvent[] = [];
  const otherMarkers = new Set<string>();
  const returnedMarkers = new Set<string>();
  let toldA: TelemetryConsentState | undefined;
  // The identifier oracle's trace, and the origins of this tab's last own denial and reset.
  const ids: IdentifierEvent[] = [];
  let lastOwnDenial: string | undefined;
  let lastOwnReset: string | undefined;
  // The stored-reset oracle: the order of this tab's own reset calls and the other tab's resets.
  let order = 0;
  let lastOwnResetOrder = -1;
  let lastOtherReset = -1;
  // Users identified before an own reset: none of them may reach a connector again.
  const gone = new Set<string>();
  let current: string | undefined;
  // What a connector handler does on the next record whose name starts with `h`.
  const handlerActions: (() => void)[] = [];
  let destroyed = false;
  let counter = 0;

  const note = (line: string) => {
    const user = /(?:rec:[^:]+:|id:)(u\d+)$/.exec(line)?.[1];
    if (user !== undefined && gone.has(user)) {
      violations.push(`a record or identity of ${user} after its reset: ${line}`);
    }
    if (noRecords && line.includes(' rec:')) {
      violations.push(`a record after destroy's check read another tab's denial: ${line}`);
    }
    if (noUsers && line.includes(' rec:') && user !== undefined) {
      violations.push(`a record with a user after destroy's check read another tab's reset: ${line}`);
    }
    // A cleared identity, logged as `id:undefined`, is not stopped by a denial.
    if (ownDenial !== undefined && / rec:| consent:granted$| id:u\d+$/.test(line)) {
      violations.push(`after this tab's own denial: ${line}`);
    }
    log.push(line);
  };
  // The tab's own consent call: notes the markers its source had returned by then.
  const ownConsent = (state: TelemetryConsentState) => {
    ownDenial = state === 'denied' ? { stored: false } : undefined;
    if (state !== 'denied') {
      readWhenCalled = new Set(answer.reads.map((read) => read.revocation));
    } else {
      // Every own denial call is the origin of the marker its write, or the write of a change that
      // superseded it, stores; it is applied here only when it changes this tab's effective state.
      counter += 1;
      lastOwnDenial = `own${counter}`;
      ids.push({ kind: 'origin', key: lastOwnDenial });
      if (toldA !== 'denied') {
        trace.push({ kind: 'break', what: 'own denial' });
        ids.push({ kind: 'apply', key: lastOwnDenial, what: 'own denial' });
      }
    }
    telemetry.setConsent(state);
  };
  const consentSource = () => {
    const read = answer.consentSource();
    // An own denial whose write finds a denied state under the lock is stored: the writer is not called.
    if (ownDenial !== undefined && read.state === 'denied' && (currentWebLocks()?.held().length ?? 0) > 0) {
      ownDenial.stored = true;
    }
    // The client discards a read that returns after destroy began, except destroy's own check.
    const used = !destroyed || destroying;
    if (used) {
      if (otherMarkers.has(read.reset) && !returnedMarkers.has(read.reset)) {
        trace.push({ kind: 'break', what: `other tab's reset ${read.reset}` });
        ids.push({ kind: 'apply', key: read.reset, what: `other tab's reset ${read.reset}` });
      }
      if (otherMarkers.has(read.revocation) && !returnedMarkers.has(read.revocation)) {
        trace.push({ kind: 'break', what: `other tab's denial ${read.revocation}` });
        ids.push({ kind: 'apply', key: read.revocation, what: `other tab's denial ${read.revocation}` });
      }
      returnedMarkers.add(read.reset);
      returnedMarkers.add(read.revocation);
    }
    if (destroying && planted !== undefined) {
      const stored = answer.stored();
      if (planted.revocation !== undefined && stored.revocation === planted.revocation) {
        noRecords = true;
      }
      if (planted.reset !== undefined && stored.reset === planted.reset) {
        noUsers = true;
      }
    }
    return read;
  };
  const consentWriter = (snapshot: TelemetryConsentSnapshot) => {
    const stored = answer.stored();
    if (
      stored.state === 'denied' &&
      snapshot.state !== 'denied' &&
      !ownMarkers.has(stored.revocation) &&
      !(readWhenCalled?.has(stored.revocation) ?? false)
    ) {
      violations.push(`${snapshot.state} written over the denial ${stored.revocation}, which the tab had not read when it called for it`);
    }
    answer.consentWriter(snapshot);
    if (ownDenial !== undefined && snapshot.state === 'denied') {
      ownDenial.stored = true;
    }
    // A marker the tab made itself counts as read; one it kept from the stored answer does not.
    if (snapshot.revocation !== stored.revocation) {
      ownMarkers.add(snapshot.revocation);
      // The marker of an own denial: the second tab applying it applies that denial.
      ids.push({ kind: 'origin', key: snapshot.revocation, sameAs: lastOwnDenial });
    }
    if (snapshot.reset !== stored.reset) {
      ids.push({ kind: 'origin', key: snapshot.reset, sameAs: lastOwnReset });
    }
  };
  const receiveIds = (tag: string, record: { name: string; context_session_id?: unknown; context_device_id?: unknown }, judged: boolean) =>
    ids.push({
      kind: 'receive',
      name: record.name,
      tag,
      session: record.context_session_id,
      device: record.context_device_id,
      judged,
      tab: tag === 'T' ? 'T' : 'main',
    });
  const connectors: TelemetryConnector[] = [
    {
      onRecord: (record) => {
        trace.push({ kind: 'receive', name: record.name, tag: 'A' });
        receiveIds('A', record, true);
        note(`A rec:${record.name}:${String((record as { context_user_id?: unknown }).context_user_id)}`);
        if (record.name.startsWith('h')) {
          handlerActions.shift()?.();
        }
      },
      onConsentChange: (state) => {
        toldA = state;
        note(`A consent:${state}`);
      },
      onIdentityChange: (id) => note(`A id:${String(id)}`),
    },
    {
      onRecord: (record) => {
        trace.push({ kind: 'receive', name: record.name, tag: 'B' });
        receiveIds('B', record, true);
        note(`B rec:${record.name}:${String((record as { context_user_id?: unknown }).context_user_id)}`);
      },
      onConsentChange: (state) => {
        note(`B consent:${state}`);
        if (state === 'denied') {
          answerWith('denied');
        }
      },
      onIdentityChange: (id) => {
        note(`B id:${String(id)}`);
        if (id === undefined) {
          answerWith('a cleared identity');
        }
      },
    },
  ];
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors,
      consent: consentOptions({ consentSource, consentWriter }, unset ? { unsetCountsAsGranted: true } : {}),
    } as TelemetryConfig,
    'production',
  );

  // The second live tab: a client on the same browser storage and stored answer, with the same
  // `unsetCountsAsGranted` setting. It follows the stored answer through its own consent checks,
  // makes records and writes its pair back; it makes no consent change of its own.
  let tab2Log: (() => void) | undefined;
  // The second tab reads the same stored answer, without counting as this tab's reads; a marker it
  // reads for the first time after its baseline is a reset or a denial it applies.
  const tab2Returned = new Set<string>();
  const tab2Source = () => {
    const before = answer.reads.length;
    const read = answer.consentSource();
    answer.reads.splice(before);
    const baseline = tab2Returned.size === 0;
    for (const key of [read.reset, read.revocation]) {
      if (!baseline && !tab2Returned.has(key)) {
        ids.push({ kind: 'apply', key, what: `reset or denial ${key} the second tab applied`, tab: 'T' });
      }
      tab2Returned.add(key);
    }
    return read;
  };
  const tab2 = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [{ onRecord: (record) => void receiveIds('T', record, true) }],
      consent: consentOptions({ consentSource: tab2Source, consentWriter: answer.consentWriter }, unset ? { unsetCountsAsGranted: true } : {}),
    } as TelemetryConfig,
    'production',
  ).plugin({
    name: 'probe',
    setup: (context) => {
      tab2Log = () => void context.logEvent(`t${counter}`);
    },
  });
  const tab2Record = () => {
    counter += 1;
    ids.push({ kind: 'make', name: `t${counter}` });
    tab2Log?.();
  };

  const reset = () => {
    if (current !== undefined) {
      gone.add(current);
    }
    current = undefined;
    lastOwnResetOrder = ++order;
    trace.push({ kind: 'break', what: 'own reset' });
    counter += 1;
    lastOwnReset = `own${counter}`;
    ids.push({ kind: 'origin', key: lastOwnReset }, { kind: 'apply', key: lastOwnReset, what: 'own reset' });
    telemetry.resetIdentity();
  };
  const identify = () => {
    counter += 1;
    current = `u${counter}`;
    telemetry.identify(current as never);
  };
  const otherTab = (kind: 'deny' | 'grant' | 'unknown' | 'reset') => {
    if (kind === 'reset') {
      lastOtherReset = ++order;
    }
    counter += 1;
    const stored = answer.stored();
    const written: TelemetryConsentSnapshot =
      kind === 'deny'
        ? { ...stored, state: 'denied', revocation: `rr${counter}` }
        : kind === 'reset'
          ? { ...stored, reset: `xx${counter}` }
          : { ...stored, state: kind === 'grant' ? 'granted' : 'unknown' };
    answer.store(written);
    if (ownDenial?.stored && written.state !== 'denied') {
      ownDenial = undefined;
    }
    if (kind === 'deny') {
      otherMarkers.add(written.revocation);
      ids.push({ kind: 'origin', key: written.revocation });
    } else if (kind === 'reset') {
      otherMarkers.add(written.reset);
      ids.push({ kind: 'origin', key: written.reset });
    }
    // The other tab announces some of its writes; the walk delivers them in a later step.
    if (next() < 0.5) {
      otherEnd.postMessage({ kind: kind === 'reset' ? 'reset' : 'consent' });
    }
    return written;
  };
  // A connector handler that stores another tab's denial or reset and then destroys the client.
  const plantAndDestroy = (kind: 'deny' | 'reset') => {
    const written = otherTab(kind);
    planted = kind === 'deny' ? { revocation: written.revocation } : { reset: written.reset };
    destroy();
  };
  const destroy = () => {
    destroyed = true;
    // Until the step ends: called from a connector handler, destroy runs its check and its connector
    // steps right after the gate operation that called the handler.
    destroying = true;
    telemetry.destroy();
  };

  // No record reaches a connector after it was told denied or unknown, until it is told granted.
  const checkDelivery = () => {
    for (const tag of ['A', 'B']) {
      let blocked = false;
      for (const line of log) {
        if (line.startsWith(`${tag} consent:`)) {
          blocked = !line.endsWith('granted');
        } else if (line.startsWith(`${tag} rec:`) && blocked && !line.includes('rec:session_start')) {
          violations.push(`a record after ${tag} was told the state is not granted: ${line}`);
        }
      }
    }
  };

  const step = (name: string, run: () => void) => {
    steps.push(name);
    try {
      run();
    } finally {
      destroying = false;
    }
  };
  const makeRecord = (name: string) => {
    trace.push({ kind: 'make', name });
    ids.push({ kind: 'make', name });
    telemetry.logEvent(name);
  };
  const checkGenerations = () => {
    violations.push(...generationViolations(trace));
    violations.push(...identifierViolations(ids));
  };

  try {
    step('start', () => telemetry.start());
    step('start the second tab', () => tab2.start());
    for (let index = 0; index < STEPS && violations.length === 0 && !destroyed; index += 1) {
      const roll = next();
      if (roll < 0.13) {
        const state = pick(STATES);
        step(`own ${state}`, () => ownConsent(state));
      } else if (roll < 0.16) {
        // The user denies and grants again at once, before any lock is granted.
        step('own denied then granted', () => {
          ownConsent('denied');
          ownConsent('granted');
        });
      } else if (roll < 0.22) {
        step('own reset', reset);
      } else if (roll < 0.28) {
        step('identify', identify);
      } else if (roll < 0.38) {
        const kind = pick(['deny', 'grant', 'unknown', 'reset', 'deny-regrant'] as const);
        step(`other ${kind}`, () => {
          if (kind === 'deny-regrant') {
            otherTab('deny');
            otherTab('grant');
          } else {
            otherTab(kind);
          }
        });
      } else if (roll < 0.42) {
        const on = next() < 0.5;
        step(`writes fail ${on}`, () => answer.failWrites(on));
      } else if (roll < 0.47) {
        const on = next() < 0.5;
        step(`reads fail ${on}`, () => (on ? answer.failReads('throw') : answer.restoreReads()));
      } else if (roll < 0.58) {
        step('grant a lock', () => void currentWebLocks()?.grantNext());
      } else if (roll < 0.61) {
        step('settle', settle);
      } else if (roll < 0.64) {
        step('deliver tab messages', () => channel.deliverAll());
      } else if (roll < 0.74) {
        const ms = pick([10, 500, 1000, 1500, 'sleep'] as const);
        if (ms === 'sleep') {
          // The last check grows stale with no backup check, so a later record can meet a check on arrival.
          step('sleep 1500', () => {
            slept += 1500;
          });
        } else {
          step(`advance ${ms}`, () => vi.advanceTimersByTime(ms));
        }
      } else if (roll < 0.82) {
        counter += 1;
        const name = `e${counter}`;
        step(`record ${name}`, () => makeRecord(name));
      } else if (roll < 0.86) {
        step('second tab record', tab2Record);
      } else if (roll < 0.88) {
        // Browser-storage writes fail from now on, for every key or for one, or work again.
        const kind = pick(['all', 'session', 'device', 'markers', 'off', 'off'] as const);
        step(`storage writes fail ${kind}`, () => {
          storage.fail.set = kind === 'all';
          storage.failKeys.set.clear();
          if (kind === 'session' || kind === 'device' || kind === 'markers') {
            storage.failKeys.set.add(kind === 'session' ? SESSION_KEY : kind === 'device' ? DEVICE_KEY : MARKERS_KEY);
          }
        });
      } else if (roll < 0.93) {
        const action = pick([
          'consent',
          'reset',
          'identify',
          'destroy',
          'other-deny',
          'other-reset',
          'other-deny-destroy',
          'other-reset-destroy',
          'consent-destroy',
          'consent-check',
          'identify-check',
          'check',
        ] as const);
        const state = pick(STATES);
        counter += 1;
        const name = `h${counter}`;
        handlerActions.push(() => {
          steps.push(`  handler ${action}${action.startsWith('consent') ? ` ${state}` : ''}`);
          if (action === 'consent') ownConsent(state);
          else if (action === 'reset') reset();
          else if (action === 'identify') identify();
          else if (action === 'destroy') destroy();
          else if (action === 'other-deny-destroy') plantAndDestroy('deny');
          else if (action === 'other-reset-destroy') plantAndDestroy('reset');
          else if (action === 'consent-destroy') {
            ownConsent(state);
            destroy();
          } else if (action === 'consent-check') {
            // The check waits for the operation that called the handler and runs before the consent call.
            ownConsent(state);
            window.dispatchEvent(new Event('pageshow'));
          } else if (action === 'identify-check') {
            identify();
            window.dispatchEvent(new Event('pagehide'));
          } else if (action === 'check') {
            window.dispatchEvent(new Event('pagehide'));
          } else void otherTab(action === 'other-deny' ? 'deny' : 'reset');
        });
        step(`record ${name}`, () => makeRecord(name));
      } else if (roll < 0.965) {
        step('pagehide', () => window.dispatchEvent(new Event('pagehide')));
      } else {
        step('hidden', () => {
          Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
          Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
        });
      }
      checkDelivery();
      checkGenerations();
    }
    if (violations.length === 0 && !destroyed) {
      // Quiescence: writes and reads succeed, every lock is granted and the backup check runs.
      steps.push('quiesce');
      answer.failWrites(false);
      answer.restoreReads();
      storage.fail.set = false;
      storage.failKeys.set.clear();
      for (let round = 0; round < 6; round += 1) {
        channel.deliverAll();
        currentWebLocks()?.grantAll();
        settle();
        vi.advanceTimersByTime(1100);
        settle();
        currentWebLocks()?.grantAll();
        settle();
      }
      handlerActions.length = 0;
      // Activity in both tabs, so each refreshes and writes its session where it may.
      window.dispatchEvent(new Event('click'));
      vi.advanceTimersByTime(200);
      settle();
      checkDelivery();
      checkGenerations();
      // A connector handler may have destroyed this tab during the quiescence; then only the second
      // tab follows the stored answer, and the storage oracle does not apply.
      if (!destroyed) {
        violations.push(...storageViolations(ids, storage.data, answer.stored(), unset));
        // Every own reset and every own denial that changed this tab's effective state has reached
        // the second tab by now, its check included: its next record is judged by them too.
        for (const event of [...ids]) {
          if (event.kind === 'apply' && (event.tab ?? 'main') === 'main' && event.key.startsWith('own')) {
            ids.push({ kind: 'apply', key: event.key, what: `${event.what} of the first tab`, tab: 'T' });
          }
        }
        tab2Record();
        settle();
        checkGenerations();
      }
      const pending = currentWebLocks()?.pending() ?? 0;
      if (pending > 0) {
        violations.push(`${pending} lock requests still pending at quiescence`);
      }
      if (!destroyed && lastOwnResetOrder > lastOtherReset && otherMarkers.has(answer.stored().reset)) {
        violations.push(`an own reset later than the other tab's last reset was never stored; the stored reset is the other tab's ${answer.stored().reset}`);
      }
      if (!destroyed) {
        const before = log.length;
        makeRecord('final');
        settle();
        const delivered = log.slice(before).some((line) => line.startsWith('A rec:final'));
        const state = answer.stored().state;
        const allowed = unset ? state !== 'denied' : state === 'granted';
        if (allowed !== delivered) {
          violations.push(`at quiescence the stored state is ${state} and the record was ${delivered ? '' : 'not '}delivered`);
        }
      }
    }
    if (violations.length === 0 && !destroyed) {
      handlerActions.length = 0;
      destroy();
    }
    if (violations.length === 0) {
      destroying = false;
      // Nothing reaches a connector once destroy has ended, whatever the client is asked or finds.
      const before = log.length;
      for (let round = 0; round < 4; round += 1) {
        telemetry.logEvent(`post${round}`);
        telemetry.setConsent('granted');
        telemetry.resetIdentity();
        otherEnd.postMessage({ kind: 'consent' });
        channel.deliverAll();
        currentWebLocks()?.grantAll();
        settle();
        vi.advanceTimersByTime(1500);
        settle();
        answer.store({ ...answer.stored(), state: 'granted', reset: `pp${round}` });
      }
      if (log.length !== before) {
        violations.push(`connector calls after destroy: ${JSON.stringify(log.slice(before))}`);
      }
    }
  } catch (error) {
    violations.push(`threw: ${String((error as Error)?.stack ?? error)}`);
  }
  if (!destroyed) {
    try {
      telemetry.destroy();
    } catch {
      // A failure was recorded already.
    }
  }
  try {
    tab2.destroy();
  } catch {
    // The second tab's teardown is not judged.
  }
  vi.unstubAllGlobals();
  return violations.length === 0 ? undefined : { seed, unset, violations, steps, tail: log.slice(-20) };
}

describe('the generation oracle', () => {
  it('reports a record made before a reset that a connector receives after it', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'e1' },
      { kind: 'break', what: 'own reset' },
      { kind: 'make', name: 'e2' },
      { kind: 'receive', name: 'e2', tag: 'A' },
      { kind: 'receive', name: 'e1', tag: 'A' },
    ];
    expect(generationViolations(trace)).toEqual(['A received e1, made before the own reset noted after it']);
  });

  it('reports a record made before a denial that a connector receives after a later grant', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'e1' },
      { kind: 'receive', name: 'e1', tag: 'A' },
      { kind: 'make', name: 'e2' },
      { kind: 'break', what: "other tab's denial rr3" },
      { kind: 'make', name: 'e4' },
      { kind: 'receive', name: 'e4', tag: 'B' },
      { kind: 'receive', name: 'e2', tag: 'B' },
    ];
    expect(generationViolations(trace)).toEqual(["B received e2, made before the other tab's denial rr3 noted after it"]);
  });

  it('reports nothing for a record received before the break, or made after it', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'e1' },
      { kind: 'receive', name: 'e1', tag: 'A' },
      { kind: 'break', what: 'own denial' },
      { kind: 'make', name: 'e2' },
      { kind: 'receive', name: 'e2', tag: 'A' },
      { kind: 'receive', name: 'session_start', tag: 'A' },
    ];
    expect(generationViolations(trace)).toEqual([]);
  });
});

describe('the identifier oracle', () => {
  const receive = (name: string, session: string, device: string): IdentifierEvent => ({
    kind: 'receive',
    name,
    tag: 'A',
    session,
    device,
    judged: true,
  });
  const make = (name: string): IdentifierEvent => ({ kind: 'make', name });

  it('reports a record after a reset that carries the earlier session identifier', () => {
    const trace: IdentifierEvent[] = [
      make('e1'),
      receive('e1', 's1', 'd1'),
      { kind: 'origin', key: 'own1' },
      { kind: 'apply', key: 'own1', what: 'own reset' },
      make('e2'),
      receive('e2', 's1', 'd2'),
    ];
    expect(identifierViolations(trace)).toEqual(['A received e2 with the session identifier s1, carried before the own reset']);
  });

  it('reports a record after a reset that carries the earlier device identifier', () => {
    const trace: IdentifierEvent[] = [
      make('e1'),
      receive('e1', 's1', 'd1'),
      { kind: 'origin', key: 'xx2' },
      { kind: 'apply', key: 'xx2', what: "other tab's reset xx2" },
      make('e3'),
      receive('e3', 's3', 'd1'),
    ];
    expect(identifierViolations(trace)).toEqual(["A received e3 with the device identifier d1, carried before the other tab's reset xx2"]);
  });

  it('reports a record after a denial and a grant that carries the pair from before the denial, from either tab', () => {
    const trace: IdentifierEvent[] = [
      make('t1'),
      { kind: 'receive', name: 't1', tag: 'T', session: 's1', device: 'd1', judged: false },
      { kind: 'origin', key: 'rr2' },
      make('e3'),
      { kind: 'apply', key: 'rr2', what: "other tab's denial rr2" },
      make('e4'),
      receive('e4', 's1', 'd1'),
    ];
    expect(identifierViolations(trace)).toEqual([
      "A received e4 with the session identifier s1, carried before the other tab's denial rr2",
      "A received e4 with the device identifier d1, carried before the other tab's denial rr2",
    ]);
  });

  it('reports nothing for the new pair after each, a pair first carried after the origin, or a record made before the apply', () => {
    const trace: IdentifierEvent[] = [
      make('e1'),
      receive('e1', 's1', 'd1'),
      { kind: 'origin', key: 'own1' },
      { kind: 'apply', key: 'own1', what: 'own reset' },
      make('e2'),
      receive('e2', 's2', 'd2'),
      { kind: 'origin', key: 'rr3' },
      { kind: 'receive', name: 't3', tag: 'T', session: 's3', device: 'd3', judged: false },
      make('e4'),
      { kind: 'apply', key: 'rr3', what: "other tab's denial rr3" },
      receive('e4', 's2', 'd2'),
      make('e5'),
      receive('e5', 's3', 'd3'),
    ];
    expect(identifierViolations(trace)).toEqual([]);
  });
});

describe('a seeded random walk of one client and another tab', () => {
  it.each([[false], [true]])(
    'keeps every promise, unsetCountsAsGranted %s',
    (unset) => {
      const failures: Failure[] = [];
      for (let seed = 1; seed <= WALKS && failures.length < 3; seed += 1) {
        const failure = walk(seed, unset);
        if (failure !== undefined) {
          failures.push(failure);
        }
      }
      expect(failures).toEqual([]);
    },
    180_000,
  );
});
