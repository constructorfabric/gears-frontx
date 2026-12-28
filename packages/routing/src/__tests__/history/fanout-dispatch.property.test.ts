import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { REENTRANT_ROUND_LIMIT } from '../../diagnostics.js';
import { FanOutDispatcher } from '../../history/fanout-dispatch.js';
import type { HistoryNotification, HistorySubscriber, ReleaseFunction } from '../../types/index.js';

// FEATURE (navigation-substrate) §3, Fan-Out Subscription Dispatch
// (cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch): the round
// discipline — snapshot, still-live check, deferred reentrant rounds where the
// newest navigation wins, bounded drain — checked as a model-based property. A generated "program" gives each
// subscriber a script of what to do when invoked (subscribe, unsubscribe,
// navigate, throw); the same program runs against the real dispatcher and
// against a small reference scheduler, and their invocation logs must agree.

type Action =
  | { readonly kind: 'subscribe'; readonly spawn: number }
  | { readonly kind: 'unsubscribe'; readonly target: number }
  | { readonly kind: 'navigate' }
  | { readonly kind: 'throw' };

interface Behavior {
  /** `steps[n]` is what the subscriber does on its n-th invocation; later invocations do nothing. */
  readonly steps: readonly (readonly Action[])[];
  /** Navigates on every invocation — the feedback loop the round limit exists for. */
  readonly loop: boolean;
}

interface Program {
  readonly initial: readonly Behavior[];
  readonly spawnable: readonly Behavior[];
  readonly topLevelDispatches: number;
}

interface Dispatcher {
  subscribe(callback: HistorySubscriber): ReleaseFunction;
  dispatch(notification: HistoryNotification): void;
}

interface RunResult {
  /** `round:subscriber` per invocation, in invocation order. */
  readonly log: readonly string[];
  /** Per top-level dispatch (and the closing probe): whether it threw. */
  readonly threw: readonly boolean[];
  readonly nested: boolean;
  /** Invocations whose round was not the newest navigation issued so far. */
  readonly stale: number;
}

const MAX_SUBSCRIBERS = 24;

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 2, arbitrary: fc.nat(3).map((spawn): Action => ({ kind: 'subscribe', spawn })) },
  { weight: 3, arbitrary: fc.nat(30).map((target): Action => ({ kind: 'unsubscribe', target })) },
  { weight: 4, arbitrary: fc.constant<Action>({ kind: 'navigate' }) },
  { weight: 1, arbitrary: fc.constant<Action>({ kind: 'throw' }) },
);

