// @cpt-state:cpt-frontx-telemetry-state-consent-gate-release:p1

// The release state machine of the consent gate: idle, scheduled or running, and the
// `MessageChannel` a portion is posted on, or a timer of 0 ms where `MessageChannel` is missing. At
// most one portion is scheduled or running. The body of a portion and the conditions that decide
// whether one runs stay with the gate, which this module calls through `run`.

export type ReleaseState = 'idle' | 'scheduled' | 'running';

/** What a portion tells the machine: schedule the next portion, or end the release. */
export type PortionResult = 'more' | 'done';

export type Release = {
  /** Opens the channel a portion is posted on; does nothing when it is open or closed for good. */
  open: () => void;
  /** Idle to scheduled: posts a message, so the portion runs in a later browser task. */
  schedule: () => void;
  /** Scheduled to idle: the posted message, when it arrives, runs nothing. */
  cancel: () => void;
  /** Cancels a scheduled portion and closes the channel for good. */
  close: () => void;
  state: () => ReleaseState;
};

export function createRelease(params: { run: () => PortionResult }): Release {
  let state: ReleaseState = 'idle';
  let channel: MessageChannel | undefined;
  let closed = false;
  // Each post carries its own ticket; a message that arrives with an older one is a cancelled portion.
  let ticket = 0;

  // Posts the portion's message; without `MessageChannel`, a timer of 0 ms runs it in a later task instead.
  const post = (): void => {
    open();
    if (closed) {
      state = 'idle';
      return;
    }
    ticket += 1;
    if (channel === undefined) {
      const posted = ticket;
      setTimeout(() => arrive(posted), 0);
      return;
    }
    channel.port2.postMessage(ticket);
  };

  const arrive = (message: unknown): void => {
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-cancel
    if (state !== 'scheduled' || message !== ticket) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-cancel
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-run
    state = 'running';
    const result = params.run();
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-run
    if (closed) {
      return;
    }
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-next
    if (result === 'more') {
      state = 'scheduled';
      post();
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-next
    // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-end
    state = 'idle';
    // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-end
  };

  function open(): void {
    if (channel !== undefined || closed || typeof MessageChannel === 'undefined') {
      return;
    }
    channel = new MessageChannel();
    channel.port1.onmessage = (event: MessageEvent) => arrive(event.data);
  }

  return {
    open,
    schedule: () => {
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-running
      if (state !== 'idle' || closed) {
        return;
      }
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-check-running
      // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-schedule
      // @cpt-begin:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-schedule
      state = 'scheduled';
      post();
      // @cpt-end:cpt-frontx-telemetry-algo-consent-gate-release:p1:inst-rel-schedule
      // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-schedule
    },
    cancel: () => {
      if (state === 'scheduled') {
        state = 'idle';
        ticket += 1;
      }
    },
    close: () => {
      // @cpt-begin:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-destroy
      closed = true;
      state = 'idle';
      ticket += 1;
      if (channel !== undefined) {
        channel.port1.onmessage = null;
        channel.port1.close();
        channel = undefined;
      }
      // @cpt-end:cpt-frontx-telemetry-state-consent-gate-release:p1:inst-rs-destroy
    },
    state: () => state,
  };
}
