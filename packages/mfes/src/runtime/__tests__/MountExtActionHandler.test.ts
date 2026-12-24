/**
 * Unit tests for `MountExtActionHandler` — the strategy-agnostic mount-ext
 * prologue (`cpt-frontx-algo-extension-domain-governance-mount-execution`
 * prologue instructions).
 *
 * These tests exercise the decorator directly against a fake `inner` handler
 * and fake collaborators, isolated from the real strategy/MountManager
 * pipeline (covered separately by
 * `mount-ext-prologue-integration.test.ts`), so each prologue rule can be
 * pinned deterministically with explicit settlement signals — no sleeps, no
 * polling, no `vi.waitFor`, no bare microtask flush.
 */
import { describe, it, expect } from 'vitest';
import { MountExtActionHandler } from '../MountExtActionHandler';
import type {
  ExtensionAdmissionReader,
  MountedExtensionReader,
  UnmountInFlightReader,
} from '../MountExtActionHandler';
import { UnmountExtActionHandler } from '../UnmountExtActionHandler';
import { DomainOccupancyCoordinator } from '../DomainOccupancyCoordinator';
import { ConcurrentMountJoiner } from '../ConcurrentMountJoiner';
import { ActionTimeoutResolver } from '../../mediator/ActionTimeoutResolver';
import { ActionHandler } from '../../mediator/ActionHandler';

const DOMAIN_ID = 'domain-under-test';
const DEFAULT_TIMEOUT = 5000;

/** A controlled deferred — the only kind of "wait" these tests use. */
function createDeferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Builds the three reader ports from plain functions, for test brevity. */
function makeReaders(overrides: {
  domainOf: (extensionId: string) => string | undefined;
  isMounted: (extensionId: string) => boolean;
  inFlight: (extensionId: string) => Promise<void> | undefined;
}): [ExtensionAdmissionReader, MountedExtensionReader, UnmountInFlightReader] {
  return [
    { domainOf: overrides.domainOf },
    { isMounted: overrides.isMounted },
    { inFlight: overrides.inFlight },
  ];
}

const timeoutResolver = new ActionTimeoutResolver();
const domainReader = (): { id: string; defaultActionTimeout: number } => ({
  id: DOMAIN_ID,
  defaultActionTimeout: DEFAULT_TIMEOUT,
});

/** Constructs a Concurrent-shaped handler (no queue, a fresh joiner). */
function makeConcurrentHandler(
  inner: ActionHandler,
  readers: [ExtensionAdmissionReader, MountedExtensionReader, UnmountInFlightReader],
  joiner: ConcurrentMountJoiner = new ConcurrentMountJoiner(),
  prepare: (extensionId: string) => Promise<void> = async () => {},
  forget: (extensionId: string) => void = () => {}
): MountExtActionHandler {
  const [admissionReader, mountedReader, unmountInFlightReader] = readers;
  return new MountExtActionHandler(
    inner,
    DOMAIN_ID,
    admissionReader,
    mountedReader,
    unmountInFlightReader,
    timeoutResolver,
    domainReader,
    undefined,
    joiner,
    undefined,
    () => [],
    prepare,
    forget
  );
}

/** Constructs an Optional/Exclusive-shaped handler (a queue, no joiner). */
function makeQueueHandler(
  inner: ActionHandler,
  readers: [ExtensionAdmissionReader, MountedExtensionReader, UnmountInFlightReader],
  queue: DomainOccupancyCoordinator = new DomainOccupancyCoordinator(DOMAIN_ID),
  prepare: (extensionId: string) => Promise<void> = async () => {},
  forget: (extensionId: string) => void = () => {}
): MountExtActionHandler {
  const [admissionReader, mountedReader, unmountInFlightReader] = readers;
  return new MountExtActionHandler(
    inner,
    DOMAIN_ID,
    admissionReader,
    mountedReader,
    unmountInFlightReader,
    timeoutResolver,
    domainReader,
    queue,
    undefined,
    undefined,
    () => [],
    prepare,
    forget
  );
}

