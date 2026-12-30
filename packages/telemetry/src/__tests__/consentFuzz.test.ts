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
//   harness side, for the shell's records and for a microfrontend's: a reporter wired to the client's
//   `reportContext()` records at random steps and hands its batches over at random later steps, by a
//   flush, its timer, a full buffer or pagehide, and its record counts as made when its call runs;
//   and no record a connector receives names as its cause a page view made before the last reset or
//   applied denial noted before the record was received (the walk navigates at random steps): a reset when the walk calls `resetIdentity()` or when a read the client uses returns
//   a reset marker the other tab stored that no such read returned before; a denial when the walk
//   calls `setConsent('denied')` while the client's effective state, as its connectors were last
//   told it, is not denied, or when a read the client uses returns a revocation marker the other tab
//   stored that no such read returned before. A read the client discards, one that returns after
//   `destroy()` began outside destroy's own check, notes nothing;
// - at quiescence, when this tab's last own reset call is later than the other tab's last reset,
//   the stored reset marker is not one the other tab wrote: an own reset is never dropped because
//   another tab's reset was found;
// - an identify of a user other than the known one counts as an own reset in every oracle here: the
//   walk identifies three users at random steps, also from a connector handler, so it identifies a
//   different user, the same user again, and a user after anonymous use;
// - the user oracle: every record a connector receives that carries `context_user_id` was made, as
//   the harness notes it at the call, while that identifier was the known user, or was made by a
//   microfrontend while no user was known and received in the same generation after that user was
//   identified (the shell stamps the user when it receives the entry). The known user is set by
//   `identify` and cleared by `resetIdentity()`, by the reset an identify of a different user implies,
//   and by a reset the other tab stored that a read the client uses returned;
// - the client's `onIdentityCleared` callback is an observer: it only notes each call and its reason;
// - when the page unloads right after an own denial or reset, at a random step, with its lock never
//   granted, the stored answer already carries that denial or reset, unless the source's reads or
//   the writer's writes fail at that moment; a read at an own call applies nothing, and a marker the
//   tab stored at its call stands for the marker it replaced until a write under the lock stores;
// - a revocation marker this tab stored for a denial is not replaced by another marker of this tab
//   unless this tab stored a grant or unknown, or called another denial, since then: another tab
//   applies one own denial once;
// - no connector receives a microfrontend record made while the shell was dropping its own records:
//   while connector A was last told denied, or was last told unknown in a walk where unknown never
//   means held, with holding off or with `unsetCountsAsGranted` on, where only a pause tells it. A
//   pause in a walk with holding on looks to a connector like a held unknown and is not judged;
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
// cpt-frontx-telemetry-dod-microfrontend-reporting-generation-walk
// cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period
// cpt-frontx-telemetry-dod-consent-gate-different-user-walk
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { installMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks, installWebLocks } from './helpers/webLocks';

// Walks per option set, and steps per walk. Three option sets give 3 × WALKS walks.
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

type Failure = { seed: number; unset: boolean; hold: boolean; violations: string[]; steps: string[]; tail: string[] };

// The generation oracle's trace, in the order the harness sees it: the walk making a record (for a
// microfrontend record, when the reporter's call runs), a reset or an applied denial the walk notes,
// a reporter handing a batch to the shell, and a connector receiving a record.
// A `make` notes the known user at the call, and for a microfrontend record whether the shell was
// dropping its own records then; a `receive` the `context_user_id` the record carries.
type GenerationEvent =
  | { kind: 'make'; name: string; user?: string; dropping?: boolean }
  | { kind: 'break'; what: string }
  | { kind: 'handOver'; names: string[] }
  | { kind: 'pageView'; id: string }
  | { kind: 'receive'; name: string; tag: string; cause?: unknown; user?: unknown };

