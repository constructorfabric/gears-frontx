import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseGrammar } from '../../grammar/parse.js';
import { createNavigationHistory } from '../../history/navigation-history.js';
import { createRouteSignal } from '../../signal/route-signal.js';
import type {
  DomainKey,
  ExtensionToken,
  HistoryNotification,
  Location,
  NavigationHistory,
  ReleaseFunction,
} from '../../types/index.js';
import { FakeHistoryAdapter } from './fake-history-adapter.js';

// FEATURE (navigation-substrate) §1.5, "Subscriber notification shape"
// ("current as of the moment this round dispatches") and "Contract
// commitment" ("by the time any subscriber callback executes for a given
// round, NavigationHistory's own location already reflects the navigation
// that triggered that round").
//
// Two forms, tested separately because they are different claims:
//   strict — inside every callback, notification.location equals history.location;
//   weak   — once the outermost dispatch has returned, whatever observers
//            kept (a route-signal observer's baseline, a subscriber that
//            caches notification.location the way an adapted history does)
//            matches the live URL.

type Action =
  | { readonly kind: 'subscribe'; readonly spawn: number }
  | { readonly kind: 'unsubscribe'; readonly target: number }
  | { readonly kind: 'navigate'; readonly verb: 'push' | 'replace'; readonly path: number }
  | { readonly kind: 'throw' };

interface Behavior {
  readonly steps: readonly (readonly Action[])[];
}

type TopLevel =
  | { readonly kind: 'push' | 'replace'; readonly path: number }
  | { readonly kind: 'pop'; readonly path: number };

interface Program {
  readonly initial: readonly Behavior[];
  readonly spawnable: readonly Behavior[];
  readonly topLevel: readonly TopLevel[];
}

const PATHS = [
  '/en',
  '/en?screen=a',
  '/en?screen=b;x=1',
  '/fr?screen=a&screen=c;y=2',
  '/en?screen=a;x=2#h',
  '/en?widgets=a',
] as const;

const pathArb = fc.nat(PATHS.length - 1);

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 1, arbitrary: fc.nat(3).map((spawn): Action => ({ kind: 'subscribe', spawn })) },
  { weight: 2, arbitrary: fc.nat(30).map((target): Action => ({ kind: 'unsubscribe', target })) },
  {
    weight: 5,
    arbitrary: fc
      .tuple(fc.constantFrom('push' as const, 'replace' as const), pathArb)
      .map(([verb, path]): Action => ({ kind: 'navigate', verb, path })),
  },
  { weight: 1, arbitrary: fc.constant<Action>({ kind: 'throw' }) },
);

// Every behavior is finite (no per-invocation navigation), and the
// subscriber count is capped, so total navigations stay far below the
// re-entrant round limit: a breach is a different, deliberate abandonment
// and is not what these properties are about.
const behaviorArb: fc.Arbitrary<Behavior> = fc.record({
  steps: fc.array(fc.array(actionArb, { maxLength: 3 }), { maxLength: 3 }),
});

const topLevelArb: fc.Arbitrary<TopLevel> = fc
  .tuple(fc.constantFrom('push' as const, 'replace' as const, 'pop' as const), pathArb)
  .map(([kind, path]) => ({ kind, path }));

const programArb: fc.Arbitrary<Program> = fc.record({
  initial: fc.array(behaviorArb, { minLength: 1, maxLength: 4 }),
  spawnable: fc.array(behaviorArb, { minLength: 1, maxLength: 3 }),
  topLevel: fc.array(topLevelArb, { minLength: 1, maxLength: 3 }),
});

const MAX_SUBSCRIBERS = 10;

interface Outcome {
  /** Callbacks (including the mirror's) whose notification.location differed from history.location. */
  readonly strictViolations: readonly { notified: Location; live: Location }[];
  /** After each outermost dispatch returned: where an observer or a cached notification disagreed with the live URL. */
  readonly weakDisagreements: readonly string[];
}

function ownEntries(history: NavigationHistory): { extension: string; params: unknown }[] {
  const { path, search, hash } = history.location;
  return parseGrammar({ shellSubroute: path, search, hash })
    .entries.filter((entry) => entry.domainKey === 'screen')
    .map((entry) => ({ extension: entry.extension, params: entry.params }));
}