describe('MountExtActionHandler', () => {
  it('inst-me-eligibility-check: fails a mount request for an extension not admitted to the addressed domain', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const readers = makeReaders({
      domainOf: () => 'some-other-domain',
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    await expect(
      wrapped.handleAction('mount_ext', { subject: 'ext-a' })
    ).rejects.toThrow(/not admitted/);
    expect(innerCalls).toBe(0);
  });

  it('inst-me-eligibility-check: fails a mount request for an extension registered nowhere', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const readers = makeReaders({
      domainOf: () => undefined,
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    await expect(
      wrapped.handleAction('mount_ext', { subject: 'ghost' })
    ).rejects.toThrow(/not admitted/);
    expect(innerCalls).toBe(0);
  });

  it('inst-me-already-mounted-complete (Concurrent): completes successfully immediately, without invoking the strategy (inner handler) at all', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => true,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    await expect(wrapped.handleAction('mount_ext', { subject: 'ext-a' })).resolves.toBeUndefined();
    expect(innerCalls).toBe(0);
  });

  it('inst-me-already-mounted-complete (queue): completes immediately while the queue is empty; falls through to the queue while it is not', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const mounted = true;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => mounted,
      inFlight: () => undefined,
    });
    const queue = new DomainOccupancyCoordinator(DOMAIN_ID);
    const wrapped = makeQueueHandler(inner, readers, queue);

    await expect(wrapped.handleAction('mount_ext', { subject: 'ext-a' })).resolves.toBeUndefined();
    expect(innerCalls).toBe(0);
  });

  it('inst-me-join-in-progress-mount (Concurrent): a second concurrent request for the same extension joins the first physical mount instead of starting a second one', async () => {
    let innerCalls = 0;
    const gate = createDeferred<void>();
    const inner = ActionHandler.fromFunction(async () => {
      innerCalls += 1;
      await gate.promise;
    });
    let mounted = false;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => mounted,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    const first = wrapped.handleAction('mount_ext', { subject: 'ext-a' });
    const second = wrapped.handleAction('mount_ext', { subject: 'ext-a' });

    expect(innerCalls).toBe(1);

    gate.resolve();
    mounted = true;
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(innerCalls).toBe(1);
  });

  it('inst-me-join-in-progress-mount (Concurrent): when the joined physical mount fails, the joining request fails with the same cause', async () => {
    let innerCalls = 0;
    const gate = createDeferred<void>();
    const cause = new Error('physical mount failed');
    const inner = ActionHandler.fromFunction(async () => {
      innerCalls += 1;
      await gate.promise;
      throw cause;
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    const first = wrapped.handleAction('mount_ext', { subject: 'ext-a' });
    const second = wrapped.handleAction('mount_ext', { subject: 'ext-a' });
    expect(innerCalls).toBe(1);

    gate.resolve();

    let firstError: unknown;
    let secondError: unknown;
    await first.catch((e) => { firstError = e; });
    await second.catch((e) => { secondError = e; });

    expect(firstError).toBe(cause);
    expect(secondError).toBe(cause);
  });

  it('inst-me-await-unmount-settle / inst-me-fresh-mount-after-unmount (Concurrent): waits for an in-progress unmount to settle, then proceeds with a fresh mount', async () => {
    let innerCalls = 0;
    const unmountGate = createDeferred<void>();
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    let unmountInFlight: Promise<void> | undefined = unmountGate.promise;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => unmountInFlight,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    const mountCall = wrapped.handleAction('mount_ext', { subject: 'ext-a' });

    expect(innerCalls).toBe(0);

    unmountInFlight = undefined;
    unmountGate.resolve();

    await expect(mountCall).resolves.toBeUndefined();
    expect(innerCalls).toBe(1);
  });

  it('inst-me-fail-after-unmount-failure (Concurrent): fails the mount request when the awaited unmount itself failed', async () => {
    let innerCalls = 0;
    const unmountGate = createDeferred<void>();
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => unmountGate.promise,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    const mountCall = wrapped.handleAction('mount_ext', { subject: 'ext-a' });
    unmountGate.reject(new Error('unmount failed'));

    await expect(mountCall).rejects.toThrow(/could not be mounted/);
    expect(innerCalls).toBe(0);
  });

  it('inst-me-queue-await-unmount-at-turn (queue): a mount of an extension whose non-queue unmount is in flight waits for it instead of completing on the stale mount-set record', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const unmountDeferred = createDeferred<void>();
    const consulted = createDeferred<void>();
    let consultedOnce = false;
    let unmountPending = true;
    let mounted = true;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => mounted,
      inFlight: () => {
        if (!consultedOnce) {
          consultedOnce = true;
          consulted.resolve();
        }
        return unmountPending ? unmountDeferred.promise : undefined;
      },
    });
    const queue = new DomainOccupancyCoordinator(DOMAIN_ID);
    const wrapped = makeQueueHandler(inner, readers, queue);

    const request = wrapped.handleAction('mount_ext', { subject: 'ext-a' });
    let settled = false;
    request.then(() => { settled = true; }, () => { settled = true; });

    await consulted.promise;
    expect(settled).toBe(false);

    mounted = false;
    unmountPending = false;
    unmountDeferred.resolve();

    await expect(request).resolves.toBeUndefined();
    expect(innerCalls).toBe(1);
  });

  it('inst-me-fail-after-unmount-failure (queue): the mount fails when the awaited non-queue unmount failed', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const unmountDeferred = createDeferred<void>();
    let unmountPending = true;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => true,
      inFlight: () => (unmountPending ? unmountDeferred.promise : undefined),
    });
    const queue = new DomainOccupancyCoordinator(DOMAIN_ID);
    const wrapped = makeQueueHandler(inner, readers, queue);

    const request = wrapped.handleAction('mount_ext', { subject: 'ext-a' });

    unmountPending = false;
    unmountDeferred.reject(new Error('unmount failed'));

    await expect(request).rejects.toThrow(/in-progress unmount/);
    expect(innerCalls).toBe(0);
  });

  it('falls through to the inner handler untouched when the payload carries no string subject', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const readers = makeReaders({
      domainOf: () => undefined,
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    await wrapped.handleAction('mount_ext', {});
    expect(innerCalls).toBe(1);
  });

  it('inst-me-join-in-progress-mount: a synchronous re-entrant mount request for the SAME extension joins the same physical mount instead of starting a second one', async () => {
    let innerCalls = 0;
    let mounted = false;
    const gate = createDeferred<void>();
    const wrappedRef: { current?: ActionHandler } = {};
    const inner = ActionHandler.fromFunction(async (actionTypeId, payload) => {
      innerCalls += 1;
      if (innerCalls === 1) {
        void wrappedRef.current!.handleAction(actionTypeId, payload);
      }
      await gate.promise;
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => mounted,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);
    wrappedRef.current = wrapped;

    const first = wrapped.handleAction('mount_ext', { subject: 'ext-a' });

    expect(innerCalls).toBe(1);

    gate.resolve();
    mounted = true;
    await expect(first).resolves.toBeUndefined();
    expect(innerCalls).toBe(1);
  });

  it('inst-me-queue-fresh-mount-at-turn: a fresh mount for a DIFFERENT extension in an Optional/Exclusive-shaped queue is ordered after the previous fresh mount settles', async () => {
    const occupancy: { current: string[] } = { current: [] };
    const events: string[] = [];
    const inner = ActionHandler.fromFunction(async (_actionTypeId, payload) => {
      const subject = (payload as { subject: string }).subject;
      const priorOccupant = occupancy.current[0];
      if (priorOccupant !== undefined && priorOccupant !== subject) {
        await Promise.resolve();
        occupancy.current = occupancy.current.filter((id) => id !== priorOccupant);
        events.push(`evict:${priorOccupant}`);
      }
      await Promise.resolve();
      occupancy.current = [...occupancy.current, subject];
      events.push(`mount:${subject}`);
    });
    const queue = new DomainOccupancyCoordinator(DOMAIN_ID);
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: (extensionId) => occupancy.current.includes(extensionId),
      inFlight: () => undefined,
    });
    const wrapped = makeQueueHandler(inner, readers, queue);

    const first = wrapped.handleAction('mount_ext', { subject: 'ext-a' });
    const second = wrapped.handleAction('mount_ext', { subject: 'ext-b' });

    await Promise.all([first, second]);

    expect(occupancy.current).toEqual(['ext-b']);
    expect(events).toEqual(['mount:ext-a', 'evict:ext-a', 'mount:ext-b']);
  });

  it('a mount handler that throws synchronously (before its own first await) rejects the request rather than hanging, and a retry for the same extension succeeds', async () => {
    let callCount = 0;
    const inner = ActionHandler.fromFunction((_actionTypeId, _payload): Promise<void> => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error('synchronous mount failure');
      }
      return Promise.resolve();
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers);

    await expect(
      wrapped.handleAction('mount_ext', { subject: 'ext-a' })
    ).rejects.toThrow('synchronous mount failure');

    await expect(
      wrapped.handleAction('mount_ext', { subject: 'ext-a' })
    ).resolves.toBeUndefined();
    expect(callCount).toBe(2);
  });
});