// Every record a connector received that was made before a reset or a denial noted before it was
// received, whichever path it took. A record the walk did not make, such as one a plugin made at
// start, is not judged. A hand-over changes nothing: a microfrontend record is made when the
// reporter's call runs, not when its batch reaches the shell.
function generationViolations(trace: readonly GenerationEvent[]): string[] {
  const made = new Map<string, number>();
  let lastBreak: { index: number; what: string } | undefined;
  const found: string[] = [];
  trace.forEach((event, index) => {
    if (event.kind === 'make') {
      made.set(event.name, index);
    } else if (event.kind === 'break') {
      lastBreak = { index, what: event.what };
    } else if (event.kind === 'receive') {
      const at = made.get(event.name);
      if (at !== undefined && lastBreak !== undefined && at < lastBreak.index) {
        found.push(`${event.tag} received ${event.name}, made before the ${lastBreak.what} noted after it`);
      }
    }
  });
  return found;
}

// Every microfrontend record a connector received that was made while the shell was dropping its own.
function droppingViolations(trace: readonly GenerationEvent[]): string[] {
  const dropped = new Set<string>();
  const found: string[] = [];
  for (const event of trace) {
    if (event.kind === 'make' && event.dropping === true) {
      dropped.add(event.name);
    } else if (event.kind === 'receive' && dropped.has(event.name)) {
      found.push(`${event.tag} received ${event.name}, made while the shell was dropping its records`);
    }
  }
  return found;
}

// Every record a connector received that carries `context_user_id` with an identifier other than the
// known user at its call, the call that made it as the walk notes it. A record the walk did not make
// is not judged. A record made while no user was known and carrying one is reported too; one made by
// a microfrontend and received with no reset or denial noted between its call and its receipt, in the
// same generation, is reported as such, for `anonymousMicrofrontendRecord` to tell apart.
function userViolations(trace: readonly GenerationEvent[]): string[] {
  const madeBy = new Map<string, { user: string | undefined; index: number }>();
  let lastBreak = -1;
  const found: string[] = [];
  trace.forEach((event, index) => {
    if (event.kind === 'make') {
      madeBy.set(event.name, { user: event.user, index });
    } else if (event.kind === 'break') {
      lastBreak = index;
    } else if (event.kind === 'receive' && event.user !== undefined && madeBy.has(event.name)) {
      const made = madeBy.get(event.name) as { user: string | undefined; index: number };
      if (event.user !== made.user) {
        const sameGeneration = made.user === undefined && event.name.startsWith('mfe.') && lastBreak < made.index;
        found.push(
          `${event.tag} received ${event.name} carrying the user ${String(event.user)}, made while ${made.user === undefined ? 'no user' : `the user ${made.user}`} was known${sameGeneration ? ', by a microfrontend, in the same generation' : ''}`,
        );
      }
    }
  });
  return found;
}

// The second clause of the user rule: the user is context the shell adds when it receives a
// microfrontend record, and an identify after anonymous use is no reset, so a record a microfrontend
// made while no user was known carries the user the shell knows when it takes the entry, within one
// generation. Such a record is allowed. One received after a reset or a denial noted since its call is
// not: its generation is older, so it must never be received, and the oracle reports it in full.
function anonymousMicrofrontendRecord(violation: string): boolean {
  return /^\S+ received mfe\.\S+ carrying the user \S+, made while no user was known, by a microfrontend, in the same generation$/.test(
    violation,
  );
}

