/**
 * Model-based property suite for the domain occupancy queue
 * (`cpt-frontx-algo-extension-domain-governance-mount-execution`:
 * `inst-me-queue-place` and its cases, `inst-me-queue-pending-timeout`,
 * `inst-me-queue-running-never-interrupted`, `inst-me-queue-complete-running`,
 * `inst-me-queue-evaluate-at-turn`, `inst-me-queue-domain-unregister`) and
 * `cpt-frontx-adr-extension-domain-occupancy`.
 *
 * The real `DomainOccupancyCoordinator` runs under fake timers against a small
 * reference model written from the FEATURE's rules (not from the class). Over
 * arbitrary interleavings of submit / finish / timer / close / reopen the two
 * must agree after every step on the running and pending entries, on which
 * request's task started, and on how every caller has settled.
 */
// @cpt-algo:cpt-frontx-algo-extension-domain-governance-mount-execution:p2
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { DomainOccupancyCoordinator } from '../../src/runtime/DomainOccupancyCoordinator';
import type { OccupancyOperation } from '../../src/runtime/OccupancyEntry';

type Outcome = 'pending' | 'resolved' | 'rejected';

type Step =
  | { k: 'submit'; op: OccupancyOperation; subject: string; timeout: number }
  | { k: 'finish'; ok: boolean }
  | { k: 'advance'; ms: number }
  | { k: 'close' }
  | { k: 'reopen' };

const SUBJECTS = ['A', 'B', 'C'] as const;
const TIMEOUTS = [50, 100, 200] as const;

const submitArb = fc.record({
  k: fc.constant('submit' as const),
  op: fc.constantFrom<OccupancyOperation>('mount', 'unmount'),
  subject: fc.constantFrom(...SUBJECTS),
  timeout: fc.constantFrom(...TIMEOUTS),
});

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: submitArb },
  { weight: 4, arbitrary: fc.record({ k: fc.constant('finish' as const), ok: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ k: fc.constant('advance' as const), ms: fc.integer({ min: 1, max: 250 }) }) },
  { weight: 1, arbitrary: fc.constant<Step>({ k: 'close' }) },
  { weight: 1, arbitrary: fc.constant<Step>({ k: 'reopen' }) }
);

// ─── Reference model ────────────────────────────────────────────────────────

interface MCaller { id: number; deadline: number; seq: number; outcome: Outcome }
interface MEntry { op: OccupancyOperation; subject: string; callers: MCaller[]; started: boolean }

class Model {
  running: MEntry | undefined;
  pending: MEntry | undefined;
  closed = false;
  now = 0;
  seq = 0;
  readonly outcomes = new Map<number, Outcome>();
  readonly started: number[] = [];
  /** Requests that settled with a failure while their entry had not started. */
  readonly failedBeforeStart = new Set<number>();
  /** The mount set the tasks produce on success. */
  mountSet: string[] = [];
  /** Operation of the task that is currently executing, to apply on success. */
  private runningTask: { op: OccupancyOperation; subject: string } | undefined;

  private settle(entry: MEntry, ok: boolean): void {
    for (const c of [...entry.callers]) {
      if (c.outcome === 'pending') {
        c.outcome = ok ? 'resolved' : 'rejected';
        this.outcomes.set(c.id, c.outcome);
      }
    }
  }

  private failPending(): void {
    if (!this.pending) return;
    for (const c of this.pending.callers) this.failedBeforeStart.add(c.id);
    this.settle(this.pending, false);
    this.pending = undefined;
  }

  private start(entry: MEntry): void {
    this.running = entry;
    entry.started = true;
    const live = entry.callers.find((c) => c.outcome === 'pending')!;
    this.started.push(live.id);
    this.runningTask = { op: entry.op, subject: entry.subject };
  }

  private admit(entry: MEntry, id: number, timeout: number): void {
    const c: MCaller = { id, deadline: this.now + timeout, seq: this.seq++, outcome: 'pending' };
    this.outcomes.set(id, 'pending');
    entry.callers.push(c);
  }