/**
 * `UnmountExtActionHandler` ordered against `MountExtActionHandler` through
 * the SAME `DomainOccupancyCoordinator` — an Optional-domain shape.
 */
describe('UnmountExtActionHandler / MountExtActionHandler — same-domain occupancy queue', () => {
  it('inst-me-queue-join-running: a mount(A) accepted while an explicit unmount(A) is pending behind a running mount(A) replaces the pending unmount and joins the running mount', async () => {
    const mountSet = new Set<string>();
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: (id) => mountSet.has(id),
      inFlight: () => undefined,
    });
    const [admissionReader, mountedReader] = readers;

    const order: string[] = [];
    const mountGate = createDeferred();
    const mountInner = ActionHandler.fromFunction(async (_t, payload) => {
      await mountGate.promise;
      const { subject } = payload as { subject: string };
      order.push(`mount:${subject}`);
      mountSet.add(subject);
    });

    const unmountInner = ActionHandler.fromFunction(async (_t, payload) => {
      const { subject } = payload as { subject: string };
      order.push(`unmount:${subject}`);
      mountSet.delete(subject);
    });

    const queue = new DomainOccupancyCoordinator(DOMAIN_ID);
    const mountHandler = makeQueueHandler(mountInner, readers, queue);
    const unmountHandler = new UnmountExtActionHandler(
      unmountInner,
      DOMAIN_ID,
      admissionReader,
      mountedReader,
      timeoutResolver,
      domainReader,
      queue,
      undefined,
      undefined,
      () => []
    );

    // First mount(A): running, gated open.
    const firstMount = mountHandler.handleAction('mount_ext', { subject: 'ext-a' });
    // Explicit unmount(A), pending behind the running mount(A).
    const secondUnmount = unmountHandler.handleAction('unmount_ext', { subject: 'ext-a' });
    // A third mount(A) request matches the RUNNING entry (mount ext-a): it
    // replaces the pending unmount (which fails and takes its own
    // fallback) and joins the running mount instead.
    const thirdMount = mountHandler.handleAction('mount_ext', { subject: 'ext-a' });

    await expect(secondUnmount).rejects.toThrow(/replaced/);

    mountGate.resolve();

    await Promise.all([firstMount, thirdMount]);

    expect(order).toEqual(['mount:ext-a']);
    expect(mountSet.has('ext-a')).toBe(true);
    expect(mountedReader.isMounted('ext-a')).toBe(true);
  });
});

