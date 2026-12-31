import { REENTRANT_ROUND_LIMIT, reportRoutingDefect } from '../diagnostics.js';
import { RoutingError } from '../errors.js';
import type { HistoryNotification, HistorySubscriber, ReleaseFunction } from '../types/index.js';

// @cpt-algo:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2

/**
 * A single `subscribe` registration. Its own identity (not the callback's)
 * is what a round's liveness check and the returned release function key
 * off — FEATURE §3, step 1: "return an unsubscribe function closed over
 * that registry entry," so two `subscribe` calls with the identical
 * callback reference remain two independent, independently releasable
 * registrations.
 */
interface SubscriberToken {
  readonly callback: HistorySubscriber;
}

type NavigationKind = HistoryNotification['kind'];

/**
 * The one kind that sums up two navigations a callback is told about in a
 * single notification (FEATURE §1.5, "Combined kind"): `history` if either
 * was a history move, otherwise `push` if either added an entry, otherwise
 * `replace`. A back or forward step therefore survives any redirect made
 * while handling it, and an added entry survives a later replace of it.
 */
function combineKinds(earlier: NavigationKind, later: NavigationKind): NavigationKind {
  if (earlier === 'history' || later === 'history') {
    return 'history';
  }
  if (earlier === 'push' || later === 'push') {
    return 'push';
  }
  return 'replace';
}

/**
 * The fan-out registry and round-dispatch machinery shared by both dispatch
 * triggers in FEATURE §3 (the underlying browser subscription, and this
 * instance's own `push`/`replace` calls) — kept as its own class so
 * `navigation-history.ts` composes it rather than re-implementing the
 * snapshot/liveness/reentrancy rules inline.
 */
export class FanOutDispatcher {
  private readonly live = new Set<SubscriberToken>();
  private dispatching = false;
  /**
   * The one deferred round still waiting to run, if any. A single slot, not
   * a queue: when a second navigation arrives before the first deferred
   * round has run, the first one's notification is already older than
   * `location`, so the newer one replaces it (step 4.4.2).
   */
  private pending: HistoryNotification | undefined;
  /**
   * For each callback a round stopped before reaching (step 4.2.1), the kind
   * of what it missed. Its next notification carries that kind combined with
   * its own (step 4.2.2.1), so a back or forward step is never hidden from a
   * callback by a redirect another callback made while handling it.
   */
  private readonly missed = new Map<SubscriberToken, NavigationKind>();

  // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-add-subscriber
  subscribe(callback: HistorySubscriber): ReleaseFunction {
    const token: SubscriberToken = { callback };
    this.live.add(token);
    // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-add-subscriber
    // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-when-unsubscribe
    return () => {
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-remove-subscriber
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-unsubscribe-mid-round
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-unsubscribe-mid-round-safe
      // Removing the token from `live` immediately is what makes this safe to
      // call mid-round: the round in progress iterates the snapshot it
      // already took (step 4.1), and the still-live check below (inst-if-
      // still-live) is what turns this removal into a skip for a slot the
      // round has not reached yet — an invocation already completed earlier
      // in this same round is never undone by this delete.
      this.live.delete(token);
      this.missed.delete(token);
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-unsubscribe-mid-round-safe
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-unsubscribe-mid-round
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-remove-subscriber
    };
    // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-when-unsubscribe
  }

  /**
   * Dispatches one round for `notification`. A round triggered while another
   * is already in progress — a subscriber that navigates from inside its own
   * callback — is deferred to run after the in-progress round stops, never
   * folded into it (step 4.4, reentrant navigation). The newest navigation
   * wins (#805): the round in progress stops at its next slot (step 4.2.1),
   * and a deferred round that has not run yet is replaced by a newer one
   * (step 4.4.2), so no subscriber is handed a location older than
   * `location`. A callback a cut round left out gets the kind it missed
   * combined into its next notification's (step 4.2.2.1), so a back step a
   * redirect cut short still reaches it as `history`. Deferral is bounded: a
   * subscriber that queues a fresh round from every round it receives is a
   * feedback loop, not a cascade, and the drain below stops and throws rather
   * than serving it forever (step 4.4.3).
   */
  dispatch(notification: HistoryNotification): void {
    if (this.dispatching) {
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-reentrant-navigation
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-reentrant-new-round
      // Deferring rather than recursing into `runRound` is what keeps this
      // navigation's own dispatch a later, separate round instead of folding
      // it into the round already in progress.
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-reentrant-newest-wins
      // Overwriting, not appending: a round deferred earlier and not yet run
      // carries a location this navigation has already replaced, so running
      // it would hand every subscriber a stale notification. No one received
      // the replaced round, so its kind lives on in the combined kind of the
      // round that replaces it.
      this.pending =
        this.pending === undefined
          ? notification
          : { location: notification.location, kind: combineKinds(this.pending.kind, notification.kind) };
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-reentrant-newest-wins
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-reentrant-new-round
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-reentrant-navigation
      return;
    }

    this.dispatching = true;
    try {
      this.runRound(notification);
      // A round dispatched while this one was running queued itself above
      // instead of interleaving; drain it now as its own, later round.
      let drained = 0;
      while (this.pending !== undefined) {
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-reentrant-round-limit
        // Checked before running the round rather than after, so the bound
        // counts rounds actually run and the breach costs no further
        // subscriber invocation. The queue is abandoned first and the throw
        // raised second: a subscriber feeding this loop has by now queued
        // work that is, by the fact of the breach, no longer trustworthy,
        // and leaving it behind would hand the very next legitimate
        // navigation a queue already primed to breach again.
        if (drained >= REENTRANT_ROUND_LIMIT) {
          this.pending = undefined;
          this.missed.clear();
          throw RoutingError.reentrantRoundLimitExceeded(
            'navigation fan-out dispatch',
            REENTRANT_ROUND_LIMIT,
          );
        }
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-reentrant-round-limit
        drained += 1;
        const next = this.pending;
        this.pending = undefined;
        this.runRound(next);
      }
    } finally {
      // A deferred round left behind by an unexpected throw would stop the
      // next top-level round at its first slot (step 4.2.1), so it goes too.
      this.pending = undefined;
      this.missed.clear();
      this.dispatching = false;
    }
  }

  // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-dispatch-round
  private runRound(notification: HistoryNotification): void {
    // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-snapshot-subscribers
    const snapshot = Array.from(this.live);
    // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-snapshot-subscribers

    // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-foreach-subscriber
    for (let slot = 0; slot < snapshot.length; slot += 1) {
      const token = snapshot[slot];
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-round-superseded
      // A deferred round is waiting only if a callback earlier in this round
      // navigated. From then on this round's `notification` is older than
      // `location`, so the slots it has not reached yet are left to the newer
      // round, which reaches every subscriber with the current location
      // (#805).
      if (this.pending !== undefined) {
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-owe-missed-kind
        // The callbacks left out still owe this round's kind: the router
        // acts on a `history` step, and the redirect that cut the round
        // short must not hide that step from it.
        for (const skipped of snapshot.slice(slot)) {
          if (this.live.has(skipped)) {
            const owed = this.missed.get(skipped);
            this.missed.set(skipped, owed === undefined ? notification.kind : combineKinds(owed, notification.kind));
          }
        }
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-owe-missed-kind
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-stop-superseded-round
        break;
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-stop-superseded-round
      }
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-round-superseded
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-still-live
      // Marker wraps the liveness test itself — not only what happens once
      // it passes.
      if (!this.live.has(token)) {
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-else-unsubscribed-before-turn
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-skip-unsubscribed-slot
        continue; // unsubscribed after the snapshot, before this slot — skip without invoking
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-skip-unsubscribed-slot
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-else-unsubscribed-before-turn
      }
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-deliver-missed-kind
      // A callback a cut round left out gets this round's location with the
      // kind combined from what it missed; every other callback gets this
      // round's notification unchanged.
      let delivered = notification;
      const owed = this.missed.get(token);
      if (owed !== undefined) {
        this.missed.delete(token);
        const kind = combineKinds(owed, notification.kind);
        if (kind !== notification.kind) {
          delivered = { location: notification.location, kind };
        }
      }
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-deliver-missed-kind
      // A subscriber's own thrown error is isolated by this whole
      // `try`/`catch` — not re-throwing it is what stops it from
      // propagating past this one callback's own invocation and out of
      // `runRound`, so it never stops delivery to the remaining callbacks in
      // this same snapshot. `inst-isolate-error` wraps the full statement
      // (not the `catch` body alone) since the kit's marker rule
      // requires a marked block to wrap non-empty code.
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-catch-subscriber-error
      // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-isolate-error
      try {
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-invoke-subscriber
        token.callback(delivered);
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-invoke-subscriber
      } catch (error) {
        // @cpt-begin:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-report-subscriber-error
        // Isolation is what this round owes the remaining subscribers;
        // silence is not. A subscriber that throws on every navigation used
        // to be indistinguishable from one quietly doing its job — the
        // failure never propagated and nothing else recorded it, so the
        // only visible symptom was whatever that subscriber was supposed to
        // have updated never updating.
        reportRoutingDefect('a navigation subscriber threw during a fan-out round', error);
        // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-report-subscriber-error
      }
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-isolate-error
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-catch-subscriber-error
      // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-if-still-live
    }
    // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-foreach-subscriber
  }
  // @cpt-end:cpt-frontx-algo-routing-navigation-substrate-fanout-dispatch:p2:inst-dispatch-round
}