  submit(id: number, op: OccupancyOperation, subject: string, timeout: number): void {
    if (this.closed) {
      this.outcomes.set(id, 'rejected');
      this.failedBeforeStart.add(id);
      return;
    }
    const matches = (e: MEntry | undefined) => !!e && e.op === op && e.subject === subject;
    if (!this.running) {
      const e: MEntry = { op, subject, callers: [], started: false };
      this.admit(e, id, timeout);
      this.start(e);
    } else if (matches(this.pending)) {
      this.admit(this.pending!, id, timeout);
    } else if (matches(this.running)) {
      this.failPending();
      this.admit(this.running, id, timeout);
    } else {
      this.failPending();
      const e: MEntry = { op, subject, callers: [], started: false };
      this.pending = e;
      this.admit(e, id, timeout);
    }
  }

  close(): void {
    this.closed = true;
    this.failPending();
  }

  finish(ok: boolean): void {
    const entry = this.running;
    if (!entry) return;
    if (ok && this.runningTask) {
      const { op, subject } = this.runningTask;
      this.mountSet = op === 'mount' ? [subject] : this.mountSet.filter((s) => s !== subject);
    }
    this.running = undefined;
    this.settle(entry, ok);
    if (this.pending) {
      const promoted = this.pending;
      this.pending = undefined;
      this.start(promoted);
    }
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due: Array<{ entry: MEntry; caller: MCaller }> = [];
      for (const entry of [this.running, this.pending]) {
        for (const caller of entry?.callers ?? []) {
          if (caller.outcome === 'pending' && caller.deadline <= target) due.push({ entry: entry!, caller });
        }
      }
      if (due.length === 0) break;
      due.sort((a, b) => a.caller.deadline - b.caller.deadline || a.caller.seq - b.caller.seq);
      const { entry, caller } = due[0];
      // A timer of a started entry's caller leaves the queue alone.
      if (entry.started) {
        // Mark as "timer consumed" so it is not picked again.
        caller.deadline = Number.POSITIVE_INFINITY;
        continue;
      }
      entry.callers = entry.callers.filter((c) => c !== caller);
      caller.outcome = 'rejected';
      this.outcomes.set(caller.id, 'rejected');
      this.failedBeforeStart.add(caller.id);
      if (entry.callers.length === 0 && this.pending === entry) this.pending = undefined;
    }
    this.now = target;
  }

  view() {
    const read = (e: MEntry | undefined) => (e ? { operation: e.op, subject: e.subject } : undefined);
    return { running: read(this.running), pending: read(this.pending) };
  }
}

// ─── Harness over the real coordinator ──────────────────────────────────────