/**
 * A Concurrent domain's `mount_ext` and `unmount_ext` handlers over one
 * joiner, with a first mount the test settles, and an unmount and later mounts
 * that take effect at once. `overrides` replaces the domain `ext-a` is admitted
 * to, or the domain's own unmount.
 */
function makeConcurrentPair(overrides: {
  domainOf?: () => string | undefined;
  unmountInner?: () => Promise<void>;
} = {}): {
  mount: () => Promise<void>;
  unmount: () => Promise<void>;
  joiner: ConcurrentMountJoiner;
  mountGate: ReturnType<typeof createDeferred<void>>;
  order: string[];
  mounted: Set<string>;
} {
  const order: string[] = [];
  const mounted = new Set<string>();
  const joiner = new ConcurrentMountJoiner();
  const mountGate = createDeferred<void>();
  const readers = makeReaders({
    domainOf: overrides.domainOf ?? (() => DOMAIN_ID),
    isMounted: (extensionId) => mounted.has(extensionId),
    inFlight: () => undefined,
  });
  const mountHandler = makeConcurrentHandler(
    ActionHandler.fromFunction(async () => {
      order.push('mount');
      if (order.length === 1) await mountGate.promise;
      mounted.add('ext-a');
    }),
    readers,
    joiner
  );
  const unmountHandler = new UnmountExtActionHandler(
    ActionHandler.fromFunction(overrides.unmountInner ?? (async () => {
      order.push('unmount');
      mounted.delete('ext-a');
    })),
    DOMAIN_ID,
    readers[0],
    readers[1],
    timeoutResolver,
    domainReader,
    undefined,
    joiner,
    undefined,
    () => []
  );
  return {
    mount: () => mountHandler.handleAction('mount_ext', { subject: 'ext-a' }),
    unmount: () => unmountHandler.handleAction('unmount_ext', { subject: 'ext-a' }),
    joiner,
    mountGate,
    order,
    mounted,
  };
}

