// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-allowance:p1

// A count of the error events let through in the last 60 seconds. The client makes two, one for the
// shell's own error events and one for error entries from microfrontends, so neither can use up
// the other.

export const ERROR_WINDOW_MS = 60_000;
export const MAX_ERRORS_PER_KIND = 10;
export const MAX_ERRORS_TOTAL = 30;

export type ErrorAllowance = {
  /** Counts the event and returns `true` when it is let through; a dropped event is not counted. */
  allow: (kind: string) => boolean;
};

// The monotonic clock, read on each call so a wall-clock change neither shortens nor lengthens a
// window.
function now(): number {
  return performance.now();
}

// @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1
export function createErrorAllowance(): ErrorAllowance {
  // Oldest first; never more than MAX_ERRORS_TOTAL items, so `counts` never holds more keys.
  const times: number[] = [];
  const kinds: string[] = [];
  const counts = new Map<string, number>();

  return { allow };

  function allow(kind: string): boolean {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-now
    const current = now();
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-now
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-each-expired
    while (times.length > 0 && current - times[0] >= ERROR_WINDOW_MS) {
      // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-expire
      times.shift();
      const expired = kinds.shift() as string;
      const left = (counts.get(expired) ?? 1) - 1;
      if (left === 0) {
        counts.delete(expired);
      } else {
        counts.set(expired, left);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-expire
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-each-expired
    const count = counts.get(kind) ?? 0;
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-check-kind
    if (count >= MAX_ERRORS_PER_KIND) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-check-kind
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-check-total
    if (times.length >= MAX_ERRORS_TOTAL) {
      return false;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-check-total
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-add
    times.push(current);
    kinds.push(kind);
    counts.set(kind, count + 1);
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-add
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-return
    return true;
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-error-allowance:p1:inst-ea-return
  }
}
