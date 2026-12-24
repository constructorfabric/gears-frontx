// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-records:p1

// The eight flow event names. Holds no validation code, so the reporter bundles only these strings.
// The order is the tracker's call order: start, stepViewed, validationFailed, stepFailed,
// stepCompleted, stepWentBack, complete, cancel. One array of literals, not eight constants, keeps
// the reporter bundle smaller.
export const FLOW_EVENT_NAMES = [
  'frontx.flow_started',
  'frontx.flow_step_viewed',
  'frontx.flow_step_validation_failed',
  'frontx.flow_step_failed',
  'frontx.flow_step_completed',
  'frontx.flow_step_went_back',
  'frontx.flow_completed',
  'frontx.flow_discarded',
] as const;

/** The most steps a declaration may hold in the shell, and a step count the receiver accepts. */
export const MAX_FLOW_STEPS = 50;