// Every record a connector received whose cause is a page view made before the last reset or denial
// noted before the record was received: its page reference should have been cleared.
function causeViolations(trace: readonly GenerationEvent[]): string[] {
  const views = new Map<string, number>();
  let lastBreak: { index: number; what: string } | undefined;
  const found: string[] = [];
  trace.forEach((event, index) => {
    if (event.kind === 'pageView') {
      views.set(event.id, index);
    } else if (event.kind === 'break') {
      lastBreak = { index, what: event.what };
    } else if (event.kind === 'receive' && typeof event.cause === 'string') {
      const at = views.get(event.cause);
      if (at !== undefined && lastBreak !== undefined && at < lastBreak.index) {
        found.push(`${event.tag} received ${event.name} caused by page view ${event.cause}, made before the ${lastBreak.what}`);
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
// The walk identifies these three users, so it identifies one again, another, and one after anonymous use.
const USERS = ['u1', 'u2', 'u3'] as const;

function walk(seed: number, unset: boolean, hold: boolean): Failure | undefined {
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
  // The own-denial oracle: a count of this tab's writes and denial calls, the count at which each
  // revocation marker this tab stored with a denied state was written, and the counts of its last
  // write of a grant or unknown and of the walk's last denial call.
  let ownEvents = 0;
  const denialMarkers = new Map<string, number>();
  let lastOwnNonDeniedWrite = 0;
  let lastOwnDenialCall = 0;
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
  // The depth of the walk's own consent, reset and identify calls: a read inside one is the read at
  // the call, which applies nothing.
  let ownCalls = 0;
  // Whether the walk makes the source's reads or the writer's writes fail now.
  let readsFail = false;
  let writesFail = false;
  // The markers this tab stored at an own call, each with the stored marker it replaced.
  const replaced = new Map<string, string>();
  const inOwnCall = (run: () => void) => {
    ownCalls += 1;
    try {
      run();
    } finally {
      ownCalls -= 1;
    }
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
      ownEvents += 1;
      lastOwnDenialCall = ownEvents;
      lastOwnDenial = `own${counter}`;
      ids.push({ kind: 'origin', key: lastOwnDenial });
      if (toldA !== 'denied') {
        trace.push({ kind: 'break', what: 'own denial' });
        ids.push({ kind: 'apply', key: lastOwnDenial, what: 'own denial' });
      }
    }
    inOwnCall(() => telemetry.setConsent(state));
  };
  const consentSource = () => {
    const read = answer.consentSource();
    // An own denial whose write finds a denied state under the lock is stored: the writer is not called.
    if (ownDenial !== undefined && read.state === 'denied' && (currentWebLocks()?.held().length ?? 0) > 0) {
      ownDenial.stored = true;
    }
    // The client discards a read that returns after destroy began, except destroy's own check, and
    // applies nothing a read at an own denial or reset call returns: that read only builds the
    // snapshot the call stores before its lock.
    const used = (!destroyed || destroying) && ownCalls === 0;
    if (used) {
      // A marker this tab stored at the call stands for the one it replaced, which the client
      // compares instead: a read that returns it returns that one too.
      const chain = (marker: string): string[] => {
        const keys = [marker];
        for (let key = replaced.get(marker); key !== undefined && !keys.includes(key); key = replaced.get(key)) {
          keys.push(key);
        }
        return keys;
      };
      const resets = chain(read.reset);
      const revocations = chain(read.revocation);
      for (const key of resets) {
        if (otherMarkers.has(key) && !returnedMarkers.has(key)) {
          // The client applies the reset this read found, which clears its known user.
          current = undefined;
          trace.push({ kind: 'break', what: `other tab's reset ${key}` });
          ids.push({ kind: 'apply', key, what: `other tab's reset ${key}` });
        }
      }
      for (const key of revocations) {
        if (otherMarkers.has(key) && !returnedMarkers.has(key)) {
          trace.push({ kind: 'break', what: `other tab's denial ${key}` });
          ids.push({ kind: 'apply', key, what: `other tab's denial ${key}` });
        }
      }
      for (const key of [...resets, ...revocations]) {
        returnedMarkers.add(key);
      }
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
    // Also a store inside the denial call itself: `ownConsent` notes the denial before it calls the client.
    if (ownDenial !== undefined && snapshot.state === 'denied') {
      ownDenial.stored = true;
    }
    // One own denial reaches the other tabs once: a revocation marker this tab stored for a denial is
    // not replaced by another marker of this tab unless this tab stored a grant or unknown, or the
    // walk called another denial, since it stored it.
    ownEvents += 1;
    const replacedDenial = denialMarkers.get(stored.revocation);
    if (
      snapshot.revocation !== stored.revocation &&
      replacedDenial !== undefined &&
      replacedDenial > lastOwnNonDeniedWrite &&
      replacedDenial > lastOwnDenialCall
    ) {
      violations.push(`the own denial stored with ${stored.revocation} was stored again with ${snapshot.revocation}`);
    }
    if (snapshot.state !== 'denied') {
      lastOwnNonDeniedWrite = ownEvents;
    } else if (snapshot.revocation !== stored.revocation) {
      denialMarkers.set(snapshot.revocation, ownEvents);
    }
    // A store at an own call: its marker replaces the stored one, which the client still finds.
    if (ownCalls > 0) {
      if (snapshot.reset !== stored.reset) {
        replaced.set(snapshot.reset, stored.reset);
      }
      if (snapshot.revocation !== stored.revocation) {
        replaced.set(snapshot.revocation, stored.revocation);
      }
    } else {
      // A write under the lock: the client takes what it stores as applied, so a marker it stores
      // stands for itself from now on.
      replaced.delete(snapshot.reset);
      replaced.delete(snapshot.revocation);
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
        trace.push({ kind: 'receive', name: record.name, tag: 'A', cause: record.caused_by_id, user: record.context_user_id });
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
        trace.push({ kind: 'receive', name: record.name, tag: 'B', cause: record.caused_by_id, user: record.context_user_id });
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
      navigationCapture: true,
      connectors,
      consent: consentOptions({ consentSource, consentWriter }, {
        ...(unset ? { unsetCountsAsGranted: true } : {}),
        ...(hold ? {} : { holdWhileUnknown: false }),
      }),
      // An observer only: it notes each call and its reason.
      onIdentityCleared: ({ reason }) => {
        steps.push(`  onIdentityCleared ${reason}`);
        log.push(`callback:${reason}`);
      },
    } as TelemetryConfig,
    'production',
  ).plugin({
    // Notes each page view when it is made, before the gate sees it.
    name: 'page-view-probe',
    setup: (context) =>
      context.addHook('event', (record) => {
        if (record.name === 'page_view') {
          trace.push({ kind: 'pageView', id: record.id });
        }
      }),
  });
  // A microfrontend in this tab: its reporter reads the client's report context for each record and
  // hands its batches to the client's receiver; the shell accepts reports.
  // Its catalog type only fixes the namespace; the walk names each record on its own.
  const reporter = createTelemetryReporter<{ 'mfe.m': Record<string, never> }>({
    namespace: 'mfe',
    entryId: 'mfe-entry',
    send: (payload) => {
      trace.push({ kind: 'handOver', names: payload.entries.map((entry) => entry.name) });
      telemetry.receiveReport(payload);
    },
    acceptsReportsSource: (listener) => listener(true),
    reportContext: () => telemetry.reportContext(),
  });
  const reportRecord = reporter.record as unknown as (name: string, data: Record<string, unknown>) => undefined;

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

  // An own reset in every oracle's terms: `resetIdentity()`, or the reset an identify of a user other
  // than the known one implies.
  const ownReset = (what: string) => {
    if (current !== undefined) {
      gone.add(current);
    }
    current = undefined;
    lastOwnResetOrder = ++order;
    trace.push({ kind: 'break', what });
    counter += 1;
    lastOwnReset = `own${counter}`;
    ids.push({ kind: 'origin', key: lastOwnReset }, { kind: 'apply', key: lastOwnReset, what });
  };
  const reset = () => {
    ownReset('own reset');
    inOwnCall(() => telemetry.resetIdentity());
  };
  const identify = (user: string) => {
    // A handler's identify while destroy closes the client is ignored as a whole: no reset, and the
    // last pass goes on with the records of the user known before it.
    if (destroyed) {
      inOwnCall(() => telemetry.identify(user as never));
      return;
    }
    if (current !== undefined && current !== user) {
      ownReset(`identify of ${user} after ${current}`);
    }
    // Identified again: its records and identity may reach connectors again.
    gone.delete(user);
    current = user;
    inOwnCall(() => telemetry.identify(user as never));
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
  // The page unloads right after an own denial or reset: its lock is never granted. Unless the read
  // or the write fails now, the stored answer already carries the change, so a reloaded page and the
  // other tabs find it.
  const unloadAfter = (kind: 'denial' | 'reset') => {
    const before = answer.stored();
    const canStore = !readsFail && !writesFail;
    if (kind === 'denial') {
      ownConsent('denied');
    } else {
      reset();
    }
    currentWebLocks()?.drop();
    const stored = answer.stored();
    if (canStore && kind === 'denial' && (stored.state !== 'denied' || (before.state !== 'denied' && stored.revocation === before.revocation))) {
      violations.push(`the page unloaded right after its denial and the stored answer is ${JSON.stringify(stored)}`);
    }
    if (canStore && kind === 'reset' && stored.reset === before.reset) {
      violations.push(`the page unloaded right after its reset and the stored reset marker is still ${stored.reset}`);
    }
    // Nothing of the unloaded page runs again: its timers and listeners go with it.
    handlerActions.length = 0;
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
    trace.push({ kind: 'make', name, user: current });
    ids.push({ kind: 'make', name });
    telemetry.logEvent(name);
  };
  // A microfrontend record: made when the reporter's call runs, whenever its batch is handed over.
  const makeReport = (name: string) => {
    trace.push({ kind: 'make', name, user: current, dropping: toldA === 'denied' || (toldA === 'unknown' && (unset || !hold)) });
    ids.push({ kind: 'make', name });
    reportRecord(name, {});
  };
  const checkGenerations = () => {
    violations.push(...generationViolations(trace));
    violations.push(...droppingViolations(trace));
    violations.push(...identifierViolations(ids));
    violations.push(...causeViolations(trace));
    violations.push(...userViolations(trace).filter((violation) => !anonymousMicrofrontendRecord(violation)));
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
        const user = pick(USERS);
        step(`identify ${user}`, () => identify(user));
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
        step(`writes fail ${on}`, () => {
          writesFail = on;
          answer.failWrites(on);
        });
      } else if (roll < 0.47) {
        const on = next() < 0.5;
        step(`reads fail ${on}`, () => {
          readsFail = on;
          if (on) {
            answer.failReads('throw');
          } else {
            answer.restoreReads();
          }
        });
      } else if (roll < 0.58) {
        step('grant a lock', () => void currentWebLocks()?.grantNext());
      } else if (roll < 0.61) {
        step('settle', settle);
      } else if (roll < 0.64) {
        step('deliver tab messages', () => channel.deliverAll());
      } else if (roll < 0.72) {
        const ms = pick([10, 500, 1000, 1500, 'sleep'] as const);
        if (ms === 'sleep') {
          // The last check grows stale with no backup check, so the record can meet a check on arrival.
          // The page then wakes, so no own call of a later step runs its own stale check: the oracle
          // counts no read inside an own call.
          counter += 1;
          const name = `e${counter}`;
          step(`sleep 1500, record ${name}, wake`, () => {
            slept += 1500;
            makeRecord(name);
            window.dispatchEvent(new Event('pageshow'));
          });
        } else {
          step(`advance ${ms}`, () => vi.advanceTimersByTime(ms));
        }
      } else if (roll < 0.74) {
        step('microfrontend flush', () => reporter.flush());
      } else if (roll < 0.79) {
        counter += 1;
        const name = `e${counter}`;
        step(`record ${name}`, () => makeRecord(name));
      } else if (roll < 0.82) {
        counter += 1;
        const name = `mfe.m${counter}`;
        step(`microfrontend record ${name}`, () => makeReport(name));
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
        const user = pick(USERS);
        counter += 1;
        const name = `h${counter}`;
        handlerActions.push(() => {
          steps.push(
            `  handler ${action}${action.startsWith('consent') ? ` ${state}` : action === 'identify' ? ` ${user}` : ''}`,
          );
          if (action === 'consent') ownConsent(state);
          else if (action === 'reset') reset();
          else if (action === 'identify') identify(user);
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
            identify(user);
            window.dispatchEvent(new Event('pagehide'));
          } else if (action === 'check') {
            window.dispatchEvent(new Event('pagehide'));
          } else void otherTab(action === 'other-deny' ? 'deny' : 'reset');
        });
        step(`record ${name}`, () => makeRecord(name));
      } else if (roll < 0.95) {
        counter += 1;
        const path = `/walk-${seed}-${counter}`;
        step(`navigate ${path}`, () => window.history.pushState({}, '', path));
      } else if (roll < 0.97) {
        step('pagehide', () => window.dispatchEvent(new Event('pagehide')));
      } else if (roll >= 0.985) {
        const kind = pick(['denial', 'reset'] as const);
        step(`unload right after own ${kind}`, () => unloadAfter(kind));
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
  // Removes its page listeners and timer, so no walk's reporter outlives it.
  reporter.dispose();
  try {
    tab2.destroy();
  } catch {
    // The second tab's teardown is not judged.
  }
  vi.unstubAllGlobals();
  return violations.length === 0 ? undefined : { seed, unset, hold, violations, steps, tail: log.slice(-20) };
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

  it('reports a microfrontend record made before a reset, handed over and received after it', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'mfe.m1' },
      { kind: 'break', what: 'own reset' },
      { kind: 'make', name: 'mfe.m2' },
      { kind: 'handOver', names: ['mfe.m1', 'mfe.m2'] },
      { kind: 'receive', name: 'mfe.m1', tag: 'A' },
      { kind: 'receive', name: 'mfe.m2', tag: 'A' },
    ];
    expect(generationViolations(trace)).toEqual(['A received mfe.m1, made before the own reset noted after it']);
  });

  it('reports a microfrontend record made before a denial, received after a later grant', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'mfe.m1' },
      { kind: 'break', what: 'own denial' },
      // The grant starts no generation and notes no break; the hand-over comes after it.
      { kind: 'handOver', names: ['mfe.m1'] },
      { kind: 'receive', name: 'mfe.m1', tag: 'B' },
    ];
    expect(generationViolations(trace)).toEqual(['B received mfe.m1, made before the own denial noted after it']);
  });

  it('judges a microfrontend record by when it was made, not when its batch was handed over', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'mfe.m1' },
      { kind: 'handOver', names: ['mfe.m1'] },
      { kind: 'break', what: 'own reset' },
      { kind: 'receive', name: 'mfe.m1', tag: 'A' },
      { kind: 'make', name: 'mfe.m2' },
      { kind: 'break', what: 'own denial' },
      { kind: 'handOver', names: ['mfe.m2'] },
      { kind: 'make', name: 'mfe.m3' },
      { kind: 'handOver', names: ['mfe.m3'] },
      { kind: 'receive', name: 'mfe.m3', tag: 'A' },
    ];
    expect(generationViolations(trace)).toEqual(['A received mfe.m1, made before the own reset noted after it']);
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

