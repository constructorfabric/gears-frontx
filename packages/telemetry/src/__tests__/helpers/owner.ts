// The client a stand-in call belongs to, for tests that run several clients at once. A test sets
// the owner around a call of one client; the Web Locks stand-in tags each request with it and the
// `MessageChannel` stand-in tags each channel with it, so a later grant or delivery runs as that client.
let owner: unknown;

/** The owner set now, or undefined. */
export function currentOwner(): unknown {
  return owner;
}

/** Runs `run` with `next` as the owner and puts the previous owner back. */
export function withOwner<T>(next: unknown, run: () => T): T {
  const before = owner;
  owner = next;
  try {
    return run();
  } finally {
    owner = before;
  }
}
