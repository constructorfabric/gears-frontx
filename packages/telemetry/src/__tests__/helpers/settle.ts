// Grants every pending lock request and delivers every pending `MessageChannel` message, until
// neither has anything pending. A grant runs the lock callback, releases the lock and then runs the
// continuation of the request (see webLocks.ts), so the steps after a lock belong to its grant
// step and run with the lock released. Tab messages stay explicit test steps.
import { currentMessageChannel } from './messageChannel';
import { currentWebLocks } from './webLocks';

export function settle(): void {
  for (let rounds = 0; ; rounds += 1) {
    if (rounds >= 10000) {
      throw new Error('settle: locks and messages were still pending after 10000 rounds');
    }
    const locks = currentWebLocks();
    const messages = currentMessageChannel();
    const lockWork = locks !== undefined && locks.pending() > 0 && locks.grantNext();
    const messageWork = messages !== undefined && messages.pending() > 0 && messages.deliverNext();
    if (!lockWork && !messageWork) {
      return;
    }
  }
}

/** Delivers every pending `MessageChannel` message and grants no lock, for tests that grant locks as events. */
export function settleMessages(): void {
  for (let rounds = 0; ; rounds += 1) {
    if (rounds >= 10000) {
      throw new Error('settleMessages: messages were still pending after 10000 rounds');
    }
    const messages = currentMessageChannel();
    if (messages === undefined || messages.pending() === 0 || !messages.deliverNext()) {
      return;
    }
  }
}