describe('UnmountExtActionHandler / MountExtActionHandler - Concurrent domain, unmount waiting on a mount in progress', () => {
  it('inst-um-superseded-by-mount: a later mount fails every waiting unmount at once and joins the mount in progress', async () => {
    const { mount, unmount, mountGate, order, mounted } = makeConcurrentPair();

    const first = mount();
    const unmounts = [unmount(), unmount()];
    const last = mount();

    // Both fail while the mount is still in progress: the gate is closed.
    for (const waiting of unmounts) {
      await expect(waiting).rejects.toThrow(
        `unmount_ext: request for 'ext-a' in domain '${DOMAIN_ID}' was replaced by a newer mount request.`
      );
    }

    mountGate.resolve();
    await Promise.all([first, last]);

    expect(order).toEqual(['mount']);
    expect([...mounted]).toEqual(['ext-a']);
  });

  it('inst-um-superseded-by-mount: a mount handled after the mount in progress settled, and before the waiting unmount starts, still replaces that unmount', async () => {
    const { mount, unmount, joiner, mountGate, order, mounted } = makeConcurrentPair();

    const first = mount();
    // Registered on the placeholder before the unmount is, so this reaction
    // runs first: the joiner already holds no mount in progress, and the
    // unmount has not started.
    const last = joiner.inFlight('ext-a')!.then(() => {
      expect(joiner.inFlight('ext-a')).toBeUndefined();
      expect(order).toEqual(['mount']);
      return mount();
    });
    const waiting = unmount();

    mountGate.resolve();

    await expect(waiting).rejects.toThrow('was replaced by a newer mount request.');
    await Promise.all([first, last]);
    expect(order).toEqual(['mount']);
    expect([...mounted]).toEqual(['ext-a']);
  });

  it('inst-um-superseded-by-mount: a mount handled between the ends of two waits replaces the unmount still waiting, and the extension ends mounted', async () => {
    const { mount, unmount, joiner, mountGate, mounted } = makeConcurrentPair();

    const first = mount();
    const early = unmount();
    // Registered on the placeholder between the two unmounts, so this reaction
    // runs after the first unmount's own and before the second one's.
    const last = joiner.inFlight('ext-a')!.then(() => mount());
    const waiting = unmount();

    mountGate.resolve();

    await expect(waiting).rejects.toThrow('was replaced by a newer mount request.');
    await Promise.allSettled([first, early]);
    await last;
    expect([...mounted]).toEqual(['ext-a']);
  });

  it('inst-um-superseded-by-mount: a mount handled after the mount in progress failed, and before the waiting unmount completes, replaces that unmount and starts a fresh mount', async () => {
    const { mount, unmount, joiner, mountGate, order, mounted } = makeConcurrentPair();

    const first = mount();
    // Registered on the placeholder before the unmount is, so this reaction
    // runs first: the joiner already holds no mount in progress, and the
    // unmount still waits.
    const last = joiner.inFlight('ext-a')!.catch(() => mount());
    const waiting = unmount();

    mountGate.reject(new Error('mount failed'));

    await expect(first).rejects.toThrow('mount failed');
    await expect(waiting).rejects.toThrow('was replaced by a newer mount request.');
    await last;
    expect(order).toEqual(['mount', 'mount']);
    expect([...mounted]).toEqual(['ext-a']);
  });

  it('inst-um-after-mount-success: a mount handled right after the mount in progress settled is not lost to the waiting unmount, and the extension ends mounted', async () => {
    const { mount, unmount, joiner, mountGate, mounted } = makeConcurrentPair();

    const first = mount();
    const waiting = unmount();
    // Registered on the placeholder after the unmount is, so this reaction
    // runs after the unmount's own. The unmount either has started by then or
    // is replaced; either way the later mount decides the end.
    const last = joiner.inFlight('ext-a')!.then(() => mount());

    mountGate.resolve();
    await Promise.allSettled([first, waiting]);
    await last;

    expect([...mounted]).toEqual(['ext-a']);
  });

  it('inst-um-after-mount-success: a waiting unmount whose handler throws synchronously fails rather than hanging', async () => {
    const { mount, unmount, mountGate } = makeConcurrentPair({
      unmountInner: () => { throw new Error('synchronous unmount failure'); },
    });

    const first = mount();
    const waiting = unmount();

    mountGate.resolve();

    await expect(waiting).rejects.toThrow('synchronous unmount failure');
    await expect(first).resolves.toBeUndefined();
  });

  it('inst-um-superseded-by-mount: a mount refused by a closed domain replaces nothing, and the waiting unmount runs', async () => {
    const { mount, unmount, joiner, mountGate, order, mounted } = makeConcurrentPair();

    const first = mount();
    const waiting = unmount();
    joiner.close('was refused: the domain is being unregistered.');
    await expect(mount()).rejects.toThrow('was refused: the domain is being unregistered.');

    mountGate.resolve();
    await Promise.all([first, waiting]);

    expect(order).toEqual(['mount', 'unmount']);
    expect([...mounted]).toEqual([]);
  });

  it('inst-um-superseded-by-mount: a mount refused because the extension is not admitted to the domain replaces nothing, and the waiting unmount runs', async () => {
    let admittedTo: string | undefined = DOMAIN_ID;
    const { mount, unmount, mountGate, order, mounted } = makeConcurrentPair({ domainOf: () => admittedTo });

    const first = mount();
    const waiting = unmount();
    admittedTo = undefined;
    await expect(mount()).rejects.toThrow(`mount_ext: extension 'ext-a' is not admitted to domain '${DOMAIN_ID}'.`);

    mountGate.resolve();
    await Promise.all([first, waiting]);

    expect(order).toEqual(['mount', 'unmount']);
    expect([...mounted]).toEqual([]);
  });
});