function createDeferred(): { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void } {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

class Harness {
  readonly queue = new DomainOccupancyCoordinator('d');
  readonly model = new Model();
  readonly outcomes = new Map<number, Outcome>();
  readonly started: number[] = [];
  readonly startedWhileSettled: number[] = [];
  mountSet: string[] = [];
  private nextId = 0;
  private gate: ReturnType<typeof createDeferred> | undefined;
  private concurrentTasks = 0;
  maxConcurrentTasks = 0;
  submitted = 0;

  async apply(step: Step): Promise<void> {
    switch (step.k) {
      case 'submit': {
        const id = this.nextId++;
        this.submitted++;
        const before = this.queue.readEntriesAfterPlacing(step.op, step.subject);
        this.outcomes.set(id, 'pending');
        this.queue
          .submit(step.op, step.subject, step.timeout, () => this.task(id, step.op, step.subject))
          .then(
            () => this.outcomes.set(id, 'resolved'),
            () => this.outcomes.set(id, 'rejected')
          );
        this.model.submit(id, step.op, step.subject, step.timeout);
        // The prediction read before placing must equal the queue after placing.
        expect(this.queue.readEntriesAfterPlacing(step.op, step.subject)).toEqual(this.queue.readEntries());
        expect(before).toEqual(this.model.view());
        break;
      }
      case 'finish': {
        const gate = this.gate;
        if (gate) {
          this.gate = undefined;
          if (step.ok) gate.resolve();
          else gate.reject(new Error('task failed'));
        }
        this.model.finish(step.ok && !!gate);
        // A finish with no task in flight changes nothing in the model.
        break;
      }
      case 'advance':
        this.model.advance(step.ms);
        await vi.advanceTimersByTimeAsync(step.ms);
        break;
      case 'close':
        this.queue.close('closed.');
        this.model.close();
        break;
      case 'reopen':
        this.queue.reopen();
        this.model.closed = false;
        break;
    }
    await vi.advanceTimersByTimeAsync(0);
  }

  private task(id: number, op: OccupancyOperation, subject: string): Promise<void> {
    if (this.outcomes.get(id) !== 'pending') this.startedWhileSettled.push(id);
    this.started.push(id);
    this.concurrentTasks++;
    this.maxConcurrentTasks = Math.max(this.maxConcurrentTasks, this.concurrentTasks);
    const gate = createDeferred();
    this.gate = gate;
    return gate.promise.then(
      () => {
        this.concurrentTasks--;
        this.mountSet = op === 'mount' ? [subject] : this.mountSet.filter((s) => s !== subject);
      },
      (e) => { this.concurrentTasks--; throw e; }
    );
  }

  /** Whether the running task is the one the model says is running, with the queue still holding it. */
  checkAgreement(): void {
    expect(this.queue.readEntries()).toEqual(this.model.view());
    expect(this.started).toEqual(this.model.started);
    expect(Object.fromEntries(this.outcomes)).toEqual(Object.fromEntries(this.model.outcomes));
    expect(this.mountSet).toEqual(this.model.mountSet);
    expect(this.maxConcurrentTasks).toBeLessThanOrEqual(1);
    // The running entry is never removed while its task is unfinished.
    if (this.gate) expect(this.queue.readEntries().running).toBeDefined();
    expect(this.mountSet.length).toBeLessThanOrEqual(1);
    expect(this.startedWhileSettled).toEqual([]);
  }

  /** Drains: finish everything that runs, then let every timer fire. */
  async drain(ok = true): Promise<void> {
    for (let i = 0; i < 20 && !this.queue.isEmpty(); i++) {
      await this.apply({ k: 'finish', ok });
      await this.apply({ k: 'advance', ms: 1 });
    }
    await this.apply({ k: 'advance', ms: 1000 });
  }
}

describe('DomainOccupancyCoordinator properties', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('agrees with the reference model after every step of any interleaving, and every caller settles exactly once', async () => {
    // inst-me-queue-place, inst-me-queue-pending-timeout, inst-me-queue-running-never-interrupted,
    // inst-me-queue-complete-running, inst-me-queue-evaluate-at-turn, inst-me-queue-domain-unregister
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { maxLength: 40 }), async (steps) => {
        vi.clearAllTimers();
        const h = new Harness();
        for (const step of steps) {
          await h.apply(step);
          h.checkAgreement();
        }
        await h.drain();
        h.checkAgreement();
        // Quiescence: nothing queued, every submitted caller settled.
        expect(h.queue.isEmpty()).toBe(true);
        expect([...h.outcomes.values()].every((o) => o !== 'pending')).toBe(true);
        expect(h.outcomes.size).toBe(h.submitted);
      }),
      { numRuns: 150 }
    );
  });

  it('with no timer, close, or failure, the final occupancy reflects the latest accepted request (latest wins)', async () => {
    // inst-me-queue-replace-pending, inst-me-queue-join-pending, inst-me-queue-join-running (ADR-0009 latest-wins)
    const requestsOnly = fc.oneof(
      { weight: 5, arbitrary: submitArb.map((s) => ({ ...s, timeout: 1_000_000 }) as Step) },
      { weight: 3, arbitrary: fc.constant<Step>({ k: 'finish', ok: true }) }
    );
    await fc.assert(
      fc.asyncProperty(fc.array(requestsOnly, { minLength: 1, maxLength: 40 }), async (steps) => {
        vi.clearAllTimers();
        const h = new Harness();
        let latest: { op: OccupancyOperation; subject: string } | undefined;
        for (const step of steps) {
          await h.apply(step);
          if (step.k === 'submit') latest = { op: step.op, subject: step.subject };
        }
        await h.drain();
        if (!latest) return;
        if (latest.op === 'mount') expect(h.mountSet).toEqual([latest.subject]);
        else expect(h.mountSet).not.toContain(latest.subject);
        expect(h.mountSet.length).toBeLessThanOrEqual(1);
      }),
      { numRuns: 150 }
    );
  });
});