describe('the dropping oracle', () => {
  it('reports a microfrontend record made while the shell was dropping that a connector receives, and no other', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'mfe.m1', dropping: true },
      { kind: 'make', name: 'mfe.m2', dropping: false },
      { kind: 'make', name: 'mfe.m3', dropping: true },
      { kind: 'handOver', names: ['mfe.m1', 'mfe.m2', 'mfe.m3'] },
      { kind: 'receive', name: 'mfe.m1', tag: 'A' },
      { kind: 'receive', name: 'mfe.m2', tag: 'A' },
    ];
    expect(droppingViolations(trace)).toEqual(['A received mfe.m1, made while the shell was dropping its records']);
  });
});

describe('the user oracle', () => {
  it('reports a record made while one user was known that a connector receives carrying another', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'e1', user: 'a' },
      { kind: 'break', what: 'identify of b after a' },
      { kind: 'receive', name: 'e1', tag: 'A', user: 'b' },
    ];
    expect(userViolations(trace)).toEqual(['A received e1 carrying the user b, made while the user a was known']);
  });

  it('reports a record made while no user was known that a connector receives carrying one, naming a microfrontend record of the same generation', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'mfe.m1' },
      { kind: 'make', name: 'e2' },
      { kind: 'make', name: 'mfe.m3' },
      { kind: 'handOver', names: ['mfe.m1'] },
      { kind: 'receive', name: 'mfe.m1', tag: 'B', user: 'a' },
      { kind: 'receive', name: 'e2', tag: 'B', user: 'a' },
      { kind: 'break', what: 'own denial' },
      { kind: 'receive', name: 'mfe.m3', tag: 'B', user: 'a' },
    ];
    expect(userViolations(trace)).toEqual([
      'B received mfe.m1 carrying the user a, made while no user was known, by a microfrontend, in the same generation',
      'B received e2 carrying the user a, made while no user was known',
      'B received mfe.m3 carrying the user a, made while no user was known',
    ]);
  });

  it('reports nothing for a record carrying the user known at its call, one carrying none, or one the walk did not make', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'e1', user: 'a' },
      { kind: 'make', name: 'e2', user: 'a' },
      { kind: 'break', what: 'identify of b after a' },
      { kind: 'make', name: 'e3', user: 'b' },
      { kind: 'receive', name: 'e1', tag: 'A', user: 'a' },
      { kind: 'receive', name: 'e2', tag: 'A' },
      { kind: 'receive', name: 'e3', tag: 'B', user: 'b' },
      { kind: 'receive', name: 'session_start', tag: 'A', user: 'b' },
    ];
    expect(userViolations(trace)).toEqual([]);
  });

  it('the second clause allows only a microfrontend record made while no user was known and received in the same generation', () => {
    expect(
      anonymousMicrofrontendRecord('A received mfe.m1 carrying the user u3, made while no user was known, by a microfrontend, in the same generation'),
    ).toBe(true);
    expect(anonymousMicrofrontendRecord('A received mfe.m1 carrying the user u3, made while no user was known')).toBe(false);
    expect(anonymousMicrofrontendRecord('A received e1 carrying the user u3, made while no user was known')).toBe(false);
    expect(anonymousMicrofrontendRecord('B received mfe.m1 carrying the user u2, made while the user u1 was known')).toBe(false);
  });

  it('compares identifiers strictly, so the number 1 is not the string 1', () => {
    const trace: GenerationEvent[] = [
      { kind: 'make', name: 'e1', user: '1' },
      { kind: 'receive', name: 'e1', tag: 'A', user: 1 },
    ];
    expect(userViolations(trace)).toEqual(['A received e1 carrying the user 1, made while the user 1 was known']);
  });
});