/**
 * The running entry's preparation (`inst-me-queue-prepare-at-turn`): the
 * incoming extension's code loads before the domain's own `mount_ext` handler
 * runs, so the extension the domain holds stays mounted during the download.
 * A failed preparation is ignored there: the domain's own handler receives
 * the same failure without a second load and owns it, and the remembered
 * failure is dropped when the turn ends.
 */
describe('MountExtActionHandler preparation at turn (queue)', () => {
  /** A preparation that records its calls and completes at once. */
  function recordingPrepare(events: string[]): (extensionId: string) => Promise<void> {
    return async (extensionId) => { events.push(`load:${extensionId}`); };
  }

  it('inst-me-queue-prepare-at-turn: the running entry loads the incoming extension before the domain\'s own handler evicts the mounted one', async () => {
    const events: string[] = [];
    const mountSet = new Set(['ext-a']);
    const inner = ActionHandler.fromFunction(async (_actionTypeId, payload) => {
      const { subject } = payload as { subject: string };
      events.push(`handler:${subject}`);
      for (const occupant of [...mountSet]) {
        if (occupant !== subject) {
          events.push(`release:${occupant}`);
          mountSet.delete(occupant);
        }
      }
      mountSet.add(subject);
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: (extensionId) => mountSet.has(extensionId),
      inFlight: () => undefined,
    });
    const wrapped = makeQueueHandler(
      inner, readers, new DomainOccupancyCoordinator(DOMAIN_ID), recordingPrepare(events)
    );

    const request = wrapped.handleAction('mount_ext', { subject: 'ext-b' });

    // The preparation is in flight and the mounted extension is untouched.
    expect(events).toContain('load:ext-b');
    expect(events).not.toContain('handler:ext-b');
    expect(mountSet.has('ext-a')).toBe(true);

    await expect(request).resolves.toBeUndefined();
    expect(events).toEqual(['load:ext-b', 'handler:ext-b', 'release:ext-a']);
    expect([...mountSet]).toEqual(['ext-b']);
  });

  it('inst-me-queue-prepare-at-turn: a failed preparation is ignored, the domain\'s own handler runs once, and the request fails with the load\'s error', async () => {
    const events: string[] = [];
    const loadError = new Error('load of ext-b failed');
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => {
      innerCalls += 1;
      events.push('handler:ext-b');
      throw loadError;
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeQueueHandler(inner, readers, new DomainOccupancyCoordinator(DOMAIN_ID), async (extensionId) => {
      events.push(`load:${extensionId}`);
      throw loadError;
    });

    const request = wrapped.handleAction('mount_ext', { subject: 'ext-b' });

    // The failed preparation is not an outcome of the request: the domain's
    // own handler ran after it and failed with the load's own error, the same
    // outcome a request without a preparation reaches.
    await expect(request).rejects.toBe(loadError);
    expect(events).toEqual(['load:ext-b', 'handler:ext-b']);
    expect(innerCalls).toBe(1);
  });

  it('the turn conditions are re-read after a pending preparation: an extension that lost admission while the load was pending fails without running the domain\'s own handler', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const prepareGate = createDeferred<void>();
    let admitted = true;
    const readers = makeReaders({
      domainOf: () => (admitted ? DOMAIN_ID : 'some-other-domain'),
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeQueueHandler(
      inner, readers, new DomainOccupancyCoordinator(DOMAIN_ID), () => prepareGate.promise
    );

    const request = wrapped.handleAction('mount_ext', { subject: 'ext-b' });
    admitted = false;
    prepareGate.resolve();

    await expect(request).rejects.toThrow(/no longer admitted/);
    expect(innerCalls).toBe(0);
  });

  it('the turn conditions are re-read after a pending preparation: a slot-detach unmount that starts while the load is pending is awaited before the domain\'s own handler, and its failure fails the entry', async () => {
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const prepareGate = createDeferred<void>();
    const unmountGate = createDeferred<void>();
    const reconsulted = createDeferred<void>();
    let prepareStarted = false;
    let unmountPending = false;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => {
        if (prepareStarted && unmountPending) {
          reconsulted.resolve();
        }
        return unmountPending ? unmountGate.promise : undefined;
      },
    });
    const wrapped = makeQueueHandler(
      inner, readers, new DomainOccupancyCoordinator(DOMAIN_ID), async () => {
        prepareStarted = true;
        return prepareGate.promise;
      }
    );

    const request = wrapped.handleAction('mount_ext', { subject: 'ext-b' });
    unmountPending = true;
    prepareGate.resolve();

    const signal = await Promise.race([
      reconsulted.promise.then(() => 'reconsulted-after-prepare'),
      request.then(() => 'settled', () => 'settled'),
    ]);
    expect(signal).toBe('reconsulted-after-prepare');
    expect(innerCalls).toBe(0);

    unmountGate.reject(new Error('slot-detach unmount failed'));

    await expect(request).rejects.toThrow(/in-progress unmount/);
    expect(innerCalls).toBe(0);
  });

  it('a replaced pending entry never starts a preparation, and the replacing entry prepares before its own handler runs', async () => {
    const events: string[] = [];
    const gate = createDeferred<void>();
    const mountSet = new Set<string>();
    const inner = ActionHandler.fromFunction(async (_actionTypeId, payload) => {
      const { subject } = payload as { subject: string };
      events.push(`handler:${subject}`);
      if (subject === 'ext-x') {
        await gate.promise;
      }
      mountSet.add(subject);
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: (extensionId) => mountSet.has(extensionId),
      inFlight: () => undefined,
    });
    const wrapped = makeQueueHandler(
      inner, readers, new DomainOccupancyCoordinator(DOMAIN_ID), recordingPrepare(events)
    );

    const xRequest = wrapped.handleAction('mount_ext', { subject: 'ext-x' });
    const bRequest = wrapped.handleAction('mount_ext', { subject: 'ext-b' });
    const cRequest = wrapped.handleAction('mount_ext', { subject: 'ext-c' });

    gate.resolve();
    const [xOutcome, bOutcome, cOutcome] = await Promise.allSettled([xRequest, bRequest, cRequest]);
    expect(xOutcome.status).toBe('fulfilled');
    expect(bOutcome.status).toBe('rejected');
    expect(cOutcome.status).toBe('fulfilled');

    // The replaced entry never started, so it never prepared.
    expect(events).not.toContain('load:ext-b');
    // The replacing entry prepared once, before the domain's own handler ran.
    expect(events.filter((event) => event === 'load:ext-c')).toHaveLength(1);
    expect(events.indexOf('load:ext-c')).toBeLessThan(events.indexOf('handler:ext-c'));
  });

  it('joined requests share one preparation and one physical mount', async () => {
    const events: string[] = [];
    const gate = createDeferred<void>();
    const mountSet = new Set<string>();
    const inner = ActionHandler.fromFunction(async (_actionTypeId, payload) => {
      const { subject } = payload as { subject: string };
      events.push(`handler:${subject}`);
      await gate.promise;
      mountSet.add(subject);
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: (extensionId) => mountSet.has(extensionId),
      inFlight: () => undefined,
    });
    const wrapped = makeQueueHandler(
      inner, readers, new DomainOccupancyCoordinator(DOMAIN_ID), recordingPrepare(events)
    );

    const first = wrapped.handleAction('mount_ext', { subject: 'ext-b' });
    const second = wrapped.handleAction('mount_ext', { subject: 'ext-b' });

    // One preparation for the shared entry, in flight before the domain's
    // own handler runs.
    expect(events).toEqual(['load:ext-b']);
    expect(mountSet.has('ext-b')).toBe(false);

    gate.resolve();
    await Promise.all([first, second]);

    expect(events).toEqual(['load:ext-b', 'handler:ext-b']);
    expect(mountSet.has('ext-b')).toBe(true);
  });

  it('the Concurrent path starts no preparation of its own: the load stays inside the domain\'s own handler', async () => {
    const events: string[] = [];
    const inner = ActionHandler.fromFunction(async (_actionTypeId, payload) => {
      events.push(`handler:${(payload as { subject: string }).subject}`);
    });
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => undefined,
    });
    const wrapped = makeConcurrentHandler(inner, readers, new ConcurrentMountJoiner(), recordingPrepare(events));

    await wrapped.handleAction('mount_ext', { subject: 'ext-b' });

    expect(events).toEqual(['handler:ext-b']);
  });

  it('a turn cancelled by the re-read conditions after a failed preparation drops the remembered failure when the turn ends, and the next request for the same extension loads again', async () => {
    const loadError = new Error('load of ext-b failed');
    const prepareCalls: string[] = [];
    const forgetCalls: string[] = [];
    let innerCalls = 0;
    const inner = ActionHandler.fromFunction(async () => { innerCalls += 1; });
    const unmountGate = createDeferred<void>();
    const reconsulted = createDeferred<void>();
    let prepareStarted = false;
    let unmountPending = false;
    const readers = makeReaders({
      domainOf: () => DOMAIN_ID,
      isMounted: () => false,
      inFlight: () => {
        if (prepareStarted && unmountPending) {
          reconsulted.resolve();
        }
        return unmountPending ? unmountGate.promise : undefined;
      },
    });
    const wrapped = makeQueueHandler(
      inner,
      readers,
      new DomainOccupancyCoordinator(DOMAIN_ID),
      async (extensionId) => {
        prepareStarted = true;
        prepareCalls.push(extensionId);
        throw loadError;
      },
      (extensionId) => { forgetCalls.push(extensionId); }
    );

    // The preparation fails, and the turn is then cancelled by the re-read
    // conditions: a slot-detach unmount in flight fails, so the domain's own
    // handler never runs.
    const cancelled = wrapped.handleAction('mount_ext', { subject: 'ext-b' });
    unmountPending = true;
    const signal = await Promise.race([
      reconsulted.promise.then(() => 'reconsulted-after-prepare'),
      cancelled.then(() => 'settled', () => 'settled'),
    ]);
    expect(signal).toBe('reconsulted-after-prepare');
    unmountGate.reject(new Error('slot-detach unmount failed'));
    await expect(cancelled).rejects.toThrow(/in-progress unmount/);
    expect(innerCalls).toBe(0);

    // The turn has ended: the remembered failure is dropped with it, so the
    // next request for the same extension loads again, and it can succeed.
    expect(forgetCalls).toEqual(['ext-b']);
    unmountPending = false;
    await expect(
      wrapped.handleAction('mount_ext', { subject: 'ext-b' })
    ).resolves.toBeUndefined();
    expect(prepareCalls).toEqual(['ext-b', 'ext-b']);
    expect(innerCalls).toBe(1);
  });
});
