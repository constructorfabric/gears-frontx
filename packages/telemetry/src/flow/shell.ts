// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-client-factory:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-declaration:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-validation:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-guards:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-reset-ends-attempt:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-record-path:p1

// The client's side of the flow tracker: the declaration check, the value checks of
// `validationFailed` and the logging of every refusal. Logged messages name the call and the
// reason only: a value that fails could be entered text.
import type { TelemetryLoggerService } from '../utils/logger';
import { isValidName } from '../interaction/names';
import { MAX_FLOW_STEPS } from './names';
import {
  createFlowTracker,
  type FlowCheck,
  type FlowGeneration,
  type FlowSink,
  type TelemetryFlowTracker,
} from './tracker';

export type ShellFlowDeps = {
  logger: Pick<TelemetryLoggerService, 'logError'>;
  /** The events manager's record path, as a call from a surface this design adds. */
  record: FlowSink;
  /** The consent gate's generation, which a reset or a denial the client applies changes. */
  generation: FlowGeneration;
};

// Indexed as the tracker indexes its calls.
const CALL_NAMES = [
  'start',
  'stepViewed',
  'validationFailed',
  'stepFailed',
  'stepCompleted',
  'stepWentBack',
  'complete',
  'cancel',
];
const REFUSAL_REASONS = ['no attempt is open', 'the step is not declared'];

export type CheckedFlowDeclaration = { flowId: string; steps: string[] };

/** The declaration as checked, with a copy of its steps, or the reason it is refused. */
// @cpt-algo:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1
export function checkFlowDeclaration(value: unknown): CheckedFlowDeclaration | string {
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-object
  if (typeof value !== 'object' || value === null) {
    return 'the declaration is not an object';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-object
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-read
  const { flowId, steps } = value as { flowId?: unknown; steps?: unknown };
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-read
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-flow-id
  if (!isValidName(flowId)) {
    return 'the flow identity is not a valid name';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-flow-id
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-count
  if (!Array.isArray(steps)) {
    return 'the step list is empty, too long or not a list';
  }
  // Read once: a list whose length changes between reads is copied to the length checked here.
  const count: number = steps.length;
  if (!Number.isInteger(count) || count < 1 || count > MAX_FLOW_STEPS) {
    return 'the step list is empty, too long or not a list';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-count
  const copy: string[] = [];
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-each-step
  for (let i = 0; i < count; i += 1) {
    const step: unknown = steps[i];
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-step
    if (!isValidName(step)) {
      return 'a step identity is not a valid name';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-step
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-duplicate
    if (copy.includes(step)) {
      return 'a step identity is given twice';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-check-duplicate
    copy.push(step);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-each-step
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-return
  return { flowId, steps: copy };
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-declaration-check:p1:inst-dc-return
}

// @cpt-algo:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1
export function createShellFlowTracker(declaration: unknown, deps: ShellFlowDeps): TelemetryFlowTracker {
  const { logger, record, generation } = deps;
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-try
  try {
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-check
    const checked = checkFlowDeclaration(declaration);
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-check
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-refuse
    if (typeof checked === 'string') {
      logger.logError(`Telemetry: createFlowTracker refused the declaration, ${checked}.`);
      return createFlowTracker(record);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-refuse
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-inject
    const check: FlowCheck = {
      v: (fieldId, failureKind) => {
        const invalid = !isValidName(fieldId)
          ? 'the field identity'
          : !isValidName(failureKind)
            ? 'the failure kind'
            : undefined;
        if (invalid !== undefined) {
          logger.logError(`Telemetry: validationFailed refused, ${invalid} is not a valid name.`);
        }
        return invalid !== undefined;
      },
      r: (callIndex, reason) => {
        logger.logError(
          `Telemetry: ${CALL_NAMES[callIndex]} on a flow tracker refused, ${REFUSAL_REASONS[reason]}.`,
        );
      },
      f: (error) => {
        logger.logError('Telemetry: a flow tracker call failed inside the package.', error);
      },
    };
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-inject
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-build
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-return
    // The tracker reads the client's generation at `start()` and on every later call.
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-inject
    return createFlowTracker(record, checked, check, generation);
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-inject
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-return
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-build
  } catch (error) {
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-catch
    logger.logError('Telemetry: creating a flow tracker failed inside the package.', error);
    return createFlowTracker(record);
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-catch
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-shell-tracker:p1:inst-ss-try
}