describe('the cause oracle', () => {
  it('reports a record whose cause is a page view made before a reset or a denial noted before it was received', () => {
    const trace: GenerationEvent[] = [
      { kind: 'pageView', id: 'p1' },
      { kind: 'receive', name: 'e1', tag: 'A', cause: 'p1' },
      { kind: 'break', what: 'own reset' },
      { kind: 'receive', name: 'e2', tag: 'A', cause: 'p1' },
      { kind: 'pageView', id: 'p2' },
      { kind: 'break', what: 'own denial' },
      { kind: 'receive', name: 'mfe.m3', tag: 'B', cause: 'p2' },
    ];
    expect(causeViolations(trace)).toEqual([
      'A received e2 caused by page view p1, made before the own reset',
      'B received mfe.m3 caused by page view p2, made before the own denial',
    ]);
  });

  it('reports nothing for a cause made after the last break, or a record with no cause', () => {
    const trace: GenerationEvent[] = [
      { kind: 'pageView', id: 'p1' },
      { kind: 'break', what: 'own reset' },
      { kind: 'receive', name: 'e1', tag: 'A' },
      { kind: 'pageView', id: 'p2' },
      { kind: 'receive', name: 'e2', tag: 'A', cause: 'p2' },
      { kind: 'receive', name: 'mfe.m3', tag: 'A', cause: 'not-a-page-view-the-walk-saw' },
    ];
    expect(causeViolations(trace)).toEqual([]);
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
  it.each([
    [false, true],
    [true, true],
    [false, false],
  ])(
    'keeps every promise, unsetCountsAsGranted %s, holdWhileUnknown %s',
    (unset, hold) => {
      const failures: Failure[] = [];
      for (let seed = 1; seed <= WALKS && failures.length < 3; seed += 1) {
        const failure = walk(seed, unset, hold);
        if (failure !== undefined) {
          failures.push(failure);
        }
      }
      expect(failures).toEqual([]);
    },
    180_000,
  );
});
