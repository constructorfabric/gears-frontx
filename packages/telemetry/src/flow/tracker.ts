// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-client-factory:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-records:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-attempt:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-timing:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-validation:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-guards:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-reset-ends-attempt:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-no-abandonment:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-reporter-tracker:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-reporter-size:p1

// The one flow tracker both entries use: its state, its guards and the data of each event. It
// imports nothing from the client, so the reporter bundles it alone; the client adds its value
// checks and its logging through the check part. Written for size: every call runs through one
// function keyed by the call's index into FLOW_EVENT_NAMES.
import { FLOW_EVENT_NAMES } from './names';

/** A flow: a stable flow identity and its ordered step identities. A form is a flow of one step. */
// @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-declare
export type TelemetryFlowDeclaration = {
  flowId: string;
  steps: readonly string[];
};
// @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-declare

/**
 * Observes one declared flow and records its eight `frontx.flow_*` events. Every call returns
 * `undefined` and never throws; a call out of order records nothing.
 */
export type TelemetryFlowTracker = {
  /** Opens an attempt on the first step; an attempt that was open ends with no record. */
  start(): undefined;
  /** The application shows this declared step; it becomes the current step. */
  stepViewed(stepId: string): undefined;
  /** A field of the current step failed a check, by field identity and failure kind only. */
  validationFailed(fieldId: string, failureKind: string): undefined;
  stepFailed(): undefined;
  /** Carries the time since the current step was viewed, or since start. */
  stepCompleted(): undefined;
  /** Names the step the user left; the next `stepViewed` sets the step shown. */
  stepWentBack(): undefined;
  /** Carries the time since start, and closes the attempt. */
  complete(): undefined;
  /** The user's explicit cancel; closes the attempt. */
  cancel(): undefined;
};

/** Where a record goes: the client's record path in the shell, the reporter's buffer in a microfrontend. */
export type FlowSink = (name: string, data: Record<string, unknown>) => unknown;

/**
 * The client's check-and-log part; the reporter supplies none. The keys are short because the
 * reporter bundle carries them.
 */
export type FlowCheck = {
  /** Checks the values of `validationFailed`; logs and returns true when either is refused. */
  v: (fieldId: unknown, failureKind: unknown) => boolean;
  /** Logs a refused call, by its index, for its state (reason 0) or for an undeclared step (reason 1). */
  r: (call: number, reason: number) => void;
  /** Logs a failure inside the package. */
  f: (error: unknown) => void;
};

/**
 * Reads the generation: in the shell, the consent gate's, which a reset or a denial the client
 * applies changes. An attempt opened under another generation has ended.
 */
export type FlowGeneration = () => number | undefined;

/**
 * Builds a tracker over `sink`. The declaration is read once; a tracker whose declaration is
 * missing, cannot be read or has no step is inert: its calls record nothing and log nothing.
 */