const behaviorArb: fc.Arbitrary<Behavior> = fc.record({
  steps: fc.array(fc.array(actionArb, { maxLength: 3 }), { maxLength: 3 }),
  loop: fc.oneof({ weight: 9, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
});

const programArb: fc.Arbitrary<Program> = fc.record({
  initial: fc.array(behaviorArb, { minLength: 1, maxLength: 5 }),
  spawnable: fc.array(behaviorArb, { minLength: 1, maxLength: 3 }),
  topLevelDispatches: fc.integer({ min: 1, max: 3 }),
});

/** Interprets a program against any dispatcher; the notification's `position` carries its round id. */
function run(program: Program, dispatcher: Dispatcher): RunResult {
  const log: string[] = [];
  const threw: boolean[] = [];
  const releases: ReleaseFunction[] = [];
  const invocations: number[] = [];
  let nextRound = 0;
  let active = 0;
  let nested = false;
  let stale = 0;

  const navigate = (): void => {
    dispatcher.dispatch({
      location: { path: '/', search: '', hash: '', position: nextRound++ },
      kind: 'push',
    });
  };

  const register = (behavior: Behavior): void => {
    if (releases.length >= MAX_SUBSCRIBERS) {
      return;
    }
    const id = releases.length;
    invocations.push(0);
    releases.push(
      dispatcher.subscribe((notification) => {
        if (active > 0) {
          nested = true;
        }
        active += 1;
        try {
          log.push(`${notification.location.position}:${id}`);
          if (notification.location.position !== nextRound - 1) {
            stale += 1;
          }
          const call = invocations[id];
          invocations[id] += 1;
          let shouldThrow = false;
          for (const action of behavior.steps[call] ?? []) {
            if (action.kind === 'subscribe') {
              register(program.spawnable[action.spawn % program.spawnable.length]);
            } else if (action.kind === 'unsubscribe') {
              releases[action.target % releases.length]();
            } else if (action.kind === 'navigate') {
              navigate();
            } else {
              shouldThrow = true;
              break;
            }
          }
          if (behavior.loop) {
            navigate();
          }
          if (shouldThrow) {
            throw new Error('subscriber failure');
          }
        } finally {
          active -= 1;
        }
      }),
    );
  };

  for (const behavior of program.initial) {
    register(behavior);
  }
  // The last dispatch is the probe that a breach leaves the dispatcher usable.
  for (let i = 0; i < program.topLevelDispatches + 1; i += 1) {
    try {
      navigate();
      threw.push(false);
    } catch {
      threw.push(true);
    }
  }
  return { log, threw, nested, stale };
}

/**
 * The reference: the same contract written as an explicit queue of every
 * navigation drained by the outermost call, instead of the production
 * single-slot shape. A registration is a record with a `live` flag. The
 * newest navigation wins (#805): a round runs only the newest queued
 * navigation and drops the older ones, and stops at the first slot reached
 * after anything new was queued.
 */
class ReferenceDispatcher implements Dispatcher {
  private readonly registrations: { live: boolean; callback: HistorySubscriber }[] = [];
  private queue: HistoryNotification[] | undefined;

  subscribe(callback: HistorySubscriber): ReleaseFunction {
    const registration = { live: true, callback };
    this.registrations.push(registration);
    return () => {
      registration.live = false;
    };
  }

  dispatch(notification: HistoryNotification): void {
    if (this.queue !== undefined) {
      this.queue.push(notification);
      return;
    }
    const queue = [notification];
    this.queue = queue;
    let roundsRun = 0;
    try {
      while (queue.length > 0) {
        // The first round plus at most REENTRANT_ROUND_LIMIT deferred ones.
        if (roundsRun === REENTRANT_ROUND_LIMIT + 1) {
          queue.length = 0;
          throw new Error('round limit');
        }
        roundsRun += 1;
        const round = queue.pop();
        queue.length = 0;
        if (round === undefined) {
          break;
        }
        const snapshot = this.registrations.filter((registration) => registration.live);
        for (const registration of snapshot) {
          if (queue.length > 0) {
            break;
          }
          if (!registration.live) {
            continue;
          }
          try {
            registration.callback(round);
          } catch {
            // isolated, like the production round
          }
        }
      }
    } finally {
      this.queue = undefined;
    }
  }
}

beforeEach(() => {
  // Subscriber throws are reported through console.error by design.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('FanOutDispatcher — round discipline (property)', () => {
  it('matches a reference scheduler for any subscribe/unsubscribe/navigate/throw program', () => {
    fc.assert(
      fc.property(programArb, (program) => {
        const real = run(program, new FanOutDispatcher());
        const reference = run(program, new ReferenceDispatcher());

        // Rounds never nest: no callback starts while another is on the stack.
        expect(real.nested).toBe(false);
        // Per-round membership, slot liveness, registration order, superseded
        // rounds and breach behaviour, all at once.
        expect(real.log).toEqual(reference.log);
        expect(real.threw).toEqual(reference.threw);

        // Independent of the reference: a subscriber is invoked at most once
        // per round, rounds are served in the order their navigations were
        // issued (round ids are issued in navigation order), and no callback
        // receives a round older than the newest navigation issued so far.
        expect(new Set(real.log).size).toBe(real.log.length);
        const rounds = real.log.map((entry) => Number(entry.split(':')[0]));
        expect(rounds).toEqual([...rounds].sort((a, b) => a - b));
        expect(real.stale).toBe(0);
      }),
      { numRuns: 300 },
    );
  });

  it('after a round-limit breach the queue is empty and the next dispatch runs normally', () => {
    const dispatcher = new FanOutDispatcher();
    let looping = true;
    const seen: number[] = [];
    dispatcher.subscribe((notification) => {
      seen.push(notification.location.position);
      if (looping) {
        dispatcher.dispatch(notification);
      }
    });

    const first: HistoryNotification = { location: { path: '/', search: '', hash: '', position: 0 }, kind: 'push' };
    expect(() => dispatcher.dispatch(first)).toThrow();
    expect(seen).toHaveLength(REENTRANT_ROUND_LIMIT + 1);

    looping = false;
    seen.length = 0;
    dispatcher.dispatch({ ...first, location: { ...first.location, position: 7 } });
    expect(seen).toEqual([7]);
  });
});