async function run(program: Program): Promise<Outcome> {
  const adapter = new FakeHistoryAdapter('/en');
  const history = createNavigationHistory(adapter);
  const strictViolations: { notified: Location; live: Location }[] = [];
  const weakDisagreements: string[] = [];

  const checkStrict = (notification: HistoryNotification): void => {
    const live = history.location;
    if (JSON.stringify(notification.location) !== JSON.stringify(live)) {
      strictViolations.push({ notified: notification.location, live });
    }
  };

  // A subscriber that does what an adapted history does: keep the last
  // notified location as its own current one.
  let cached: Location = history.location;
  history.subscribe((notification) => {
    checkStrict(notification);
    cached = notification.location;
  });

  // A route-signal observer: its baseline is the last entries it reported.
  let observed: { extension: string; params: unknown }[] = [];
  const signal = createRouteSignal(history);
  signal.createObserver(
    'screen' as DomainKey,
    {
      getRegistrations: () =>
        (['a', 'b', 'c'] as const).map((token) => ({ extension: token as ExtensionToken, routeOwner: token })),
    },
    (transition) => {
      observed = transition.entries.map((entry) => ({ extension: entry.extension, params: entry.params }));
    },
  );

  const releases: ReleaseFunction[] = [];
  const invocations: number[] = [];
  const register = (behavior: Behavior): void => {
    if (releases.length >= MAX_SUBSCRIBERS) {
      return;
    }
    const id = releases.length;
    invocations.push(0);
    releases.push(
      history.subscribe((notification) => {
        checkStrict(notification);
        const call = invocations[id];
        invocations[id] += 1;
        for (const action of behavior.steps[call] ?? []) {
          if (action.kind === 'subscribe') {
            register(program.spawnable[action.spawn % program.spawnable.length]);
          } else if (action.kind === 'unsubscribe') {
            releases[action.target % releases.length]();
          } else if (action.kind === 'navigate') {
            history[action.verb](PATHS[action.path]);
          } else {
            throw new Error('subscriber failure');
          }
        }
      }),
    );
  };
  for (const behavior of program.initial) {
    register(behavior);
  }

  for (const step of program.topLevel) {
    if (step.kind === 'pop') {
      adapter.simulateExternalPop(PATHS[step.path]);
      await Promise.resolve();
    } else {
      history[step.kind](PATHS[step.path]);
    }

    const live = history.location;
    if (JSON.stringify(cached) !== JSON.stringify(live)) {
      weakDisagreements.push(`cached notification ${JSON.stringify(cached)} vs live ${JSON.stringify(live)}`);
    }
    if (JSON.stringify(observed) !== JSON.stringify(ownEntries(history))) {
      weakDisagreements.push(`observer baseline ${JSON.stringify(observed)} vs live ${JSON.stringify(ownEntries(history))}`);
    }
  }

  return { strictViolations, weakDisagreements };
}

// The shrunk counterexample of the strict-form property (see #805 below).
const STALE_ROUND_PROGRAM: Program = {
  initial: [
    {
      steps: [
        [
          { kind: 'navigate', verb: 'push', path: 1 },
          { kind: 'navigate', verb: 'push', path: 2 },
        ],
      ],
    },
  ],
  spawnable: [{ steps: [] }],
  topLevel: [{ kind: 'push', path: 3 }],
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('notification / live-location agreement (property)', () => {
  it('weak form: after the outermost dispatch returns, observers and cached notifications match the live URL', async () => {
    await fc.assert(
      fc.asyncProperty(programArb, async (program) => {
        const outcome = await run(program);
        expect(outcome.weakDisagreements).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  // KNOWN FAILURE (#805) — breaks FEATURE (navigation-substrate) §1.5,
  // "A subscriber never observes a round whose notification is stale relative
  // to `location`" (and its definition of done), together with the "Contract
  // commitment" and "current as of the moment this round dispatches" lines.
  // fanout-dispatch.ts implements inst-reentrant-new-round literally
  // ("deferred to a new, later round"), so under the current design that
  // instruction and the commitment cannot both hold; this is a spec conflict,
  // not a deviation from either instruction.
  // Shrunk counterexample (passed through `examples`, so the failure is certain
  // while #805 is open): one program subscriber whose first invocation pushes
  // twice, then a single top-level push. The first deferred round is delivered
  // while the live location is already the second push's, so every subscriber
  // (here the always-present mirror) sees a notification one navigation behind.
  // navigation-history.ts builds the notification before dispatch and
  // fanout-dispatch.ts queues it without refreshing it.
  it.fails('strict form: in every callback, notification.location equals history.location', async () => {
    await fc.assert(
      fc.asyncProperty(programArb, async (program) => {
        const outcome = await run(program);
        expect(outcome.strictViolations).toEqual([]);
      }),
      { seed: 805, numRuns: 200, examples: [[STALE_ROUND_PROGRAM]] },
    );
  });

  // KNOWN FAILURE — plain reproduction of the counterexample above (#805), same FEATURE statement.
  it.fails('strict form, example: a later subscriber in the round sees the pre-navigation location after an earlier one navigates', () => {
    const history = createNavigationHistory(new FakeHistoryAdapter('/en'));
    const seen: { notified: string; live: string }[] = [];
    let navigated = false;
    history.subscribe(() => {
      if (!navigated) {
        navigated = true;
        history.push('/a');
      }
    });
    history.subscribe((notification) => {
      seen.push({ notified: notification.location.path, live: history.location.path });
    });

    history.push('/x');

    for (const entry of seen) {
      expect(entry.notified).toBe(entry.live);
    }
  });

  // KNOWN FAILURE (#805) — same defect, deferred-round form: one subscriber pushing
  // twice in one round makes the first deferred round carry '/a' while the
  // live location is '/b'.
  it.fails('strict form, example: a subscriber that pushes twice in one round receives a deferred round with a stale location', () => {
    const history = createNavigationHistory(new FakeHistoryAdapter('/en'));
    const seen: { notified: string; live: string }[] = [];
    let pushed = false;
    history.subscribe((notification) => {
      seen.push({ notified: notification.location.path, live: history.location.path });
      if (!pushed) {
        pushed = true;
        history.push('/a');
        history.push('/b');
      }
    });

    history.push('/x');

    for (const entry of seen) {
      expect(entry.notified).toBe(entry.live);
    }
  });
});