export function createFlowTracker(
  sink: FlowSink,
  declaration?: unknown,
  check?: FlowCheck,
  generation?: FlowGeneration,
): TelemetryFlowTracker {
  let flowId: unknown;
  let steps: unknown[] | undefined;
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-try
  try {
    flowId = (declaration as TelemetryFlowDeclaration).flowId;
    const given: unknown = (declaration as TelemetryFlowDeclaration).steps;
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-check-steps
    if (Array.isArray(given) && given.length > 0) {
      steps = given.slice();
    }
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-check-steps
  } catch {
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-catch
    // Discarded: `steps` stays unset, so the tracker is inert.
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-catch
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-reporter-tracker:p1:inst-rk-try

  // The attempt, in memory only.
  // @cpt-state:cpt-frontx-telemetry-state-flow-events-tracker:p1
  /** The open attempt's identity, never empty: undefined before the first start and after complete or cancel. */
  let attemptId: string | undefined;
  // Set by every start before any call reads them: a call with no open attempt is refused first.
  let current: number;
  let sequence: number;
  let attemptStart: number;
  let stepStart: number;
  /** The generation the attempt took at start; undefined without a read of the generation. */
  let taken: number | undefined;

  // `op` is the call's index into FLOW_EVENT_NAMES. Arguments past a call's parameters are ignored.
  // @cpt-algo:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1
  // @cpt-algo:cpt-frontx-telemetry-algo-flow-events-event-data:p1
  const call =
    (op: number) =>
    (a?: unknown, b?: unknown): undefined => {
      // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-try
      try {
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-inert
        if (!steps) {
          return undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-inert
        // Before the call takes a number and before any clock read: an attempt opened under another
        // generation ends with no record, so the steps below see none open.
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-reset-ended
        // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-reset
        if (attemptId && generation?.() !== taken) {
          attemptId = undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-reset
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-reset-ended
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-start
        if (op === 0) {
          // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-make-attempt
          const id = crypto.randomUUID();
          const now = performance.now();
          // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-make-attempt
          // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-open
          // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-start
          // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-restart
          // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-reopen
          attemptId = id;
          taken = generation?.();
          current = 0;
          attemptStart = stepStart = now;
          sequence = 0;
          // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-reopen
          // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-restart
          // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-start
          // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-open
          // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-start
          // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-refuse-closed
        } else if (!attemptId) {
          // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-refuse-unstarted
          // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-refuse-closed
          check?.r(op, 0);
          return undefined;
          // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-refuse-closed
          // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-refuse-unstarted
          // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-refuse-closed
          // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-step-viewed
        } else if (op === 1) {
          // Compared exactly; a duplicated identity resolves to its first position.
          const index = steps.indexOf(a);
          // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-refuse-unknown-step
          if (index < 0) {
            check?.r(op, 1);
            return undefined;
          }
          // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-refuse-unknown-step
          // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-set-step
          // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-step
          stepStart = performance.now();
          current = index;
          // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-step
          // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-set-step
        }
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-step-viewed
        // Taken before the value check, so the shell and the reporter number the same calls alike.
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-number
        sequence += 1;
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-number
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-check-validation
        if (op === 2 && check?.v(a, b)) {
          return undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-check-validation
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-build
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-common
        const data: Record<string, unknown> = {
          flow_id: flowId,
          step_id: steps[current],
          step_position: current + 1,
          step_count: steps.length,
          attempt_id: attemptId,
          sequence_number: sequence,
        };
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-common
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-step-duration
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-flow-duration
        if (op === 4 || op === 6) {
          data.duration_ms = Math.round(performance.now() - (op === 4 ? stepStart : attemptStart));
        }
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-flow-duration
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-step-duration
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-validation
        if (op === 2) {
          data.field_id = a;
          data.failure_kind = b;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-validation
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-build
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-close
        // @cpt-begin:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-close
        if (op > 5) {
          attemptId = undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-state-flow-events-tracker:p1:inst-fst-close
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-close
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-write
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-name
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-return
        sink(FLOW_EVENT_NAMES[op], data);
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-return
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-event-data:p1:inst-ed-name
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-write
      } catch (error) {
        // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-catch
        check?.f(error);
        // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-catch
      }
      // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-try
      // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-return
      return undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-flow-events-tracker-call:p1:inst-tc-return
    };

  // @cpt-flow:cpt-frontx-telemetry-flow-flow-events-leave:p1
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-leave:p1:inst-lv-leave
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-leave:p1:inst-lv-nothing
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-leave:p1:inst-lv-return
  // The tracker returns its calls and installs no listener on `window` or `document`: a page that
  // closes, hides, unloads or reloads calls nothing here, so nothing is recorded, and the open
  // attempt stays in memory until the next start or until the page goes away.
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-leave:p1:inst-lv-return
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-leave:p1:inst-lv-nothing
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-leave:p1:inst-lv-leave

  // The same calls in the shell and in a microfrontend; only the sink and the check part differ.
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-run
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-return
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-call
  // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-return
  return {
    // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-start
    start: call(0),
    stepViewed: call(1),
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-start
    // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-step-calls
    validationFailed: call(2),
    stepFailed: call(3),
    stepCompleted: call(4),
    stepWentBack: call(5),
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-step-calls
    // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-close
    complete: call(6),
    cancel: call(7),
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-close
  };
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-return
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-call
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-return
  // @cpt-end:cpt-frontx-telemetry-flow-flow-events-shell:p1:inst-fs-run
}
