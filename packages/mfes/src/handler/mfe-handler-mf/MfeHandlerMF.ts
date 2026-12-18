/**
 * Module Federation MFE Handler Implementation
 *
 * Achieves per-runtime isolation by blob-URL'ing the entire module dependency
 * chain for each load() call. Each screen/extension load gets fresh evaluations
 * of all code-split chunks and shared dependencies — no module instances are
 * shared between runtimes, with no exception. A dependency cycle admits no
 * order in which blob URLs could be minted (a blob URL is produced BY its
 * content, so a module's URL cannot exist before every dependency's URL
 * does), so a cyclic graph fails the load with a diagnostic naming the
 * chunks on the cycle rather than resolving any module from its origin URL.
 *
 * Manifest-based loading:
 * - baseUrl is manifest.metaData.publicPath resolved against document.baseURI
 * - expose chunk filename comes from manifest.exposes[K].module
 * - CSS paths come from manifest.exposes[K].css
 * - shared units come from the exposed module's fetch list, lists[K]
 * No bundler entry file is read.
 *
 * Bare specifier rewriting for shared deps:
 * - Shared deps are fetched as standalone ESM files named by the fetch list.
 * - Dependency order is derived from the fetched sources themselves; shared
 *   deps that import one another circularly admit no such order and fail the
 *   load with a diagnostic.
 * - Within expose chunks and their dependency chains, bare specifiers (e.g. from "react")
 *   are rewritten to the pre-built blob URLs for the corresponding shared dep.
 * - This gives per-load isolation without any MF 2.0 runtime involvement.
 *
 * @packageDocumentation
 */
// @cpt-dod:cpt-frontx-dod-mfe-loading-attempt-timeout:p1
// @cpt-dod:cpt-frontx-dod-mfe-loading-one-round-load:p1
// @cpt-dod:cpt-frontx-dod-mfe-loading-lazy-abi-isolation:p1
// @cpt-dod:cpt-frontx-dod-mfe-loading-content-identity:p1
// @cpt-dod:cpt-frontx-dod-mfe-isolation-unit-memo:p1
// @cpt-dod:cpt-frontx-dod-mfe-isolation-shared-dep-diagnostics:p1
// @cpt-dod:cpt-frontx-dod-mfe-isolation-handler-source-text-cache:p1
// @cpt-dod:cpt-frontx-dod-mfe-isolation-blob-core:p1
// @cpt-dod:cpt-frontx-dod-mfe-isolation-manifest-reference-resolution:p1
// @cpt-state:cpt-frontx-state-mfe-isolation-module-lifecycle:p1
// @cpt-state:cpt-frontx-state-mfe-loading-load-lifecycle:p1

import type { MfeEntryMF } from '../../types/mfe-entry-mf';
import type {
  MfManifest,
  MfManifestExpose,
} from '../../manifest/mf-manifest';
import { LazyLoaderRegistry } from '../../lazy-loader/LazyLoaderRegistry';
import { MfeHandler, MfeEntryLifecycle } from '../MfeHandler';
import { ChildMfeBridge } from '../ChildMfeBridge';
import {
  EvaluationLoadError,
  HttpStatusLoadError,
  InvalidResponseLoadError,
  LoadTimeoutError,
  ManifestDataLoadError,
  ManifestProvisionLoadError,
  MfeLoadError,
  NetworkLoadError,
  StylesheetLoadError,
} from '../../errors';
import type { ErrorsHandlingStrategy } from '../errors-handling/ErrorsHandlingStrategy';
import { MfeBridgeFactoryDefault } from '../../bridge/MfeBridgeFactoryDefault';
import { DynamicModuleOps } from './mf-dynamic-module-ops';
import { SharedDepSpecifierScan } from './mf-shared-dep-specifier-scan';
import { LruCache } from './LruCache';
import { RealmSharedDepTextCacheProvider, DEFAULT_SHARED_DEP_TEXT_CACHE_MAX_BYTES, type SharedDepTextCache } from './RealmSharedDepTextCacheProvider';
import { AttemptSourceTextLedger } from './AttemptSourceTextLedger';
import { SharedAssetUrlResolver } from './SharedAssetUrlResolver';
import { AssetBaseUrl } from './AssetBaseUrl';
import { ImportMetaUrlRewriter } from './ImportMetaUrlRewriter';
import { SourceSplice } from './SourceSplice';
import { DynamicImportScan, type StaticImportRecord } from '../../unit-format/dynamic-import-scan';
import { SharedDepListLoader, type SharedDepListContext } from './SharedDepListLoader';
import type { SharedDepFetchList } from '../../unit-format/fetch-list';
import type { ListDynamicImportRewrites } from './SharedDepListMinter';
import { SharedLazyTarget } from './SharedLazyTarget';
import { UnitDynamicImportRewriter } from './UnitDynamicImportRewriter';
import { LoadDiagnosticsAccumulator } from './LoadDiagnosticsAccumulator';

const RUNTIME_STYLE_ID_PREFIX = '__frontx-mfe-runtime-style-';

// Distinct from `RUNTIME_STYLE_ID_PREFIX` on purpose: the prefix-based
// cleanup selects injected links and styles by index, and the gate must not
// match that selection. The gate is removed through its own id and by the
// unmount cleanup.
const STYLESHEET_GATE_STYLE_ID = '__frontx-mfe-style-gate';

// A site-side guard with a 3000 ms bound was measured to give up while a
// slow stylesheet was still on its way (a stylesheet held 6 s left the
// screen unstyled for 2.4 to 3.2 s), and on a 1.6 Mbit/s link a screen's
// stylesheet took up to about 350 ms. 10000 ms sits well above any measured
// load and still bounds the wait. The gate always reveals on the bound: a
// screen shown without one stylesheet is better than a screen left hidden.
const STYLESHEET_GATE_TIMEOUT_MS = 10000;

// Five rules while the stylesheets are pending. `opacity` on the host
// keeps the content from painting and, unlike `visibility`, `display` or
// `inert`, leaves it focusable, so a focus set during mount is kept through
// the reveal; `transition: none` makes the hiding immediate on a host that
// declares an opacity transition. Four further rules hide what the shadow
// tree puts in the top layer, which the host's opacity does not reach: a
// modal dialog, an open popover, and the backdrop of each. Each further
// rule carries one selector, so a browser that does not know one selector
// still applies the others, and a fullscreen element is not hidden.
// `pointer-events: none` takes pointer input away and is inherited, so a
// descendant that itself declares `pointer-events: auto` stays a pointer
// target. Known limits while the gate is up: the hidden content is
// reachable by sequential keyboard navigation, a focused control takes
// keyboard input and activation, and the content stays available to
// assistive technology; top-layer content of a nested shadow root inside
// the microfrontend is not reached by the gate's rules; a modal dialog the
// microfrontend opens while the gate is up stays modal while unseen, so
// the rest of the document is inert until the reveal. When the embedding
// document sets the host to `display: contents`, the host has no box and
// the host rule's opacity does not hide ordinary shadow content; the
// inherited pointer guard still applies, and the rules for top-layer
// content still hide it. A declaration of
// the microfrontend's own that carries `!important` on the host or on a
// top-layer element, in a style that comes after the gate with equal or
// higher specificity, wins over the gate's declaration for that element.
// Nothing is written on the host element itself.
const STYLESHEET_GATE_SELECTORS = [
  ':host',
  'dialog:modal',
  ':popover-open',
  'dialog::backdrop',
  ':popover-open::backdrop',
];

const STYLESHEET_GATE_CSS = STYLESHEET_GATE_SELECTORS.map(
  (selector) =>
    `${selector} { opacity: 0 !important; pointer-events: none !important; transition: none !important; }`
).join(' ');

// The gate text of the reveal, the same five selectors each carrying only
// `transition: none !important;`. It exists between step 1 and step 3 of
// the reveal (see {@link StylesheetGateAttempt.reveal}): it returns the
// authored opacity while the gate still suppresses every transition, so
// removing the gate does not start an opacity transition.
const STYLESHEET_GATE_REVEAL_CSS = STYLESHEET_GATE_SELECTORS.map(
  (selector) => `${selector} { transition: none !important; }`
).join(' ');

/**
 * The pending gate attempt per container, shared by every `MfeHandlerMF`
 * instance of the realm: a handler is constructed by the host application
 * and a host can hold several of them, and a container can receive mounts
 * from more than one instance, so the gate belongs to the container and not
 * to the handler that opened it. A container holds at most one, and an
 * unmount or a later mount, from any instance, cancels and replaces it.
 */
const stylesheetGateAttempts = new WeakMap<
  Element | ShadowRoot,
  StylesheetGateAttempt
>();

/**
 * The links a wrapper created whose `load` or `error` event has fired, held
 * by the element itself and shared by every `MfeHandlerMF` instance of the
 * realm. Chromium attaches `link.sheet` before the sheet's `@import`s
 * arrive, so a link whose sheet is attached but unreadable, its own sheet
 * or one it imports, can still be loading, and an import the browser never
 * fetches, one whose `supports()` condition is false for example, keeps its
 * rule's `styleSheet` null for ever. Once a link's event has been seen it
 * counts as ready whatever its sheet's import tree shows, whoever created
 * it and whichever mount asks ({@link sheetReportsReady}).
 */
const reportedLinks = new WeakSet<HTMLLinkElement>();

/**
 * What one walk over a sheet's import tree found:
 *  - `pending`: an import rule anywhere in the tree is still without its
 *    own sheet;
 *  - `unreadable`: no such pending import, but a sheet in the tree, the
 *    walked one or one it imports at any depth, refuses its rules to a
 *    `cssRules` read, a cross-origin one;
 *  - `clear`: every sheet in the tree is readable and attached and holds
 *    no pending import.
 *
 * A pending import wins over an unreadable sheet: the walk keeps going
 * past an unreadable sheet's siblings and deeper imports, and only an
 * unreadable sheet with no pending import found anywhere yields
 * `unreadable`.
 */
type SheetImportScan = 'pending' | 'unreadable' | 'clear';

/**
 * Walk one sheet's import tree: every import rule of the sheet's own rule
 * list and, recursively, every import rule of every attached imported
 * sheet. Chromium attaches a sheet before it parses the file and tracks
 * loading separately, so a slow `@import` leaves `sheet` non-null while
 * the imported sheet is still on its way: the import rule's `styleSheet`
 * is null until that sheet arrives, and no rule of the imported file is
 * applied. A probe on Chromium measured such a page (the imported file
 * answered after 2 s): `link.sheet` non-null and the import rule's
 * `styleSheet` null at 54 ms after the append, the `load` event and the
 * applied rules only at 2051 ms.
 *
 * An unreadable sheet is a finding, not an end of the walk: reading
 * `cssRules` of a cross-origin sheet throws, and such a sheet can be
 * attached while its own imports are still arriving, so it proves nothing
 * either way and the walk answers `unreadable` unless a pending import
 * elsewhere in the tree wins. Whether that counts as ready for a link is
 * {@link sheetReportsReady}'s decision, which knows whether the link has
 * reported.
 *
 * The walk stops at the first rule of the list that carries declarations,
 * detected by `'style' in rule`: a style rule, `@font-face`, `@page` and
 * the like. CSS allows no `@import` after a rule that carries
 * declarations, so such a rule rules out every later import. Every other
 * rule that is not an import rule is skipped, not a stop: a `@layer`
 * statement rule, and any rule kind the code does not know - a future
 * at-rule that CSS allows before `@import`, for example - since an
 * unknown rule carries no declarations and proves nothing about whether
 * an import still follows. An `unreadable` finding accumulated before the
 * stop is kept and returned.
 */
function scanSheetImports(sheet: CSSStyleSheet): SheetImportScan {
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return 'unreadable';
  }
  let unreadable = false;
  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index];
    if (rule === null) {
      continue;
    }
    if ('styleSheet' in rule) {
      const imported = (rule as CSSImportRule).styleSheet;
      if (imported === null) {
        return 'pending';
      }
      switch (scanSheetImports(imported)) {
        case 'pending':
          return 'pending';
        case 'unreadable':
          unreadable = true;
          break;
        case 'clear':
          break;
      }
    } else if ('style' in rule) {
      // A rule that carries declarations (a style rule, `@font-face`,
      // `@page` and the like): CSS allows no `@import` after a rule that
      // carries declarations, so this one rules out every later import.
      break;
    } else {
      // A rule that is neither an import rule nor one that carries
      // declarations - a `@layer` statement rule, or a rule kind this
      // code does not know, a future at-rule that CSS allows before
      // `@import` for example - carries no declarations and proves
      // nothing about whether an import still follows: skipped, not a
      // stop.
      continue;
    }
  }
  return unreadable ? 'unreadable' : 'clear';
}

/**
 * Whether a link counts as ready. A link whose `load` or `error` event has
 * already been seen (`reportedLinks`) is ready without any scan of its
 * sheet: its event has fired, and `load` fires only after every import the
 * browser decided to fetch has arrived. An import the browser never
 * fetches, one whose `supports()` condition is false for example, keeps its
 * rule's `styleSheet` null for ever, also after the link has loaded, so
 * waiting on it would hold the gate until the bound on every later mount
 * that reuses the link for a stylesheet that is in fact fully applied.
 *
 * A link that has not reported yet, whether the asking attempt created it
 * or reuses it from an earlier mount, goes by one walk over the sheet's
 * import tree:
 *  - a pending import anywhere in the tree: not ready, the gate waits for
 *    the link's `load` or `error` event as for a link without a sheet;
 *  - an unreadable sheet anywhere in the tree, the link's own sheet or one
 *    it imports at any depth: the sheet proves nothing, since it can be
 *    attached while its imports are still arriving, so not ready either;
 *  - everything in the tree readable and attached: ready.
 */
function sheetReportsReady(link: HTMLLinkElement): boolean {
  if (link.sheet === null) {
    return false;
  }
  if (reportedLinks.has(link)) {
    return true;
  }
  return scanSheetImports(link.sheet) === 'clear';
}

/**
 * One presentation gate attempt for one mount into a shadow root.
 *
 * The gate is a single `<style>` element the wrapper inserts before it calls
 * the microfrontend's own `mount`; it holds the first paint until every
 * stylesheet link the wrapper injected has settled (loaded, failed or found
 * already applied) or the bound passes, and on a failed stylesheet or on
 * the bound the screen is shown without it. `opacity` on the host keeps the
 * content from painting and, unlike `visibility`, `display` or `inert`,
 * leaves it focusable, so a focus set during mount is kept through the
 * reveal; `transition: none` makes the hiding immediate on a host that
 * declares an opacity transition. Four further rules hide what the shadow
 * tree puts in the top layer, which the host's opacity does not reach: a
 * modal dialog, an open popover, and the backdrop of each. Each further
 * rule carries one selector, so a browser that does not know one selector
 * still applies the others, and a fullscreen element is not hidden.
 * `pointer-events: none` takes pointer input away and is inherited, so a
 * descendant that itself declares `pointer-events: auto` stays a pointer
 * target. The gate element alone carries the hiding: the host element gets
 * no attribute and no inline style, so after the reveal nothing of the gate
 * is left. A known limit: a modal dialog the microfrontend opens while the
 * gate is up stays modal while unseen, so the rest of the document is inert
 * until the reveal.
 *
 * Each mount is its own attempt. A later mount into the same container or
 * the unmount cancels the pending attempt: its listeners are removed, its
 * timer is cleared, its frame check is unscheduled and a late `load` or
 * `error` from it can never remove the gate of a newer attempt.
 */
// @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-reveal
class StylesheetGateAttempt {
  private readonly settled = new Set<HTMLLinkElement>();
  private readonly listeners = new AbortController();
  private readonly gate: HTMLStyleElement;
  private cancelled = false;
  private ended = false;
  private sealed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private frameHandle: number | undefined;
  private readonly failedUrls: string[] = [];
  private resolveWait!: () => void;
  private rejectWait!: (error: StylesheetLoadError) => void;

  /**
   * The wait for the stylesheets of the mount. It resolves when every
   * injected link has settled without a failure, or when the attempt is
   * cancelled, and rejects with one `StylesheetLoadError` naming every failed
   * URL, then every still pending one, when a link failed (after every link
   * has settled) or when the bound passed.
   * The gate stays up until {@link reveal} is called.
   */
  readonly wait: Promise<void>;

  constructor(
    private readonly shadowRoot: ShadowRoot,
    private readonly links: HTMLLinkElement[],
    private readonly entryTypeId: string
  ) {
    this.wait = new Promise<void>((resolve, reject) => {
      this.resolveWait = resolve;
      this.rejectWait = reject;
    });
    // A side branch keeps a rejection nobody consumed from surfacing as an
    // unhandled rejection; the consumer of `wait` still sees it.
    this.wait.catch(() => {});
    const gate = shadowRoot.ownerDocument.createElement('style');
    gate.id = STYLESHEET_GATE_STYLE_ID;
    gate.textContent = STYLESHEET_GATE_CSS;
    shadowRoot.appendChild(gate);
    this.gate = gate;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.cancelled || this.ended || this.settled.size >= this.links.length) {
        return;
      }
      this.endWait(this.collectFailure());
    }, STYLESHEET_GATE_TIMEOUT_MS);
  }

  /**
   * Register one injected link. Called before the link carries an `href` or
   * is appended, so no `load` or `error` event can be missed. A link whose
   * sheet is attached with nothing inside it still importing counts as
   * settled, and so does a link whose `load` or `error` event has already
   * been seen, whatever its sheet's import tree holds: both go by
   * `sheetReportsReady`. A link
   * that is not ready
   * at once, a reused one that has not reported yet included, gets this
   * attempt's `load` and `error` listeners, so its later event reaches this
   * attempt.
   */
  trackLink(link: HTMLLinkElement): void {
    if (this.cancelled || this.ended || this.settled.has(link)) {
      return;
    }
    if (sheetReportsReady(link)) {
      this.markSettled(link);
      return;
    }
    link.addEventListener(
      'load',
      () => this.markSettled(link),
      { signal: this.listeners.signal }
    );
    link.addEventListener(
      'error',
      () => {
        if (this.cancelled || this.ended || this.settled.has(link)) {
          return;
        }
        if (!this.failedUrls.includes(link.href)) {
          this.failedUrls.push(link.href);
        }
        this.markSettled(link);
      },
      { signal: this.listeners.signal }
    );
  }

  /** Close the injection; every link is registered, so the wait can end. */
  seal(): void {
    if (this.cancelled || this.ended) {
      return;
    }
    this.sealed = true;
    if (this.settled.size >= this.links.length) {
      this.endWait(this.collectFailure());
      return;
    }
    // The loop starts at the seal, not at the construction: before the seal
    // nothing can reveal the gate, so a frame scheduled during the
    // injection window could not change the outcome.
    this.startFrameLoop();
  }

  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-frame-check
  /**
   * Ask the host for the next animation frame, whose callback runs before
   * that frame is painted, so a reveal inside it still covers the frame.
   * A host without `requestAnimationFrame` keeps the behaviour the gate had
   * without the frame check: the load and error events and the timeout
   * bound carry the reveal alone.
   */
  private startFrameLoop(): void {
    if (this.frameHandle !== undefined || typeof requestAnimationFrame !== 'function') {
      return;
    }
    this.frameHandle = requestAnimationFrame(() => this.revealAppliedStylesheets());
  }

  /**
   * The frame body. A link whose `sheet` is attached and fully loaded, with
   * no import inside it still waiting for its own sheet, already has its
   * styles applied to the host, which is exactly what its `load` event would
   * have meant, so it counts as settled the same way; measured on a return
   * to a visited page the stylesheet comes from the memory cache and the
   * sheet is attached a frame before the event is dispatched, and the check
   * saves that blank frame. A link whose sheet carries a pending import
   * stays pending here and keeps the frame loop alive until its `load` or
   * `error` event or the bound. The same holds for a link whose sheet
   * carries an unreadable sheet anywhere in its import tree, its own sheet
   * or one it imports, that has not reported yet: such a sheet can be
   * attached while its imports are still arriving, and its `load` and
   * `error` events carry the reveal. A link whose event has
   * already been seen counts as ready here like everywhere else, whatever
   * its sheet's import tree holds. One loop
   * per attempt: the callback re-arms itself until the attempt reveals or
   * is cancelled, both of which unschedule it.
   */
  private revealAppliedStylesheets(): void {
    this.frameHandle = undefined;
    if (this.cancelled || this.ended) {
      return;
    }
    this.links.forEach((link) => {
      if (!this.settled.has(link) && sheetReportsReady(link)) {
        this.markSettled(link);
      }
    });
    // `markSettled` may have ended the wait, and the end tears the loop
    // down; asking for another frame after that would leak one.
    if (!this.cancelled && !this.ended) {
      this.startFrameLoop();
    }
  }
  // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-frame-check

  /** Cancel the attempt: no listener, no timer, no gate of its own left. */
  cancel(): void {
    if (this.cancelled) {
      return;
    }
    this.cancelled = true;
    this.teardown();
    this.resolveWait();
  }

  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-stylesheet-error
  /**
   * The one error of the wait: the URLs that failed, in the order they
   * failed, followed by the URLs still pending. `undefined` when nothing
   * failed and nothing is pending.
   */
  private collectFailure(): StylesheetLoadError | undefined {
    const pending = this.links
      .filter((link) => !this.settled.has(link))
      .map((link) => link.href)
      .filter((url) => !this.failedUrls.includes(url));
    if (this.failedUrls.length === 0 && pending.length === 0) {
      return undefined;
    }
    const parts: string[] = [];
    if (this.failedUrls.length > 0) {
      parts.push(
        `stylesheets injected for a microfrontend failed to load: ${this.failedUrls.join(', ')}`
      );
    }
    if (pending.length > 0) {
      parts.push(
        `stylesheets still pending after the bound of ${STYLESHEET_GATE_TIMEOUT_MS} ms: ` +
          pending.join(', ')
      );
    }
    return new StylesheetLoadError(
      parts.join('; '),
      this.entryTypeId,
      undefined,
      [...this.failedUrls, ...pending]
    );
  }
  // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-stylesheet-error

  private markSettled(link: HTMLLinkElement): void {
    this.settled.add(link);
    if (this.sealed && this.settled.size >= this.links.length) {
      this.endWait(this.collectFailure());
    }
  }

  /**
   * End the wait: resolve it, or reject it with the failure. The gate stays
   * up; the caller reveals it once the strategy has dealt with the outcome.
   * Listeners, timer and frame check are released here.
   */
  private endWait(failure: StylesheetLoadError | undefined): void {
    if (this.cancelled || this.ended) {
      return;
    }
    this.ended = true;
    this.releaseWatchers();
    if (failure) {
      this.rejectWait(failure);
    } else {
      this.resolveWait();
    }
  }

  /** Show the screen: the gate is removed with nothing of it left. */
  reveal(): void {
    if (this.cancelled) {
      return;
    }
    this.cancelled = true;
    // Removing the gate element alone can start a fade. The gate's
    // `opacity: 0` and the element's authored opacity then land as two
    // values of one style change while `transition: none` is already gone
    // with the element, so an element that declares an opacity transition
    // of its own - the host, a modal dialog, an open popover or a backdrop
    // - fades in over that transition. Three steps in one synchronous task
    // prevent that. Step 1 keeps only `transition: none` in the gate, so
    // the authored opacity returns while every transition the gate
    // suppresses stays suppressed. Step 2 forces the style resolution with
    // one read of the host's computed opacity; this read is what makes it
    // work, because without it steps 1 and 3 coalesce into one recalc and
    // the fade returns. Step 3 removes the remaining gate rules, with the
    // authored opacity already resolved.
    try {
      const host = this.shadowRoot.host;
      if (this.gate.isConnected && host) {
        // Step 1: the reveal text, the same five selectors without the
        // opacity and pointer rules.
        this.gate.textContent = STYLESHEET_GATE_REVEAL_CSS;
        // Step 2: the read. The value is not used; the read itself is the
        // point. Guarded for a realm that knows no `getComputedStyle`.
        if (typeof getComputedStyle === 'function') {
          void getComputedStyle(host).opacity;
        }
      }
    } catch {
      // A read that throws (code in the shared realm replaced the global)
      // must not throw into a link's `load` handler or the timer, and the
      // attempt is already cancelled, so nothing could recover it later.
      // The error is dropped and step 3 still runs: the gate is then simply
      // removed, the plain removal the reveal did before steps 1 and 2.
    } finally {
      // Step 3: the plain removal, as the cancel path does it. Steps 1 and
      // 2 are skipped when the gate element is no longer connected or the
      // shadow root has no host: there is nothing to reveal there.
      this.teardown();
    }
  }

  private releaseWatchers(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.frameHandle !== undefined) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = undefined;
    }
    this.listeners.abort();
  }

  private teardown(): void {
    this.releaseWatchers();
    this.gate.remove();
  }
}
// @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-reveal

/**
 * An in-progress {@link MfeHandlerMF.createBlobUrlChain} construction.
 *
 * `lineage` is the set of ancestor filenames whose construction this entry
 * is nested under. It starts as a copy of the constructing call's own
 * ancestor set and grows afterward: any other branch that joins this entry
 * instead of constructing it contributes its own lineage in, so a cycle
 * that only becomes visible once two independently-fanned-out branches
 * meet can still be detected from either side (see the doc comment on
 * {@link MfeHandlerMF.createBlobUrlChain}).
 *
 * A branch that detects a cycle rejects rather than returning (see
 * {@link MfeHandlerMF.onDependencyCycleDetected}), and the rejection fails
 * the whole chain build, so no branch ever stops awaiting this entry while
 * leaving its contribution behind. The lineage therefore never outlives the
 * build whose branches wrote it, and it names exactly the branches waiting
 * on this construction rather than an over-approximation of them.
 */
interface InFlightChainEntry {
  readonly promise: Promise<void>;
  readonly lineage: Set<string>;
}

/**
 * Per-load shared state for blob URL chain creation.
 *
 * Shared across all blob URL chains within a single load() call so that
 * common transitive dependencies (e.g., the bundled React CJS module) are
 * blob-URL'd once and reused by all modules within the same load.
 */
// @cpt-state:cpt-frontx-state-mfe-isolation-load-blob-state:p1
interface LoadBlobState {
  readonly blobUrlMap: Map<string, string>;
  /**
   * Stores the in-flight promise for each filename currently being
   * constructed, rather than its resolved value, precisely so that
   * concurrent callers for the same filename can share one construction
   * instead of each starting (and blob-URL'ing) their own — the value only
   * ever settles to a resolved blob URL through `blobUrlMap`, checked
   * before this map, once the construction completes.
   */
  readonly inFlight: Map<string, InFlightChainEntry>;
  readonly baseUrl: string;
  /** MFE entry ID for this load; used in error messages. */
  readonly entryId: string;
  /** Shared dep blob URLs: package name → blob URL. Built before the expose chain. */
  readonly sharedDepBlobUrls: Map<string, string>;
  /**
   * The specifiers the load declares: the manifest's unit `answers`. One that survives an own chunk's rewrite as a bare specifier
   * fails the chain build; a well-formed package specifier outside the set
   * is warned about.
   */
  readonly declaredSpecifiers: ReadonlySet<string>;
  /**
   * Entry-chunk path (relative to `baseUrl`) for this load. Used as the
   * resolution base when `__frontx_lazy('<rel>')` is invoked at runtime:
   * Rollup emits dynamic-import paths relative to the importing chunk's
   * directory, and every MFE chunk in a Vite build lives in the same
   * output directory as the entry chunk, so the entry chunk's path is
   * the correct resolution base for any lazy chunk in the load.
   */
  readonly entryChunkFilename: string;
  /**
   * Blob URL of the per-load `__frontx_lazy` loader stub module. Lazily
   * minted on the first chunk that contains a `__frontx_lazy(` call and
   * reused for every subsequent chunk in the same load. Closed over this
   * load's resolver in the host-side global registry — sibling loads get
   * distinct stub URLs so a chunk's `__frontx_lazy(./X)` call routes back
   * to the parent load that owns it.
   *
   * Mutable: this is the single field in `LoadBlobState` that the chain
   * code mutates after construction. Kept on `LoadBlobState` rather than
   * a side-map so that the per-load lifetime tracking is co-located with
   * the rest of the load's blob URLs (per ADR-0011 + ADR-0012, the stub
   * URL is owned by the same load and shares its never-revoke invariant).
   */
  lazyLoaderUrl?: string;
  /**
   * The ledger of the load ATTEMPT that built this state, if the attempt is
   * raced against a timeout budget. Threaded here rather than passed down
   * every chain-build signature because `loadState` already reaches every
   * source-text fetch in the load. Absent for a state built outside an
   * attempt (a hand-built one in tests, for instance).
   *
   * The ledger is settled when its attempt settles, so a lazy chunk
   * resolved through this state afterwards records into nothing and this
   * reference retains no source text.
   */
  readonly attemptLedger?: AttemptSourceTextLedger;
  /**
   * Shared-dep list context for lazy-target lists
   * (`inst-lai-lazy-roots`), so a lazy chunk resolving through this state
   * can fetch and mint the items its dependent list carries and extend
   * `sharedDepBlobUrls`. Every load sets it; it is absent only from a state
   * built outside a load (a hand-built one in tests).
   */
  readonly sharedDepLists?: SharedDepListLoadContext;
  /**
   * The exposed-module list key `K` and the id of the manifest holding it,
   * named by the error of an own chunk the list omits
   * (`inst-md-own-chunk-omitted`).
   */
  readonly listOrigin?: { readonly key: string; readonly manifestId: string };
  /**
   * This load's own request for the entry chunk's source text, issued in
   * the round of the list's units and own chunks on the fetch-list path
   * (`inst-md-fetch-entry-concurrent`). The build of the entry chunk takes
   * its text from this promise, so the entry is downloaded once however many
   * other texts the handler's source-text handling admits meanwhile. A
   * one-shot hand-off: the build of the entry chunk takes the promise and
   * clears the field, so the per-load state — which the lazy-import registry
   * keeps for the page's lifetime when the load has lazy chunks — does not
   * keep the entry text reachable.
   */
  entrySource?: Promise<string>;
  /**
   * The lazy resolutions in flight, by target location: concurrent
   * resolutions of one target share one, and a settled one leaves the map.
   */
  lazyResolutions?: Map<string, Promise<string>>;
}

/**
 * What a lazy chunk (or a literal `import()` inside a minted shared
 * item) needs to fetch and mint the items its dependent list carries:
 * the list loader, the per-load list context, the shared-file URL
 * resolution the initial batch used, and the mint-time dynamic-import
 * rewrites — so a dependent list's items join the same load and the
 * per-load maps are only ever extended, never replaced
 * (`inst-lai-lazy-roots`).
 */
interface SharedDepListLoadContext {
  readonly loader: SharedDepListLoader;
  readonly ctx: SharedDepListContext;
  readonly entryId: string;
  /**
   * The shared asset base (`metaData.sharedBase` resolved, or the load's
   * own base URL when absent): the base list
   * units resolve against, and the base the `lazy`/`patterns` record keys
   * of a shared unit are expressed against — an own chunk's key is
   * relative to the asset base instead.
   */
  readonly assetBase: string;
  readonly resolveAssetUrl: (location: string) => string;
  /**
   * The ledger of the load attempt that built this context: while that
   * attempt runs, a lazy import is part of it.
   */
  readonly attemptLedger?: AttemptSourceTextLedger;
  readonly dynamicImports: ListDynamicImportRewrites;
  /**
   * Requests one own chunk named by a list's `ownChunks` through the
   * handler source-text cache, by location against the asset base; the
   * text never enters the realm cache. A chunk the load already minted is
   * not requested.
   */
  readonly fetchOwnChunk: (location: string) => Promise<unknown>;
  /**
   * The text of one own chunk, by location against the asset base, through
   * the handler source-text cache: joined when the load already holds a
   * request for it, refused once the load or its attempt has failed. The
   * chain build obtains through it a named chunk whose prefetched text a
   * failed build consumed or dropped.
   */
  readonly requestOwnChunk: (location: string) => Promise<string>;
  /**
   * The load's prefetched own-chunk text promises by absolute URL, held
   * until the chain build takes each one (so the shared handler cache's
   * eviction cannot cost a second request) and then dropped.
   */
  readonly ownChunkTexts: Map<string, Promise<string>>;
  /**
   * The absolute URLs of the own chunks named by the `ownChunks` of every
   * list the load delivered — the exposed module's list and every lazy and
   * pattern list whose round succeeded. Unlike {@link ownChunkTexts}, which
   * a build consumes, this record lasts as long as the load, so a chunk a
   * failed build consumed is still a named one, never an omitted one
   * (`inst-md-own-chunk-omitted`).
   */
  readonly namedOwnChunks: Set<string>;
  /** Records the `ownChunks` of a list whose round succeeded as named. */
  readonly deliverList: (list: SharedDepFetchList | undefined) => void;
  /**
   * Whether the load has minted the own chunk at a location; bound once
   * the load's state exists, so a later list naming a minted chunk issues
   * no request for it.
   */
  readonly ownChunkMinted: { has: (location: string) => boolean };
}

/**
 * Per-chain-build state: the build's failure signal, its fetch-concurrency
 * budget, and the set of chunks it has already diagnosed a dependency cycle
 * for.
 *
 * A single call into {@link MfeHandlerMF.createBlobUrlChain} — the initial
 * expose-chunk build for a load, or one later {@link
 * MfeHandlerMF.resolveLazyChunk} call reached through the lazy-import ABI —
 * is one "chain build". Every recursive fan-out inside that one build
 * shares one `ChainBuildState` instance, created fresh by whichever
 * method starts the build.
 *
 * This is deliberately NOT part of {@link LoadBlobState}: `LoadBlobState`
 * lives for the whole load (page lifetime, per the never-revoke invariant)
 * and is shared by every lazy chunk resolved through it, but "a fetch
 * failed somewhere in this build" must not survive past the build it
 * happened in. A `LoadBlobState`-scoped flag would latch permanently after
 * the first failed lazy import — poisoning every later, otherwise
 * independent, lazy import on the same already-mounted MFE, with no retry
 * path short of a full page reload. Scoping the flag to one build instead
 * means a failed lazy import fails only its own `resolveLazyChunk` call;
 * the next lazy import starts its own fresh `ChainBuildState` and is
 * unaffected.
 *
 * Sibling continuations belonging to the SAME build still check `inFlight`
 * (on `LoadBlobState`) to join or await one another's construction — this
 * token governs only "stop starting new work because a
 * sibling in my own build already failed", never cross-build promise
 * rejection, which continues to propagate through the shared `inFlight`
 * promise itself (a build awaiting a promise another build created still
 * sees that promise reject on its own terms).
 */
class ChainBuildState {
  private broken = false;

  constructor(
    /**
     * The ledger of the attempt this build runs in. Once that attempt has
     * failed or been released on timeout, the build is failed too, so the
     * abandoned work starts no further fetch.
     */
    private readonly ledger?: AttemptSourceTextLedger,
    /**
     * The key of the list whose `ownChunks` this build's own chunks were
     * requested by: a lazy resolution's build names its lazy or pattern
     * list; the exposed module's build names none and is named by `K`.
     */
    readonly listKey?: string
  ) {}

  /**
   * Filenames this build has already raised a dependency-cycle diagnostic
   * for, so the same cycle is reported once per build however many branches
   * run into it (see {@link MfeHandlerMF.onDependencyCycleDetected}).
   *
   * Build-scoped for the same reason `failed` is: a detected cycle is a
   * fact about one build's traversal, not about the load.
   */
  readonly reportedCycles = new Set<string>();

  /** Whether this build, or the attempt it runs in, has failed. */
  get failed(): boolean {
    return this.broken || this.ledger?.hasFailed === true;
  }

  set failed(value: boolean) {
    this.broken = value;
  }
}

/** Start a fresh chain build (see {@link ChainBuildState}). */
// @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-build-failure-scope
function createChainBuildState(
  ledger?: AttemptSourceTextLedger,
  listKey?: string
): ChainBuildState {
  return new ChainBuildState(ledger, listKey);
}
// @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-build-failure-scope

/**
 * Max source-text entries retained. Expose-chunk entries evict oldest-first.
 *
 * Concurrent fan-out can insert several
 * entries from a single burst instead of one at a time, which raises eviction
 * odds under this capacity versus a strictly-sequential insertion pattern.
 * This is not a correctness break — `LruCache.delete` only removes the map
 * entry; a caller already holding the evicted entry's promise still resolves
 * it (see {@link LruCache}) — but a too-small capacity can reduce the
 * cross-MFE cache hit rate for large expose chains. The capacity covers
 * realistic per-load chunk counts (an expose chain rarely exceeds a few
 * dozen static-import chunks) with headroom for several concurrent loads'
 * worth of burst insertions; raise it if a real MFE's static import graph
 * approaches this width.
 */
export const SOURCE_TEXT_CACHE_CAPACITY = 256;

/** The per-attempt budget when the handler option `timeout` is absent. */
const DEFAULT_TIMEOUT_MS = 30000;

/**
 * Configuration for MFE loading behavior.
 */
interface MfeLoaderConfig {
  timeout?: number;
  /**
   * The strategy every load attempt runs through (`execute`); it alone
   * decides whether a failed attempt is repeated. Required: the handler
   * hard-codes no repeat rule. A strategy that never settles is the host's
   * responsibility.
   */
  errorsHandlingStrategy: ErrorsHandlingStrategy;
  /**
   * Byte budget for the realm shared-dep text cache (ADR-0019). The FIRST
   * handler to publish the realm entry sets it; later handlers adopt the
   * published cache unchanged.
   */
  sharedDepTextCacheMaxBytes?: number;
  /**
   * Supplies the manifest serving an entry when none is registered. Called
   * only when no registered manifest serves the entry about to load; calls
   * are deduplicated per entry. The handler registers the result through the
   * attached type system and requires that it serve the entry.
   */
  provideManifest?: (entryId: string) => Promise<MfManifest>;
}

/** The manifest serving an entry and the exposed module (`exposes` key) naming it. */
interface ServingManifest {
  manifest: MfManifest;
  exposeKey: string;
  expose: MfManifestExpose;
}

/**
 * Module Federation handler for loading MFE bundles.
 *
 * For each load() call:
 *  1. Resolves the MfManifest (validates metaData.publicPath)
 *  2. Derives the absolute baseUrl from manifest.metaData.publicPath
 *  3. Reads the expose chunk filename from the serving manifest's exposes[K].module
 *  4. Builds blob URLs for the shared units its fetch list names, leaves first
 *  5. Creates a blob URL chain for the expose chunk and all its static deps,
 *     rewriting bare specifiers to the pre-built shared dep blob URLs
 *  6. All blob URLs share a per-load map so common transitive deps are
 *     evaluated once within the same load
 */
class MfeHandlerMF extends MfeHandler<MfeEntryMF, ChildMfeBridge> {
  /**
   * Process-wide load cache.
   *
   * Keyed by the EXTENSION INSTANCE ID — the `id` field of the registered
   * `MfeExtension` whose entry is being loaded. Two extensions registered
   * against the same `MfeEntry` definition (sibling extensions sharing an
   * `entry.id`) populate DISTINCT cache entries — distinct blob URL chains,
   * distinct module evaluations, distinct module-scope state — per ADR-0011
   * (`cpt-frontx-adr-mfe-load-isolation`) + ADR-0020
   * (`cpt-frontx-adr-mfe-state-lifecycle-boundary`) isolation invariant.
   * Sibling isolation is the handler's responsibility, not the MFE author's.
   *
   * Re-mount of the SAME extension instance (same `extensionId`) reuses the
   * cached load — same blob URLs, same module instance, same
   * `MfeEntryLifecycle` reference, satisfying the never-revoke invariant.
   *
   * Cache lifetime = page lifetime. No eviction except on load failure
   * (a rejected promise is removed so a subsequent load can retry from
   * scratch). Memory bound = catalog-bounded by unique extension instance
   * IDs ever loaded.
   */
  // @cpt-dod:cpt-frontx-dod-mfe-isolation-handler-load-cache:p1
  private static loadCache = new Map<string, Promise<MfeEntryLifecycle<ChildMfeBridge>>>();

  readonly bridgeFactory: MfeBridgeFactoryDefault;
  private readonly provideManifest?: (entryId: string) => Promise<MfManifest>;
  /** In-flight `provideManifest` calls, one per entry. */
  private readonly providing = new Map<string, Promise<MfManifest>>();
  private readonly config: Required<Omit<MfeLoaderConfig, 'provideManifest'>>;
  // LRU-bounded so a long-running host that loads many distinct MFEs cannot
  // grow the cache without limit. Expose-chunk source text has no reuse
  // value after its load settles, so oldest-first eviction is acceptable.
  private readonly sourceTextCache = new LruCache<string, Promise<string>>(
    SOURCE_TEXT_CACHE_CAPACITY,
    (text) => this.settledSourceTexts.has(text),
  );
  /** The requests of `sourceTextCache` that have settled; only those may be evicted. */
  private readonly settledSourceTexts = new WeakSet<Promise<string>>();

  /**
   * Reference to the realm-wide shared-dependency source-text cache,
   * obtained through the internal rendezvous accessor
   * {@link RealmSharedDepTextCacheProvider.getCache} rather than constructed here. The
   * FIELD is instance-held — every `MfeHandlerMF` instance calls the
   * accessor once, at construction — but the CACHE it names is shared
   * realm-wide across every compatible, independently loaded copy of this
   * package: two loads that declare the same content identity for a unit
   * (`cpt-frontx-adr-shared-dep-reuse`) fetch that unit's source text once
   * for the whole realm, not once per handler and not once per copy —
   * including a nested extension host that constructs its own
   * `MfeHandlerMF` from its own independently loaded copy of this package.
   *
   * Keyed by each unit's declared content identity, as `chunk:<contentHash>`
   * (`SharedTextAdmission.chunkKey`), so reuse follows what the manifests
   * declare and never a package name and version
   * (`cpt-frontx-adr-shared-dep-reuse`).
   *
   * The realm-wide bound is a byte budget on the retained text, not per
   * handler and not per copy — see `ByteBudgetLruCache` and
   * `RealmSharedDepTextCacheProvider.ts`. Its lifetime is the realm's page
   * lifetime: a resident fulfilled value stays strongly reachable for as long
   * as it survives eviction, and no handler discard, registry disposal,
   * extension unmount, or extension unregistration clears or releases it —
   * there is no retainer count.
   *
   * The rendezvous this cache is reached through is TRUSTED same-realm
   * coordination state, not an authenticity or confidentiality boundary: a
   * structurally conforming entry is adopted whichever same-realm code
   * published it (`cpt-frontx-adr-shared-dep-cache-reach`
   * records this as an accepted consequence, not a gap to close).
   */
  // @cpt-begin:cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous:p1:inst-rsdc-hold-reference
  private readonly sharedDepTextCache: SharedDepTextCache;
  // @cpt-end:cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous:p1:inst-rsdc-hold-reference

  /**
   * Per-handler diagnostics accumulator: writes the one diagnostic of a
   * load, with the bytes that load fetched and the realm cache totals.
   * Instance-held; assigned in the constructor.
   */
  private readonly loadDiagnostics: LoadDiagnosticsAccumulator;

  /**
   * @param handledBaseTypeId - the entry base type this handler serves.
   * @param manifestTypeId - the manifest type this handler resolves entries
   *   against (a type id ending with `~`); `resolveManifest` queries
   *   `${manifestTypeId}*` for the registered manifests.
   * @param config - the required `errorsHandlingStrategy`, loader tuning and
   *   the optional `provideManifest` hook.
   */
  constructor(
    handledBaseTypeId: string,
    private readonly manifestTypeId: string,
    config: MfeLoaderConfig
  ) {
    super(handledBaseTypeId, 0);
    this.bridgeFactory = new MfeBridgeFactoryDefault();
    this.provideManifest = config.provideManifest;
    this.config = {
      timeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
      errorsHandlingStrategy: config.errorsHandlingStrategy,
      sharedDepTextCacheMaxBytes:
        config.sharedDepTextCacheMaxBytes ??
        DEFAULT_SHARED_DEP_TEXT_CACHE_MAX_BYTES,
    };
    // The realm byte budget comes from this handler's config only when
    // this copy publishes the realm entry first; later handlers adopt the
    // published cache unchanged (ADR-0019).
    this.sharedDepTextCache = RealmSharedDepTextCacheProvider.getCache(
      this.config.sharedDepTextCacheMaxBytes
    );
    this.loadDiagnostics = new LoadDiagnosticsAccumulator();
  }

  /**
   * Load an MFE bundle using Module Federation.
   *
   * Cache is keyed by `extensionId` (the extension instance ID), not by
   * `entry.id`. Two extensions sharing the same `entry` definition get
   * distinct cache entries and distinct module evaluations.
   */
  // @cpt-flow:cpt-frontx-flow-mfe-isolation-load:p1
  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-register
  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-trigger-load
  async load(
    entry: MfeEntryMF,
    extensionId: string
  ): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-trigger-load
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-register
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-check-cache
    const cached = MfeHandlerMF.loadCache.get(extensionId);
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-check-cache
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-if-cached
    if (cached !== undefined) {
      // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-return-cached
      // @cpt-begin:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-remount
      // The same extension instance reuses its load-cache entry: no module
      // is re-evaluated and no blob URL is minted.
      return cached;
      // @cpt-end:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-remount
      // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-return-cached
    }
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-if-cached
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-else-new-load
    // Each attempt runs through the strategy's `execute` (see `runAttempt`).
    const promise = this.runAttempt(entry.id, (ledger) =>
      this.loadInternal(entry, ledger)
    );
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-else-new-load
    // @cpt-begin:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-to-isolated
    MfeHandlerMF.loadCache.set(extensionId, promise);
    // @cpt-end:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-to-isolated
    // On failure, evict so future calls can retry from scratch.
    // Identity check guards against racing with a newer successful load.
    // @cpt-begin:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-load-failed-retry
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-evict-raise
    promise.catch(() => {
      if (MfeHandlerMF.loadCache.get(extensionId) === promise) {
        MfeHandlerMF.loadCache.delete(extensionId);
      }
    });
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-evict-raise
    // @cpt-end:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-load-failed-retry
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-return-lifecycle
    return promise;
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-return-lifecycle
  }

  /**
   * Download the first round of a load for `entry` into the caches a load
   * reads (the entry module, every shared unit missing from the realm cache
   * and the own chunks of the fetch list) without loading it: no lazy
   * target is requested, nothing is rewritten, no inline-content reference
   * is minted, no module is evaluated and no load-cache entry is made. A
   * load that follows finds the text this round downloaded.
   *
   * It runs as an attempt, as a load does: under the `timeout` budget and an
   * attempt ledger, through the strategy's `execute`, and fails with the
   * typed failure a load raises. A timed-out attempt's requests are not
   * cancelled. An extension that already has a load (finished or running)
   * has nothing to download: the call succeeds at once.
   */
  // @cpt-algo:cpt-frontx-algo-mfe-loading-fetch-ext:p1
  override async fetch(entry: MfeEntryMF, extensionId: string): Promise<void> {
    if (MfeHandlerMF.loadCache.has(extensionId)) {
      return;
    }
    // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-run-through-execute
    const attempt = this.runAttempt(entry.id, (ledger) =>
      this.fetchInternal(entry, ledger)
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-run-through-execute
    // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-fail-action
    // The typed failure of the attempt rejects the call unchanged.
    await attempt;
    // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-fail-action
    // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-return
    return;
    // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-return
  }

  /** One attempt of {@link fetch}: resolve the manifest, then the first round. */
  private async fetchInternal(
    entry: MfeEntryMF,
    ledger: AttemptSourceTextLedger
  ): Promise<void> {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-resolve-manifest
    const { manifest, exposeKey, expose } = await this.resolveManifest(entry);
    // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-resolve-manifest
    await this.requestFirstRound(manifest, exposeKey, expose, entry.id, ledger, true);
  }

  /**
   * Run one operation of this handler as an attempt: through the strategy's
   * `execute`, each call of the operation under a fresh budget and a fresh
   * ledger of the source-text cache entries it waits on.
   */
  private runAttempt<T>(
    entryId: string,
    work: (ledger: AttemptSourceTextLedger) => Promise<T>
  ): Promise<T> {
    let running = false;
    // Each attempt runs through the strategy's `execute`, which decides
    // whether a failed attempt is called again; the loader hard-codes no
    // repeat rule. The timeout wraps the ATTEMPT, inside the operation, so
    // every call the strategy makes is raced against its own fresh budget.
    // Each attempt gets its own ledger of the source-text cache entries it
    // waits on, so a timeout releases exactly that attempt's entries and
    // a later call issues its own fetch (see `AttemptSourceTextLedger`).
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-per-attempt-budget
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-run-through-execute
    return this.config.errorsHandlingStrategy.execute(
      // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-reject-overlap
      async () => {
        if (running) {
          throw new MfeLoadError(
            `MFE load for '${entryId}' was called again while a previous call is still running`,
            entryId
          );
        }
        running = true;
        // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-reject-overlap
        // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-safe-rerun
        const ledger = new AttemptSourceTextLedger();
        try {
          return await this.withLoadTimeout(work(ledger), entryId, ledger);
        } catch (error) {
          ledger.fail();
          throw MfeHandlerMF.nameEntry(error, entryId);
        } finally {
          // The attempt has settled: its record of waited-on entries is
          // dropped, so the per-load state's reference to it retains no
          // fetched text (`inst-lto-drop-record-on-settle`).
          ledger.settle();
          running = false;
        }
        // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-safe-rerun
      }
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-run-through-execute
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-per-attempt-budget
  }

  /**
   * Race a single load attempt against `this.config.timeout`.
   *
   * Without a race against a timer, the strategy only sees a thrown error, so a load that hangs (network never resolves, a dependency
   * cycle, etc.) leaves the returned promise pending forever. Racing the
   * attempt against a timer converts that into BOUNDED FAILURE: after a
   * known wall-clock budget the caller gets a diagnostic `LoadTimeoutError`
   * (an `MfeLoadError`) instead of a promise that never settles; whether an
   * expired budget is repeated is the strategy's decision.
   *
   * The race is also a recovery path, not only a bound.
   * {@link fetchSourceText} stores the in-flight fetch promise in the
   * handler-level, URL-keyed `sourceTextCache` (and the list path does the same in the realm `sharedDepTextCache`) and evicts it
   * only when that promise REJECTS, so a fetch that never settles would never
   * be evicted and every retry would rejoin the same hung promise and expire
   * against its own budget in turn. On expiry this method therefore releases
   * the entries the abandoned attempt was waiting on, through that attempt's
   * {@link AttemptSourceTextLedger} and under the same identity check the
   * eviction-on-rejection uses, so the next attempt issues its own fetch and
   * can actually succeed. The release also marks the attempt failed, so the
   * abandoned chain build starts no further fetch and publishes nothing.
   *
   * Releasing those cache entries is not cancellation: nothing is aborted —
   * no `AbortController` is plumbed through this file — so a timed-out
   * attempt's in-flight work runs to completion and its results are simply
   * never observed by this call.
   *
   * A timeout of `0` is the conventional "disable the timeout" idiom, so it —
   * and any other non-positive value — is treated as "no timeout" below
   * rather than as a zero-delay timer that would fail every attempt
   * immediately.
   *
   * This method races ONE attempt, not one `load()` call: the strategy's
   * `execute` calls the operation, and so this method, once per attempt, so
   * the wall clock of a `load()` call depends on how often the strategy
   * repeats an attempt.
   */
  private withLoadTimeout<T>(
    attempt: Promise<T>,
    entryId: string,
    ledger?: AttemptSourceTextLedger
  ): Promise<T> {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-read-budget
    const timeoutMs = this.config.timeout;
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-read-budget
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-if-disabled
    if (timeoutMs <= 0) {
      // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-return-unraced
      return attempt;
      // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-return-unraced
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-if-disabled

    let timer: ReturnType<typeof setTimeout>;
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-if-elapsed
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-timeout
        reject(
          new LoadTimeoutError(
            `MFE load for '${entryId}' timed out after ${timeoutMs}ms`,
            entryId,
            undefined,
            timeoutMs
          )
        );
        // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-timeout
        // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-release-abandoned-source-text
        // What IS given up is this attempt's claim on the source-text
        // cache entries it was waiting on: released (identity-checked,
        // never cancelled) so the retry issues its own fetch instead of
        // rejoining the abandoned attempt's hung one.
        ledger?.release();
        // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-release-abandoned-source-text
      }, timeoutMs);
    });
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-if-elapsed

    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-race-attempt
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-return-attempt
    // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-no-cancel
    // The race abandons the losing attempt's result and aborts nothing: its
    // fetches and blob URL construction keep running to completion, their
    // results simply never observed by this call (the retention invariant
    // of ADR-0011).
    return Promise.race([attempt, timeout]).finally(() => clearTimeout(timer));
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-no-cancel
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-return-attempt
    // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-race-attempt
  }

  /**
   * Internal load implementation.
   * Each call creates a fully isolated module evaluation chain via blob URLs.
   */
  private async loadInternal(
    entry: MfeEntryMF,
    ledger?: AttemptSourceTextLedger
  ): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-resolve-registered-manifest
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-resolve-manifest
    const { manifest, exposeKey, expose } = await this.resolveManifest(entry);
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-resolve-manifest
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-resolve-registered-manifest

    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-trigger-load
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-read-contract-fields
    const { moduleFactory, stylesheetPaths, baseUrl } = await this.loadExposedModuleIsolated(
      manifest,
      exposeKey,
      expose,
      entry.id,
      ledger
    );
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-read-contract-fields
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-trigger-load

    const loadedModule = moduleFactory();

    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-if-bad-lifecycle
    if (!this.isValidLifecycleModule(loadedModule)) {
      throw new EvaluationLoadError(
        `Module '${exposeKey}' must implement MfeEntryLifecycle interface (mount/unmount)`,
        entry.id
      );
    }
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-if-bad-lifecycle

    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-return-lifecycle
    return this.wrapLifecycleWithStylesheets(
      loadedModule,
      stylesheetPaths,
      baseUrl,
      entry.id
    );
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-return-lifecycle
  }

  /**
   * The first round of a load: the manifest checks that precede every
   * request, the stylesheet preload hints and the one round of requests
   * (the entry module, the list's units missing from the realm cache and its
   * own chunks). A load goes on from here to mint and evaluate; with
   * `requestOnly` the round stops once its requests have settled, with
   * nothing minted.
   */
  private async requestFirstRound(
    manifest: MfManifest,
    exposeKey: string,
    expose: MfManifestExpose,
    entryId: string,
    ledger: AttemptSourceTextLedger | undefined,
    requestOnly: boolean
  ): Promise<{
    baseUrl: string;
    stylesheetPaths: string[];
    exposeChunkFilename: string;
    entryKey: string;
    sharedDepBlobUrls: Map<string, string>;
    sharedDepLists: SharedDepListLoadContext;
    entrySource: Promise<string>;
  }> {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-public-path
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-derive-base-url
    // publicPath, resolved once to an absolute directory URL, is the
    // authoritative base URL for all chunks in this MFE.
    this.assertResolvedPublicPath(manifest.metaData.publicPath, entryId);
    const baseUrl = this.resolvePublicPath(manifest.metaData.publicPath, entryId);
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-derive-base-url
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-public-path

    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-expose-chunk
    // The entry module is `exposes[K].module`. Refused before any fetch: the
    // refusal depends only on the manifest, so it raises a non-transient
    // typed error the strategy does not repeat.
    const exposeChunkFilename = expose.module;
    if (typeof exposeChunkFilename !== 'string' || exposeChunkFilename === '') {
      throw MfeHandlerMF.manifestDataRejection(
        `Cannot resolve expose chunk for '${exposeKey}': exposes.module is empty`,
        entryId
      );
    }
    if (AssetBaseUrl.parse(exposeChunkFilename, baseUrl) === undefined) {
      throw MfeHandlerMF.manifestDataRejection(
        `Cannot resolve expose chunk for '${exposeKey}': exposes.module ` +
          `"${exposeChunkFilename}" does not resolve to a URL against the ` +
          `asset base location "${baseUrl}"`,
        entryId
      );
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-expose-chunk

    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-css
    // Every stylesheet resolves like the entry module, against the asset
    // base. Refused before any fetch, so no stylesheet that names no URL
    // reaches mount.
    MfeHandlerMF.assertStylesheetsResolve(expose.css, exposeKey, baseUrl, entryId);
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-collect-css
    // Stylesheets of the exposed module, injected at mount; absent means none.
    const stylesheetPaths = expose.css ?? [];
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-collect-css
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-css

    // An exposed module without a list is refused in the chain build below,
    // before any request of the load, so no stylesheet is requested for it.
    const entryList = SharedDepListLoader.listUnder(manifest.lists ?? {}, exposeKey);
    if (entryList !== undefined) {
      // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-shared-base
      // `sharedBase` is a manifest field: a value the handler refuses must
      // fail the load before any request of the load, the stylesheet preloads
      // below included. The same validation resolves the base directory for
      // the list's units later.
      const assetBase = this.resolveSharedBaseDirectory(manifest, baseUrl, entryId);
      // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-shared-base

      // The list's unit locations and content identities are manifest fields
      // too: refusing them here, before the preloads below, keeps every
      // manifest refusal ahead of every request of the load.
      this.assertListUnitsResolvable(manifest, assetBase, entryList, baseUrl, entryId);

      // The hints are not part of any attempt: a load adds them the same
      // way, and a fetch has them too.
      // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-preload-hints
      // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-preload-css
      this.preloadStylesheets(stylesheetPaths, baseUrl);
      // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-preload-css
      // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-preload-hints
    }

    // The entry module's identity is its resolved URL, as for every chunk of
    // the load, however `exposes` spells it.
    const entryKey = MfeHandlerMF.chunkKey(baseUrl, exposeChunkFilename);

    // Build shared dep blob URLs first (leaves first, dependency order).
    // Each dep's standalone ESM may import other shared deps as bare specifiers;
    // those are rewritten to already-resolved blob URLs before creating the blob.
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-build-shared-blobs
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-run-manifest-discovery
    // @cpt-begin:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-shared-failed
    // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-first-round
    const { urls: sharedDepBlobUrls, sharedDepLists, entrySource } =
      await this.buildSharedDepBlobUrls(
        manifest,
        baseUrl,
        entryId,
        exposeKey,
        exposeChunkFilename,
        ledger,
        requestOnly
      );
    // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-first-round
    // @cpt-end:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-shared-failed
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-run-manifest-discovery
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-build-shared-blobs
    return {
      baseUrl,
      stylesheetPaths,
      exposeChunkFilename,
      entryKey,
      sharedDepBlobUrls,
      sharedDepLists,
      entrySource,
    };
  }

  /**
   * Load an exposed module with full per-runtime isolation.
   *
   * Creates a per-load blob URL chain:
   *  1. Shared dep standalone ESM files are blob-URL'd first (leaves first, dependency order)
   *  2. The expose chunk and all its static deps are blob-URL'd with bare specifiers
   *     rewritten to shared dep blob URLs
   *
   * baseUrl is derived from manifest.metaData.publicPath — the publicPath
   * field gives the exact chunk base URL.
   *
   * Blob URLs are NOT revoked — modules with top-level await continue
   * evaluating after import() resolves, and revoking during async evaluation
   * causes ERR_FILE_NOT_FOUND. Blob URLs are cleaned up by the browser on
   * page unload.
   */
  private async loadExposedModuleIsolated(
    manifest: MfManifest,
    exposeKey: string,
    expose: MfManifestExpose,
    entryId: string,
    ledger?: AttemptSourceTextLedger
  ): Promise<{
    moduleFactory: () => unknown;
    stylesheetPaths: string[];
    baseUrl: string;
  }> {
    const {
      baseUrl,
      stylesheetPaths,
      entryKey,
      sharedDepBlobUrls,
      sharedDepLists,
      entrySource,
    } = await this.requestFirstRound(
      manifest,
      exposeKey,
      expose,
      entryId,
      ledger,
      false
    );

    // @cpt-begin:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-building
    const loadState: LoadBlobState = {
      blobUrlMap: new Map(),
      inFlight: new Map(),
      baseUrl,
      entryId,
      sharedDepBlobUrls,
      declaredSpecifiers: sharedDepLists.ctx.declaredSpecifiers,
      entryChunkFilename: entryKey,
      attemptLedger: ledger,
      sharedDepLists,
      listOrigin: { key: exposeKey, manifestId: manifest.id },
      entrySource,
    };
    // @cpt-end:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-building
    sharedDepLists.ownChunkMinted.has = (location) =>
      loadState.blobUrlMap.has(MfeHandlerMF.chunkKey(baseUrl, location));

    // Fresh per-build failure token for this chain build (see
    // `ChainBuildState`) — scoped to this one expose-chunk build, not to
    // `loadState`, which lives for the whole page-lifetime load.
    const build = createChainBuildState(ledger);

    // Build blob URL chain for the expose chunk and all its static deps.
    // Bare specifiers within those chunks are rewritten to shared dep blob URLs.
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-build-expose-chain
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-rewrite-expose-chunk
    // @cpt-begin:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-failed
    await this.createBlobUrlChain(loadState, entryKey, build);
    // @cpt-end:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-failed
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-rewrite-expose-chunk
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-build-expose-chain

    const exposeBlobUrl = loadState.blobUrlMap.get(entryKey);
    if (!exposeBlobUrl) {
      throw new EvaluationLoadError(
        `Failed to create blob URL for expose chunk '${entryKey}'`,
        entryId
      );
    }

    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-import-expose
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-import-expose-chunk
    // The evaluation runs inside the load attempt that `execute` runs; a
    // failure is raised as an `EvaluationLoadError` and is not transient.
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-import-through-execute
    const exposeModule = await DynamicModuleOps.importBlobModule(exposeBlobUrl).catch(
      (error: unknown) => {
        // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-import-evaluation-error
        throw error instanceof MfeLoadError
          ? error
          : new EvaluationLoadError(
              `evaluating the expose module '${exposeKey}' failed: ${
                error instanceof Error ? error.message : String(error)
              }`,
              entryId,
              error instanceof Error ? error : undefined
            );
        // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-import-evaluation-error
      }
    );
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-import-through-execute
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-import-expose

    // @cpt-begin:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-complete
    // The expose chunk exports the lifecycle object as `default`. Fall back to
    // the full module if default is absent (non-MF ESM expose pattern).
    const moduleRecord = exposeModule as Record<string, unknown>;
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-import-expose-chunk
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-return
    return {
      moduleFactory: () => moduleRecord['default'] ?? exposeModule,
      stylesheetPaths,
      baseUrl,
    };
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-return
    // @cpt-end:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-complete
  }

  /**
   * Refuse `exposes[K].css` unless it is an array whose every entry is a
   * non-empty string resolving to a URL against the asset base `baseUrl`
   * (`cpt-frontx-flow-mfe-loading-on-demand-load`, `inst-if-manifest-invalid`).
   * An absent `css` names no stylesheet.
   */
  private static assertStylesheetsResolve(
    css: unknown,
    exposeKey: string,
    baseUrl: string,
    entryId: string
  ): void {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-css
    if (css === undefined) return;
    if (!Array.isArray(css)) {
      throw MfeHandlerMF.manifestDataRejection(
        `Cannot resolve stylesheets for '${exposeKey}': exposes.css is not a list`,
        entryId
      );
    }
    for (const path of css as unknown[]) {
      if (typeof path !== 'string' || path === '') {
        throw MfeHandlerMF.manifestDataRejection(
          `Cannot resolve stylesheets for '${exposeKey}': exposes.css entry ` +
            `${JSON.stringify(path)} is not a non-empty string`,
          entryId
        );
      }
      if (AssetBaseUrl.parse(path, baseUrl) === undefined) {
        throw MfeHandlerMF.manifestDataRejection(
          `Cannot resolve stylesheets for '${exposeKey}': exposes.css entry ` +
            `"${path}" does not resolve to a URL against the asset base ` +
            `location "${baseUrl}"`,
          entryId
        );
      }
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-css
  }

  /**
   * Resolve `manifest.metaData.publicPath` to an absolute base URL, once per
   * load. A relative value ('/' or a document-relative path) is valid
   * manifest data and resolves against the host document's base URL;
   * resolving it here makes every URL derived from it (chunk chain, shared
   * deps, the `import.meta.url` rewrite, stylesheets) absolute, so it no
   * longer depends on the document URL at fetch or mount time. An absolute
   * publicPath resolves without reading the document, so a realm without one
   * can still load it. The empty string names the document's directory, so
   * it resolves as `'./'` rather than to the document URL. The resolved URL
   * must be http(s): an opaque URL such as data:, blob: or javascript: has no
   * directory to join chunk paths under, and no other scheme serves the
   * chunks. The returned base always ends with '/' and carries no query or
   * hash.
   */
  private resolvePublicPath(publicPath: string, entryId: string): string {
    const resolved = this.resolvePublicPathUrl(publicPath, entryId);
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest.metaData.publicPath "${publicPath}" is not an http(s) URL.`,
        entryId
      );
    }
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    return AssetBaseUrl.directory(resolved);
  }

  /** `publicPath` resolved to an absolute URL, against the document if relative. */
  private resolvePublicPathUrl(publicPath: string, entryId: string): URL {
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    // The handler trusts registered manifests (see {@link resolveManifest});
    // a non-string here would be resolved by `new URL(undefined, base)`.
    if (typeof (publicPath as unknown) !== 'string') {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest.metaData.publicPath ${String(publicPath)} is not a string.`,
        entryId
      );
    }
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    const value = publicPath === '' ? './' : publicPath;
    const absolute = AssetBaseUrl.parse(value);
    if (absolute) {
      return absolute;
    }
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    if (AssetBaseUrl.hasScheme(value)) {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest.metaData.publicPath "${publicPath}" is not a valid URL.`,
        entryId
      );
    }
    // `typeof` keeps a realm without `document` from throwing a ReferenceError.
    if (typeof document === 'undefined' || !document) {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest.metaData.publicPath "${publicPath}" is relative and there is ` +
          `no document to resolve it against; use an absolute URL.`,
        entryId
      );
    }
    const resolved = AssetBaseUrl.parse(value, document.baseURI);
    if (!resolved) {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest.metaData.publicPath "${publicPath}" is not a valid URL.`,
        entryId
      );
    }
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    return resolved;
  }

  /**
   * A load error for manifest data the handler refuses: an unresolvable or
   * non-http(s) `publicPath`, the unresolved `"auto"` placeholder, a
   * `sharedBase` or location outside its rules, or an `exposes[K].module`
   * or `exposes[K].css` entry that is empty or resolves to no URL. The
   * refusal depends only on the manifest, so it is not a network failure
   * and the failure is a non-transient typed error.
   */
  private static manifestDataRejection(message: string, entryId: string): ManifestDataLoadError {
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-manifest-invalid-fail
    return new ManifestDataLoadError(message, entryId);
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-manifest-invalid-fail
  }

  /**
   * Guard against Module Federation's unresolved `"auto"` publicPath
   * placeholder reaching the fetch layer.
   *
   * `MfManifestMetaData.publicPath` is documented (and by the handler's own
   * contract, at {@link loadExposedModuleIsolated}) as an already-resolved
   * absolute URL or `'/'` — never the literal string MF 2.0 emits when a
   * remote's `vite.config.ts` does not set an explicit `publicPath` (MF's
   * own runtime resolves `"auto"` from the script tag that loaded its
   * entry file; this handler loads no such file, so that resolution point
   * does not exist here — see the file header comment).
   *
   * The handler has no channel to recover the real origin at this point:
   * the manifest is found in the type system or obtained from
   * `provideManifest` (see {@link resolveManifest}), with no fetch
   * response / page-relative context carried alongside it. Resolving
   * `"auto"` to a concrete origin is therefore the responsibility of
   * whatever produces the `MfManifest` (e.g. a build-time manifest
   * aggregator) — NOT this handler.
   *
   * Without this guard, `"auto"`/`"auto/"` gets silently concatenated into
   * every chunk fetch URL, producing a same-origin relative request that a
   * Vite dev server's SPA fallback answers with a 200 index.html — a load
   * failure that looks like a `SyntaxError` deep in module evaluation
   * instead of a clear, fail-fast diagnostic at the point of the actual
   * misconfiguration.
   */
  private assertResolvedPublicPath(publicPath: string, entryId: string): void {
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
    if (publicPath === 'auto' || publicPath === 'auto/') {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest.metaData.publicPath is the unresolved Module Federation ` +
          `placeholder "${publicPath}". This handler requires an already-` +
          `resolved absolute URL (or '/') — resolve "auto" to the MFE's real ` +
          `serving origin when producing the MfManifest (e.g. in the build-time ` +
          `manifest generator), not at handler load time.`,
        entryId
      );
    }
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-manifest-invalid
  }

  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-validate-lifecycle
  private isValidLifecycleModule(
    module: unknown
  ): module is MfeEntryLifecycle<ChildMfeBridge> {
    if (typeof module !== 'object' || module === null) {
      return false;
    }
    const candidate = module as Record<string, unknown>;
    return (
      typeof candidate.mount === 'function' &&
      typeof candidate.unmount === 'function'
    );
  }
  // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-validate-lifecycle

  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-cache-promise
  private wrapLifecycleWithStylesheets(
    lifecycle: MfeEntryLifecycle<ChildMfeBridge>,
    stylesheetPaths: string[],
    baseUrl: string,
    entryTypeId: string
  ): MfeEntryLifecycle<ChildMfeBridge> {
    if (stylesheetPaths.length === 0) {
      return lifecycle;
    }

    return {
      // @cpt-begin:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-to-active
      // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-mount-synchronous
      // Synchronous on purpose: the mount manager's rendezvous window covers
      // only the synchronous part of this call, so any await before the MFE's
      // own mount would close it and a registry built there would come up as
      // a root. The link elements are appended before the MFE renders and
      // their loading is not awaited, so first paint does not wait on it.
      // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-actor-mount
      mount: (container, bridge, mountContext) => {
        // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-mount-gate
        const gateLinks: HTMLLinkElement[] = [];
        const gate = this.beginStylesheetGate(container, gateLinks, entryTypeId);
        try {
          this.injectRemoteStylesheets(
            container,
            stylesheetPaths,
            baseUrl,
            gate
              ? (link) => {
                  gateLinks.push(link);
                  gate.trackLink(link);
                }
              : undefined
          );
          gate?.seal();
          if (gate) {
            // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-through-optional
            // Started, not awaited: the wrapper's `mount` stays synchronous.
            // The screen is revealed when the strategy resolves the wait. A
            // strategy whose `executeOptional` rejects ends this path
            // without a reveal; the rejection is observed here so it never
            // becomes an unhandled rejection.
            this.config.errorsHandlingStrategy
              .executeOptional(() => gate.wait)
              .then(
                () => gate.reveal(),
                () => {}
              );
            // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-through-optional
          }
          const mounted = lifecycle.mount(container, bridge, mountContext);
          // A mount whose returned promise rejects cancels its attempt the
          // same way a throwing one does. The rejection is observed on a
          // side branch so it does not surface as an unhandled rejection,
          // while the caller still receives the original result and its
          // rejection unchanged. MFEs are untyped code loaded from blobs, so
          // the branch attaches to a thenable only: a `mount` that returns a
          // plain object, a React root handle for one, is handed back as it
          // is and its attempt stays open.
          const mountedThenable = mounted as PromiseLike<void> | null | undefined;
          const then = mountedThenable?.then;
          if (typeof then === 'function') {
            then.call(mountedThenable, undefined, () => {
              // The removal only happens while this mount's attempt is
              // still the container's current one: a rejection that arrives
              // after a later mount replaced the attempt must not remove
              // anything of that later mount. A container without a gate
              // attempt keeps its elements: there is no attempt to compare
              // against, so a later mount cannot be told apart there.
              if (gate !== undefined && stylesheetGateAttempts.get(container) === gate) {
                this.removeInjectedStylesheets(container);
              }
            });
          }
          return mounted;
        } catch (error) {
          // A mount that throws leaves nothing of its gate attempt behind:
          // the same cancellation the unmount runs removes the listeners,
          // the frame check, the timer and the injected elements, so they
          // do not live on until the bound. The same holds for a mount
          // whose returned promise rejects, handled on the branch above.
          // The removal happens only while this mount's attempt is still
          // the container's current one: a synchronous mount that starts a
          // replacement in the same shadow root and then throws must not
          // cancel the replacement's gate or remove its stylesheet links.
          // A container without a gate attempt (not a shadow root) keeps
          // the removal: there is no attempt to compare against.
          if (gate === undefined || stylesheetGateAttempts.get(container) === gate) {
            this.removeInjectedStylesheets(container);
          }
          throw error;
        }
        // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-mount-gate
      },
      // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-actor-mount
      // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-mount-synchronous
      // @cpt-end:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-to-active
      // @cpt-begin:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-to-disposed
      // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-unmount-styles-last
      // The host keeps the container attached while an asynchronous unmount
      // is pending, so the stylesheets must outlive the MFE's own unmount or
      // the MFE stays on screen unstyled until it is gone. The `finally`
      // removes them even when that unmount throws.
      unmount: async (container) => {
        try {
          await lifecycle.unmount(container);
        } finally {
          this.removeInjectedStylesheets(container);
        }
      },
      // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-unmount-styles-last
      // @cpt-end:cpt-frontx-state-mfe-isolation-module-lifecycle:p1:inst-to-disposed
    };
  }
  // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-cache-promise

  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-attempt
  /**
   * Open a gate attempt for this mount. A mount that is still pending in the
   * same container, whichever handler instance opened it, is cancelled
   * first, so exactly one gate per container survives and late events of the
   * cancelled attempt reach nothing. A container that is not a shadow root
   * gets no gate: the `:host` rule would mean nothing there.
   */
  private beginStylesheetGate(
    container: Element | ShadowRoot,
    links: HTMLLinkElement[],
    entryTypeId: string
  ): StylesheetGateAttempt | undefined {
    stylesheetGateAttempts.get(container)?.cancel();
    stylesheetGateAttempts.delete(container);
    if (!(container instanceof ShadowRoot)) {
      return undefined;
    }
    const attempt = new StylesheetGateAttempt(container, links, entryTypeId);
    stylesheetGateAttempts.set(container, attempt);
    return attempt;
  }
  // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-wrap-gate-attempt

  /**
   * The absolute URL the wrapper gives a stylesheet link: the path resolved
   * against the asset base URL, itself resolved against the host document's
   * base URL. The preload request names exactly this URL, so the browser
   * reuses the preloaded response for the stylesheet link instead of
   * fetching the file twice; both call sites go through this one helper.
   */
  private stylesheetHref(baseUrl: string, path: string): string {
    return new URL(path, new URL(baseUrl, document.baseURI)).href;
  }

  /**
   * Request every stylesheet of the expose as a preload as soon as the
   * asset base URL and the stylesheet list are known, before any JavaScript
   * of the load is fetched, so the stylesheet transfer overlaps the script
   * transfer instead of starting after the last script has arrived. A
   * preload is a hint only: nothing is awaited on it and no event of it is
   * observed, and readiness stays with the load events of the links the
   * mount injects into the shadow root. The links stay in the document:
   * they are bounded by the number of distinct stylesheets of the
   * registered microfrontends, and removing one could cancel a transfer in
   * flight. One link per URL per document: a URL already preloaded by a
   * link in the head that can serve the injected stylesheet link is not
   * requested again. A stylesheet preloaded for an entry that loads but is
   * never mounted (a load on its own, or a mount that the re-read
   * conditions end without mounting) is used by no link unless another
   * mounted entry declares the same stylesheet, and a browser may report
   * such a preload as unused; the preload link is still left in place.
   */
  private preloadStylesheets(stylesheetPaths: string[], baseUrl: string): void {
    if (typeof document === 'undefined' || !document || !document.head) {
      return;
    }
    // Only a preload whose request would be the one the stylesheet link
    // reuses counts as done: the injected link sets no `crossorigin` and is
    // a style, so a preload with another `as` or with a `crossorigin` of the
    // same URL is a different request and must not suppress ours. The same
    // holds for a preload with a `type` the browser does not accept for a
    // style: the browser drops such a preload without fetching it, so it
    // never becomes the response the stylesheet link reuses either. An
    // absent or exactly empty `type` is accepted, and any other value must
    // have the `text/css` essence, so a malformed value does not count. A
    // preload whose `media` does not match the document, `media="print"` on
    // a screen for one, is never fetched by the browser, so it never becomes
    // that response either and must not suppress our hint: a link counts
    // only with no `media`, an empty one, or one that matches the document.
    // Where `matchMedia` is not available a non-empty `media` cannot be
    // evaluated, so such a link does not count either.
    const preloaded = new Set(
      Array.from(
        document.head.querySelectorAll<HTMLLinkElement>(
          'link[rel="preload"][as="style"]:not([crossorigin])'
        )
      )
        .filter((link) => {
          const type = link.getAttribute('type');
          if (type !== null && type !== '') {
            if (type.split(';')[0]!.trim().toLowerCase() !== 'text/css') {
              return false;
            }
          }
          const media = link.getAttribute('media');
          if (media === null || media === '') return true;
          if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
            return false;
          }
          return window.matchMedia(media).matches;
        })
        .map((link) => link.href)
    );
    stylesheetPaths.forEach((path) => {
      const href = this.stylesheetHref(baseUrl, path);
      if (preloaded.has(href)) {
        return;
      }
      preloaded.add(href);
      const link = document.createElement('link');
      // Plain attributes, no `crossorigin`: the request mode and the
      // credentials must match the stylesheet link so the preloaded
      // response is the one the stylesheet link reuses.
      link.setAttribute('rel', 'preload');
      link.setAttribute('as', 'style');
      link.setAttribute('href', href);
      document.head.appendChild(link);
    });
  }

  private injectRemoteStylesheets(
    container: Element | ShadowRoot,
    stylesheetPaths: string[],
    baseUrl: string,
    onLink?: (link: HTMLLinkElement) => void
  ): void {
    stylesheetPaths.forEach((path, index) => {
      const targetId = `${RUNTIME_STYLE_ID_PREFIX}${index}`;
      this.upsertStyleElement(
        container,
        { href: this.stylesheetHref(baseUrl, path) },
        targetId,
        onLink
      );
    });
    // An earlier mount into this container that was not unmounted (a plain
    // remount, or a replacement started from inside a mount that then
    // throws) may have injected more stylesheets than this one. Its element
    // at an index this list no longer has would stay untracked by the new
    // gate and its CSS would still apply to the new screen, so it is
    // removed. Only ids that are the prefix followed by digits alone count;
    // the gate element and the isolation style carry other ids.
    container
      .querySelectorAll<HTMLLinkElement | HTMLStyleElement>(
        `link[id^="${RUNTIME_STYLE_ID_PREFIX}"], style[id^="${RUNTIME_STYLE_ID_PREFIX}"]`
      )
      .forEach((element) => {
        const suffix = element.id.slice(RUNTIME_STYLE_ID_PREFIX.length);
        if (/^\d+$/.test(suffix) && Number(suffix) >= stylesheetPaths.length) {
          element.remove();
        }
      });
  }

  private removeInjectedStylesheets(container: Element | ShadowRoot): void {
    stylesheetGateAttempts.get(container)?.cancel();
    stylesheetGateAttempts.delete(container);
    const injectedStyles = container.querySelectorAll<HTMLLinkElement | HTMLStyleElement>(
      `link[id^="${RUNTIME_STYLE_ID_PREFIX}"], ` +
        `style[id^="${RUNTIME_STYLE_ID_PREFIX}"], ` +
        `style[id="${STYLESHEET_GATE_STYLE_ID}"]`
    );
    injectedStyles.forEach((styleElement) => styleElement.remove());
  }

  private upsertStyleElement(
    container: Element | ShadowRoot,
    stylesheet: { css?: string; href?: string },
    id: string,
    onLink?: (link: HTMLLinkElement) => void
  ): void {
    let styleElement: HTMLLinkElement | HTMLStyleElement | null = null;
    if ('getElementById' in container && typeof container.getElementById === 'function') {
      styleElement = container.getElementById(id) as HTMLLinkElement | HTMLStyleElement | null;
    } else if (container instanceof Element) {
      styleElement = container.querySelector(`[id="${id}"]`);
    }

    if (stylesheet.href) {
      const existingLink =
        styleElement?.tagName === 'LINK' ? (styleElement as HTMLLinkElement) : undefined;
      // A link kept from an earlier mount is reused only when it still
      // serves the wanted URL: one that has a sheet but points elsewhere
      // would be reported to the gate as settled and then start a new load
      // the gate does not watch, so it is replaced like a link without a
      // sheet.
      const reuseExisting =
        !!existingLink?.sheet && existingLink.href === stylesheet.href;
      if (!reuseExisting) {
        const linkElement = document.createElement('link');
        // The report listeners go on before the link carries an href or is
        // appended, so no load or error event can be missed. They belong to
        // the link and not to any gate attempt: a link is created also when
        // there is no gate, and once its event has fired it counts as ready
        // for every later mount that asks (`sheetReportsReady`), whatever
        // its sheet's import tree holds. A link kept from an earlier mount
        // without its sheet fires no load or error again for an unchanged
        // href, so it is replaced rather than kept.
        linkElement.addEventListener('load', () => {
          reportedLinks.add(linkElement);
        });
        linkElement.addEventListener('error', () => {
          reportedLinks.add(linkElement);
        });
        onLink?.(linkElement);
        linkElement.id = id;
        linkElement.rel = 'stylesheet';
        // The replacement takes the old element's place: appending it at the
        // end would flip the cascade order between the entry's own
        // stylesheets on a remount.
        if (styleElement) {
          styleElement.replaceWith(linkElement);
        } else {
          container.appendChild(linkElement);
        }
        linkElement.href = stylesheet.href;
        return;
      }
      // The link is reused from an earlier mount. Whether its unreadable
      // sheet counts as ready is not decided here but by the link's own
      // `load` or `error` report (`sheetReportsReady`): a reused link that
      // has not reported yet waits for its event like a fresh one.
      onLink?.(existingLink);
      return;
    }

    if (!styleElement || styleElement.tagName !== 'STYLE') {
      const inlineStyleElement = document.createElement('style');
      inlineStyleElement.id = id;
      // Same rule as the link branch: the replacement takes the old
      // element's place so the cascade order between the entry's own
      // stylesheets does not move.
      if (styleElement) {
        styleElement.replaceWith(inlineStyleElement);
      } else {
        container.appendChild(inlineStyleElement);
      }
      styleElement = inlineStyleElement;
    }

    styleElement.textContent = stylesheet.css ?? '';
  }

  /**
   * Find the manifest serving an entry: the registered manifests whose
   * `exposes[*].entries` hold the entry's id. Exactly one is used; several
   * fail the load as ambiguous; none is obtained from `provideManifest`.
   * Every load runs the lookup, so a manifest registered after an earlier
   * load of the entry is seen and an ambiguity it creates fails the load.
   * Schema validation is the type system plugin's responsibility.
   */
  private resolveManifest(entry: MfeEntryMF): ServingManifest | Promise<ServingManifest> {
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-manifest-by-id
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-find-manifest
    const serving = this.findServingManifests(entry.id);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-find-manifest
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-manifest-by-id

    if (serving.length === 0) {
      // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-manifest-unresolved-raise
      // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-no-provider-fail
      if (this.provideManifest === undefined || this.typeSystem === undefined) {
        throw MfeHandlerMF.manifestDataRejection(
          `no manifest registered for entry ${entry.id}`,
          entry.id
        );
      }
      // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-no-provider-fail
      // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-manifest-unresolved-raise
      return this.obtainManifest(
        entry.id,
        this.provideManifest,
        this.typeSystem,
        () => this.servingAfterObtain(entry)
      );
    }
    return MfeHandlerMF.exactlyOneServing(serving, entry);
  }

  /**
   * The lookup that follows an obtained manifest. `obtainManifest` registered
   * a manifest of the handler's manifest type that serves the entry, so a
   * conforming type system answers the query with it; this guards a type
   * system that does not hold what it registered.
   */
  private servingAfterObtain(entry: MfeEntryMF): ServingManifest {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-find-manifest
    const serving = this.findServingManifests(entry.id);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-find-manifest
    if (serving.length === 0) {
      throw new ManifestProvisionLoadError(
        `provideManifest for entry ${entry.id} returned a manifest that does not serve the entry`,
        entry.id
      );
    }
    return MfeHandlerMF.exactlyOneServing(serving, entry);
  }

  /** The one serving manifest's expose record, or a refusal when several serve the entry. */
  private static exactlyOneServing(serving: MfManifest[], entry: MfeEntryMF): ServingManifest {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-exactly-one
    if (serving.length > 1) {
      throw MfeHandlerMF.manifestDataRejection(
        `ambiguous manifests for entry ${entry.id}: served by ${serving
          .map((m) => `'${m.id}'`)
          .join(', ')}`,
        entry.id
      );
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-exactly-one
    return MfeHandlerMF.readExposeRecord(serving[0], entry.id);
  }

  /** The registered manifests whose `exposes[*].entries` hold `entryId`. */
  // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-find-manifest
  private findServingManifests(entryId: string): MfManifest[] {
    const ids = this.typeSystem?.query(this.manifestQuery()) ?? [];
    const found: MfManifest[] = [];
    for (const id of ids) {
      const schema = this.typeSystem?.getSchema(id);
      if (!isMfManifest(schema)) continue;
      if (MfeHandlerMF.serves(schema, entryId)) found.push(schema);
    }
    return found;
  }

  /**
   * The query pattern of the handler's manifest type: its type id followed
   * by `*`, which the type-substrate port matches against every registered
   * id that begins with that type id.
   */
  private manifestQuery(): string {
    return `${this.manifestTypeId}*`;
  }

  /**
   * Whether {@link manifestQuery} matches `id`. The port reads that pattern
   * as every registered identifier that begins with the type identifier
   * before its `*` (`cpt-frontx-algo-type-substrate-port-query`,
   * `inst-query-recv-pattern`), so the test is a prefix test on the
   * handler's manifest type id. The pattern stays opaque: only
   * {@link manifestQuery} builds it, for the port, and it is never parsed
   * back.
   */
  private isOfManifestType(id: unknown): boolean {
    return typeof id === 'string' && id.startsWith(this.manifestTypeId);
  }

  private static serves(manifest: MfManifest, entryId: string): boolean {
    return MfeHandlerMF.exposeKeysNaming(manifest, entryId).length > 0;
  }

  /**
   * The keys of the manifest's `exposes` records that name `entryId`. A
   * provided value is not schema-validated yet, so `exposes` may be missing.
   */
  private static exposeKeysNaming(manifest: MfManifest, entryId: string): string[] {
    const exposes: unknown = (manifest as Partial<MfManifest> | null | undefined)?.exposes;
    if (typeof exposes !== 'object' || exposes === null) return [];
    return Object.entries(exposes as MfManifest['exposes'])
      .filter(([, expose]) => Array.isArray(expose?.entries) && expose.entries.includes(entryId))
      .map(([key]) => key);
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-find-manifest

  /**
   * Obtain a manifest from `provideManifest` and register it, then run
   * `after` for the load. Concurrent calls for one entry share one provider
   * call. With a positive `timeout`, a call that has not settled within it
   * fails, its record is dropped so a later load calls the provider again,
   * and its late result is never registered.
   *
   * Every step between the provider's answer and the load's own request is
   * a hop of the microtask queue, and a load that waits behind the other
   * loads' work at every hop pays that work once per hop. The load that
   * starts the provider call therefore registers the answer and runs `after`
   * in the one turn that receives it. Another load of the entry that joins
   * the call runs `after` once the registration is settled.
   */
  private obtainManifest<T>(
    entryId: string,
    provide: (entryId: string) => Promise<MfManifest>,
    typeSystem: NonNullable<MfeHandlerMF['typeSystem']>,
    after: () => T
  ): Promise<T> {
    let running = false;
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-through-execute
    // The operation is not an `async` function: the turn that receives the
    // provider's answer must not pay a further hop of the microtask queue.
    return this.config.errorsHandlingStrategy.execute(() => {
      if (running) {
        return Promise.reject(
          new MfeLoadError(
            `provideManifest for entry ${entryId} was called again while a previous call is still running`,
            entryId
          )
        );
      }
      running = true;
      const call = this.provideOnce(entryId, provide, typeSystem, after);
      // The in-flight record is dropped once the call settles
      // (`inst-md-provide-dedupe`), so a repeat asks the provider again.
      const done = (): void => {
        running = false;
      };
      call.then(done, done);
      return call;
    });
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-through-execute
  }

  /** One call of the provider with its registration and `after`; the operation the strategy runs. */
  private provideOnce<T>(
    entryId: string,
    provide: (entryId: string) => Promise<MfManifest>,
    typeSystem: NonNullable<MfeHandlerMF['typeSystem']>,
    after: () => T
  ): Promise<T> {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-dedupe
    const inFlight = this.providing.get(entryId);
    if (inFlight) return inFlight.then(after);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-dedupe

    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-manifest
    let registered!: (manifest: MfManifest) => void;
    let refused!: (error: unknown) => void;
    const call = new Promise<MfManifest>((resolve, reject) => {
      registered = resolve;
      refused = reject;
    });
    this.providing.set(entryId, call);
    // The record is dropped from a branch of its own, once the call settles
    // and only while the record is still this call, so a provider that fails
    // before its first await is dropped after it is recorded and a later load
    // calls the provider again. The branch is registered before any load's
    // own wait, so the record is gone when that wait resumes.
    const drop = (): void => {
      if (this.providing.get(entryId) === call) this.providing.delete(entryId);
    };
    call.then(drop, drop);

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-fail
        const failure = new ManifestProvisionLoadError(
          `provideManifest for entry ${entryId} failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
          entryId,
          error instanceof Error ? error : undefined
        );
        // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-fail
        refused(failure);
        reject(failure);
      };

      // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-timeout
      // The first of the provider's answer and the timer settles the call;
      // an answer after expiry finds it settled and is never registered.
      const timeoutMs = this.config.timeout;
      if (timeoutMs > 0) {
        timer = setTimeout(() => fail(new Error(`no manifest within ${timeoutMs}ms`)), timeoutMs);
      }
      // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-timeout

      const accept = (provided: MfManifest): void => {
        if (settled) return;
        try {
          // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-serves-entry
          // A manifest of the handler's manifest type, which the lookup of
          // `inst-md-find-manifest` would find, whose `exposes` name the entry
          // under exactly one record, as the registered manifest is read: a
          // manifest refused here is never registered.
          const providedId: unknown = (provided as Partial<MfManifest> | null | undefined)?.id;
          if (!this.isOfManifestType(providedId)) {
            throw MfeHandlerMF.manifestDataRejection(
              `provideManifest for entry ${entryId} returned manifest '${String(providedId)}', ` +
                `which is not a manifest of type ${this.manifestTypeId}`,
              entryId
            );
          }
          const naming = MfeHandlerMF.exposeKeysNaming(provided, entryId);
          if (naming.length === 0) {
            throw MfeHandlerMF.manifestDataRejection(
              `provideManifest for entry ${entryId} returned a manifest that does not serve the entry`,
              entryId
            );
          }
          if (naming.length > 1) {
            throw MfeHandlerMF.entryNamedAmbiguously(provided.id, entryId, naming);
          }
          // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-serves-entry
          // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-register
          typeSystem.register(provided, { replace: false });
          // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-register
        } catch (error) {
          fail(error);
          return;
        }
        settled = true;
        clearTimeout(timer);
        registered(provided);
        try {
          resolve(after());
        } catch (error) {
          reject(error);
        }
      };

      let provision: Promise<MfManifest>;
      try {
        provision = Promise.resolve(provide(entryId));
      } catch (error) {
        fail(error);
        return;
      }
      // Both outcomes are handled, so a late rejection of an abandoned
      // provision never surfaces as unhandled.
      provision.then(accept, fail);
    });
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-provide-manifest
  }

  /** The refusal of a manifest naming one entry under no or several records. */
  private static entryNamedAmbiguously(
    manifestId: string,
    entryId: string,
    names: readonly string[]
  ): ManifestDataLoadError {
    return MfeHandlerMF.manifestDataRejection(
      `manifest '${manifestId}' names entry ${entryId} under ${names.length} exposes records (${names.join(', ')})`,
      entryId
    );
  }

  /**
   * Read the one `exposes` record naming the entry. One entry under two
   * records of the manifest is manifest data the handler refuses.
   */
  private static readExposeRecord(manifest: MfManifest, entryId: string): ServingManifest {
    // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-read-expose-record
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-expose-record
    const names = MfeHandlerMF.exposeKeysNaming(manifest, entryId);
    if (names.length !== 1) {
      throw MfeHandlerMF.entryNamedAmbiguously(manifest.id, entryId, names);
    }
    return { manifest, exposeKey: names[0], expose: manifest.exposes[names[0]] };
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-expose-record
    // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-read-expose-record
  }

  // ---- Shared dep blob URL construction ----

  /**
   * Build the load's shared-dependency blob URLs from the exposed module's
   * list in the manifest, in one round. The entry chunk's source request is
   * started here, in the round of the list's units and own chunks, and its
   * promise is returned as `entrySource` for the load to hand to the entry
   * chunk's build.
   */
  private async buildSharedDepBlobUrls(
    manifest: MfManifest,
    baseUrl: string,
    entryId: string,
    exposeKey: string,
    exposeChunkFilename: string,
    ledger?: AttemptSourceTextLedger,
    requestOnly = false
  ): Promise<{
    urls: Map<string, string>;
    sharedDepLists: SharedDepListLoadContext;
    entrySource: Promise<string>;
  }> {
    // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-return-contract-output
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-unit-fields
    const entryList = SharedDepListLoader.listUnder(manifest.lists ?? {}, exposeKey);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-read-unit-fields
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-if-fetch-list
    // A manifest names every list its entries load: an exposed module
    // without one is manifest data the handler refuses, naming the missing
    // key.
    if (entryList === undefined) {
      throw MfeHandlerMF.manifestDataRejection(
        `manifest "${manifest.id}" holds no list for ` +
          `exposed module "${exposeKey}" (lists["${exposeKey}"] is missing).`,
        entryId
      );
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-if-fetch-list
    // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-return-contract-output
    return this.buildListSharedDepBlobUrls(
      manifest,
      baseUrl,
      entryId,
      entryList,
      exposeChunkFilename,
      ledger,
      requestOnly
    );
  }

  /**
   * Resolve `metaData.sharedBase` against the resolved asset base directory,
   * normalised to a directory, and require an http(s) URL. When the manifest
   * declares no `sharedBase`, the shared base is the asset base. The
   * refusal is pure parsing and issues no request, so a load runs it before
   * any request of the load, the stylesheet preloads included.
   */
  private resolveSharedBaseDirectory(
    manifest: MfManifest,
    baseUrl: string,
    entryId: string
  ): string {
    let assetBase = baseUrl;
    const sharedBase = manifest.metaData.sharedBase;
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-shared-base
    if (sharedBase !== undefined) {
      const resolvedBase =
        typeof sharedBase === 'string' &&
        !sharedBase.startsWith('//') &&
        !AssetBaseUrl.hasUnsafeCharacter(sharedBase)
          ? AssetBaseUrl.parse(sharedBase, baseUrl)
          : undefined;
      if (resolvedBase === undefined || !/^https?:$/i.test(resolvedBase.protocol)) {
        throw MfeHandlerMF.manifestDataRejection(
          `manifest.metaData.sharedBase "${String(sharedBase)}" does not ` +
            'resolve to an http(s) URL: shared-file locations cannot be ' +
            'resolved against it.',
          entryId
        );
      }
      assetBase = AssetBaseUrl.directory(resolvedBase);
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-shared-base
    return assetBase;
  }

  /**
   * Refuse, before any request of the load, the manifest data the fetch-list
   * round depends on: every unit location must resolve to a URL against the
   * shared base directory, and the exposed module's list, every lazy and
   * pattern list it reaches included, must name only content identities the
   * unit table holds and own-chunk locations that resolve against the asset
   * base. Pure parsing of the manifest: the caller runs it after
   * `resolveSharedBaseDirectory` and before `preloadStylesheets`, so a
   * manifest the handler refuses issues no request of the load, the
   * stylesheet preloads included.
   */
  private assertListUnitsResolvable(
    manifest: MfManifest,
    assetBase: string,
    entryList: SharedDepFetchList,
    baseUrl: string,
    entryId: string
  ): void {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-location
    // Every unit location is a manifest field: a refused one fails the load
    // before any request of it.
    for (const unit of manifest.units ?? []) {
      SharedAssetUrlResolver.resolve(unit.location, assetBase, entryId);
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-location
    // Every content identity the exposed module's list names, and those of
    // every lazy and pattern list it reaches, is held by the unit table: a
    // list naming one the table lacks is refused before any request of the
    // load.
    MfeHandlerMF.assertListUnitsHeld(manifest, entryList, baseUrl, entryId);
  }

  /**
   * The fetch-list path: the exposed module's list is read from the
   * registered manifest, and in one round the entry chunk's source, every
   * list unit missing from the realm text cache and the list's own chunks
   * are requested together; the units mint per load in dependency order
   * (`cpt-frontx-adr-shared-dep-reuse`). No graph discovery. The entry
   * chunk's source is returned as `entrySource`; once any request of the
   * round fails, the load issues no further request.
   */
  private async buildListSharedDepBlobUrls(
    manifest: MfManifest,
    baseUrl: string,
    entryId: string,
    entryList: SharedDepFetchList,
    exposeChunkFilename: string,
    ledger?: AttemptSourceTextLedger,
    requestOnly = false
  ): Promise<{
    urls: Map<string, string>;
    sharedDepLists: SharedDepListLoadContext;
    entrySource: Promise<string>;
  }> {
    const assetBase = this.resolveSharedBaseDirectory(manifest, baseUrl, entryId);
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-location
    // The resolver of the round: every shared-unit location of the list is
    // resolved through it, against the shared base directory. A refused
    // location has already failed the load in
    // `assertListUnitsResolvable`, before any request of it.
    const resolveAssetUrl = (location: string): string =>
      SharedAssetUrlResolver.resolve(location, assetBase, entryId);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-location
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-fetch-entry-concurrent
    // The entry module's source is requested in the same round as the
    // list's units and own chunks: every location is known from the
    // manifest alone, so the entry request waits for neither the unit batch
    // nor any minting. It is the last file the mount waits on, hence high
    // priority.
    const entrySource = this.fetchSourceText(
      MfeHandlerMF.resolveChunkUrl(baseUrl, exposeChunkFilename),
      ledger,
      'high'
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-fetch-entry-concurrent
    // The guard watches the entry request's outcome only, never its text, so
    // the closures the lazy-loader registry keeps alive hold no entry text.
    const requests = MfeHandlerMF.concurrentRequestGuard(
      entrySource.then(() => undefined)
    );
    // A failed load's gated request must not be published to the realm cache
    // either: a load joining it there would see this load's error.
    const loadCache: SharedDepTextCache = {
      get: (key) => this.sharedDepTextCache.get(key),
      set: (key, value) => {
        if (requests.failure() === undefined) {
          this.sharedDepTextCache.set(key, value);
        }
      },
      delete: (key) => this.sharedDepTextCache.delete(key),
    };
    const loader = new SharedDepListLoader(
      (url: string) => {
        // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-concurrent-failure
        // Once the load has failed, no request is issued for it — not even
        // the own request a joined fetch's rejection would lead to.
        const failed = requests.failure();
        if (failed !== undefined) return Promise.reject(failed.error);
        // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-concurrent-failure
        return this.fetchSharedText(url, ledger);
      },
      entryId,
      loadCache,
      ledger
    );
    // An own chunk of the list's `ownChunks` is requested by location
    // against the asset base through the handler source-text cache, never
    // the realm cache; the chain build joins this entry. Once the load
    // has failed no request is issued for it.
    const ownChunkTexts = new Map<string, Promise<string>>();
    // Bound to the load's minted chunks once its state exists.
    const ownChunkMinted: { has: (location: string) => boolean } = {
      has: () => false,
    };
    const requestOwnChunk = (location: string): Promise<string> => {
      if (typeof location !== 'string') {
        return Promise.reject(
          new ManifestDataLoadError(
            `fetch-list ownChunks entry ${JSON.stringify(location)} is not a string.`,
            entryId
          )
        );
      }
      const failed = requests.failure();
      if (failed !== undefined) return Promise.reject(failed.error);
      // An attempt that was released or failed issues no request of its own
      // and publishes nothing: a fetch it started could never be recorded
      // for release.
      if (ledger?.hasFailed === true) {
        return Promise.reject(MfeHandlerMF.endedAttempt(location, entryId));
      }
      // A request the load already holds for the chunk is joined rather
      // than issued again; the two spellings of one URL name one chunk.
      const url = MfeHandlerMF.resolveChunkUrl(baseUrl, location);
      const inFlight = ownChunkTexts.get(url);
      if (inFlight !== undefined) return inFlight;
      const text = this.fetchSourceText(url, ledger);
      ownChunkTexts.set(url, text);
      // A failed request leaves no hand-off behind, so a later lazy import
      // of the same chunk requests it afresh instead of re-awaiting the
      // rejected promise.
      text.catch(() => {
        if (ownChunkTexts.get(url) === text) ownChunkTexts.delete(url);
      });
      return text;
    };
    // A chunk the load already minted needs no text.
    const fetchOwnChunk = (location: string): Promise<unknown> =>
      typeof location === 'string' && ownChunkMinted.has(location)
        ? Promise.resolve(undefined)
        : requestOwnChunk(location);
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    const namedOwnChunks = new Set<string>();
    const deliverList = (list: SharedDepFetchList | undefined): void => {
      for (const location of list?.ownChunks ?? []) {
        namedOwnChunks.add(MfeHandlerMF.resolveChunkUrl(baseUrl, location));
      }
    };
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    const ctx = loader.createContext(
      manifest.units ?? [],
      manifest.lists ?? {},
      resolveAssetUrl
    );
    // The dynamic-import machinery closes over `sharedDepLists`: the
    // resolver mints dependent lists on demand through the same load's
    // context; the stub URL mints on first rewritten call.
    let unitLoaderUrl: string | undefined;
    const sharedDepLists: SharedDepListLoadContext = {
      loader,
      ctx,
      entryId,
      assetBase,
      resolveAssetUrl,
      attemptLedger: ledger,
      fetchOwnChunk,
      requestOwnChunk,
      ownChunkTexts,
      namedOwnChunks,
      deliverList,
      ownChunkMinted,
      dynamicImports: {
        loaderUrl: () => {
          if (unitLoaderUrl === undefined) {
            const registry = LazyLoaderRegistry.ensureExposed();
            const loaderId = registry.register((argument) =>
              this.resolveListImport(argument, sharedDepLists)
            );
            unitLoaderUrl = URL.createObjectURL(
              new Blob([DynamicModuleOps.buildLazyLoaderStubSource(loaderId)], {
                type: 'text/javascript',
              })
            );
          }
          return unitLoaderUrl;
        },
      },
    };
    if (requestOnly) {
      // The round of a fetch: the list's units and own chunks, together with
      // the entry module, requested and settled. No lazy list is read and no
      // lazy target requested: its round stays with its first use.
      // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-no-lazy-targets
      await requests.guard(
        Promise.all([
          loader.requestList(ctx, entryList, resolveAssetUrl, fetchOwnChunk),
          entrySource,
        ])
      );
      // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-no-lazy-targets
      // The text is in the caches a load reads; rewriting, inline-content
      // references and evaluation are the load's own steps.
      // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-stop-before-rewrite
      return { urls: ctx.specifierToBlob, sharedDepLists, entrySource };
      // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-stop-before-rewrite
    }
    const itemBytes = await requests.guard(
      loader.loadList(
        ctx,
        entryList,
        resolveAssetUrl,
        sharedDepLists.dynamicImports,
        fetchOwnChunk
      )
    );
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    deliverList(entryList);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-load-diagnostic
    this.loadDiagnostics.summarize(
      manifest.id,
      itemBytes,
      this.sharedDepTextCache
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-load-diagnostic
    return { urls: ctx.specifierToBlob, sharedDepLists, entrySource };
  }

  /**
   * Refuse, before any request of the load, a fetch list reachable from
   * `entryList` — through the keys of its `lazy` and `patterns` arrays —
   * that names a content identity the manifest's unit table does not hold
   * or an own-chunk location that is not a non-empty string resolving to a
   * URL against the asset base `baseUrl`
   * (`cpt-frontx-flow-mfe-loading-on-demand-load`, `inst-if-manifest-invalid`).
   * List keys are not re-checked: the type system enforced their forms at
   * registration, and a key naming no list — one only the object prototype
   * answers among them — is a lazy target a lookup does not find.
   */
  private static assertListUnitsHeld(
    manifest: MfManifest,
    entryList: SharedDepFetchList,
    baseUrl: string,
    entryId: string
  ): void {
    const held = new Set((manifest.units ?? []).map((unit) => unit.contentHash));
    const lists = manifest.lists ?? {};
    const visited = new Set<SharedDepFetchList>();
    const pending = [entryList];
    for (let list = pending.pop(); list !== undefined; list = pending.pop()) {
      if (visited.has(list)) continue;
      visited.add(list);
      // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-items
      for (const hash of list.units) {
        if (!held.has(hash)) {
          throw MfeHandlerMF.manifestDataRejection(
            `a fetch list of manifest "${manifest.id}" names content identity ` +
              `${hash}, which the manifest's unit table does not hold.`,
            entryId
          );
        }
      }
      // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-items
      // Own-chunk locations resolve like an `exposes` entry: a
      // non-empty string, a path against `publicPath` or an absolute
      // http(s) URL. A refused one fails the load before any request.
      // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-own-chunks
      for (const location of list.ownChunks) {
        if (typeof location !== 'string' || location === '') {
          throw MfeHandlerMF.manifestDataRejection(
            `a fetch list of manifest "${manifest.id}" has ownChunks entry ` +
              `${JSON.stringify(location)}, which is not a non-empty string.`,
            entryId
          );
        }
        if (AssetBaseUrl.parse(location, baseUrl) === undefined) {
          throw MfeHandlerMF.manifestDataRejection(
            `a fetch list of manifest "${manifest.id}" has ownChunks entry ` +
              `"${location}", which does not resolve to a URL against the ` +
              `asset base location "${baseUrl}".`,
            entryId
          );
        }
      }
      // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-own-chunks
      // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-lazy-lists
      for (const key of [...(list.lazy ?? []), ...(list.patterns ?? [])]) {
        // A list is held under its key as written, whatever the key's
        // form: a target location or a bare specifier.
        // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-bare-lazy-keys
        // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-pattern-lists
        const nested = SharedDepListLoader.listUnder(lists, key);
        if (nested !== undefined) pending.push(nested);
        // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-pattern-lists
        // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-bare-lazy-keys
      }
      // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-emit-lazy-lists
    }
  }

  /**
   * The resolver behind every `__frontx_lazy(...)` call minted into a
   * list item of this load: the argument names the calling item's
   * location and the requested path. A bare path a unit of the table
   * answers is its own key, and any other bare path names no list; a
   * location path is held to the shared-unit location rules and resolves
   * to the target's URL, keyed against the shared base, and one that
   * resolves to no URL names no list
   * (`inst-lai-resolve-relative-path`, `inst-lai-find-target-list`).
   */
  // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-when-exercised
  private resolveListImport(
    argument: string,
    sharedDepLists: SharedDepListLoadContext
  ): Promise<string> {
    const { loader, ctx, entryId } = sharedDepLists;
    const fail = (detail: string): Promise<string> =>
      Promise.reject(new ManifestDataLoadError(detail, entryId));
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    const split = UnitDynamicImportRewriter.splitCallerArgument(argument);
    if (split === undefined) {
      return fail(`__frontx_lazy: unresolvable argument '${argument}'`);
    }
    const { caller, path } = split;
    const noList = (target: string): Promise<string> =>
      fail(
        `__frontx_lazy: '${target}', imported by shared unit '${caller}', ` +
          `matches no lazy-target or pattern fetch list of the load for ` +
          `'${entryId}'; a lazy target with no list cannot be loaded.`
      );
    const bare = MfeHandlerMF.isBareSpecifier(path);
    // A bare specifier is its own key and no base applies to it. A location
    // names a shared unit: a refused one fails only this lazy import, before
    // any request, and the per-load map gains no entry.
    let key = path;
    let targetUrl: string | undefined;
    if (!bare) {
      const target = SharedLazyTarget.resolve(
        path,
        MfeHandlerMF.callerUrl(ctx, caller),
        sharedDepLists.assetBase
      );
      if ('refusal' in target) {
        return fail(
          `__frontx_lazy: argument '${path}' of shared unit '${caller}' ` +
            `${target.refusal}; the lazy import is refused for '${entryId}'.`
        );
      }
      // An argument that resolves to no URL cannot be keyed.
      if ('unresolvable' in target) return noList(path);
      key = target.key;
      targetUrl = target.url;
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
    // A bare argument resolves as a bare specifier only when a unit of the
    // table answers it, as for the microfrontend's own code; any other one
    // names no list, and no request is issued for it.
    if (bare && !ctx.declaredSpecifiers.has(path)) return noList(path);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-cached
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-return-cached
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-bare-cached
    const minted =
      targetUrl === undefined
        ? ctx.specifierToBlob.get(key)
        : loader.blobForUrl(ctx, targetUrl);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-bare-cached
    if (minted !== undefined) return Promise.resolve(minted);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-return-cached
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-cached
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    // The computed key is matched by exact string equality, never
    // normalized: a list held under another spelling is not found.
    const hasList = ctx.dependentLists.has(key);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-no-list
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-no-list-fail
    if (!hasList) return noList(key);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-no-list-fail
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-no-list
    // A shared-unit target requests no own chunk: its unit joins the
    // list's round.
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
    return this.runLazyOperation(entryId, key, sharedDepLists.attemptLedger, () =>
      MfeHandlerMF.resolveListedTarget(sharedDepLists, key, targetUrl)
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-when-exercised

  /**
   * The URL of the calling list item, against which its relative lazy
   * argument resolves. The caller is a unit of the table — the minted call
   * names the item's own location — and the load resolved every unit
   * location before its first request, so this resolution is not refused.
   */
  private static callerUrl(ctx: SharedDepListContext, caller: string): string {
    return ctx.resolveUrl(caller);
  }

  /**
   * Resolve a target through the lazy list held under `key`: the list's
   * round runs, then the blob answering the target is read — the item at
   * `targetUrl` for a location, the unit answering the specifier for a
   * bare key (`targetUrl` undefined).
   */
  private static resolveListedTarget(
    sharedDepLists: SharedDepListLoadContext,
    key: string,
    targetUrl: string | undefined
  ): Promise<string> {
    const { loader, ctx, resolveAssetUrl, entryId } = sharedDepLists;
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-fetch-lazy-chunk
    return loader
      .resolveDependent(
        ctx,
        key,
        resolveAssetUrl,
        sharedDepLists.dynamicImports,
        sharedDepLists.fetchOwnChunk
      )
      // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-fetch-lazy-chunk
      .then(() => {
        // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
        sharedDepLists.deliverList(ctx.dependentLists.get(key));
        // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
        const blob =
          targetUrl === undefined
            ? ctx.specifierToBlob.get(key)
            : loader.blobForUrl(ctx, targetUrl);
        if (blob === undefined) {
          throw new EvaluationLoadError(
            `__frontx_lazy: the list of '${key}' minted no blob for the ` +
              'import target.',
            entryId
          );
        }
        return blob;
      });
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
  }

  // ---- Blob URL chain creation ----

  /**
   * Recursively create blob URLs for a module and all its static dependencies.
   *
   * Processes dependencies depth-first so that when a module's imports are
   * rewritten, all its dependencies already have blob URLs in the shared map.
   * Common dependencies are processed once per load (shared blobUrlMap).
   *
   * Concurrent calls for the same filename are deduplicated via the inFlight
   * map — callers await the same promise rather than returning early with no
   * result. This prevents a race where sibling ESM modules with top-level
   * await, and the sibling fan-out in {@link createBlobUrlChainInternal},
   * trigger overlapping resolution for the same dependency;
   * {@link resolveLazyChunk} is the current beneficiary that actually calls
   * back into this method from outside the static-import recursion.
   *
   * Cycle detection is tracked on the shared `inFlight` entry rather than on
   * any single call's recursion path, because the path a cycle is *detected*
   * on is not necessarily the path it was *created* on. A linear cycle
   * (chunk A imports B, B imports A) is visible on one call stack and a
   * simple "have I already seen this filename on my own way down" check
   * catches it. A cycle that closes across two independent branches does
   * not stay on one call stack: if a diamond (E imports A and B; A imports
   * C; B imports C; C imports back to B) fans A and B out concurrently, C is
   * reached only via A's path, so a plain per-call ancestor set never
   * contains "B" when C statically imports it — B was never on that
   * particular branch. Meanwhile B is independently blocked joining C's
   * `inFlight` promise (ordinary, legitimate dedup, not yet a cycle), so B
   * and C now await each other with no rejection, no timeout, and no retry
   * path (the `loadCache` entry never settles).
   *
   * `ancestors` is therefore not a per-call snapshot: it *is* the mutable
   * lineage stored on the filename's own `inFlight` entry (see
   * `LoadBlobState.inFlight`), threaded live through the recursion that
   * builds that filename's dependencies. When a second branch joins an
   * already in-flight filename instead of constructing it, that branch
   * contributes its own lineage into the joined entry's lineage before
   * awaiting it (synchronously, with no `await` between the check and the
   * contribution — the same discipline the `blobUrlMap`/`inFlight`
   * check-then-set already relies on, which is also why this method stays
   * non-`async`). Because the lineage object is shared by reference, that
   * contribution is visible the moment the joined filename's own
   * construction next reads it — including when it later closes the cycle
   * by requesting a dependency that is now present in its own (grown)
   * lineage. In the diamond above: B joining C's promise contributes B's
   * lineage into C's entry; when C's construction goes on to request B, its
   * own lineage now contains "B", the ordinary ancestor check fires, and C
   * fails the chain build instead of joining B's promise. A detected cycle
   * is fatal here: there is no order in which the
   * blob URLs on a cycle could be minted, and the alternative — leaving the
   * cycle-closing specifier pointing at a plain chunk URL — would evaluate
   * that module, and its whole origin-resolved subgraph, outside the load's
   * isolated graph.
   */
  // @cpt-algo:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1
  private createBlobUrlChain(
    loadState: LoadBlobState,
    filename: string,
    build: ChainBuildState,
    ancestors: ReadonlySet<string> = new Set()
  ): Promise<void> {
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-check-map
    if (loadState.blobUrlMap.has(filename)) {
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-mapped
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-mapped
      return Promise.resolve();
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-mapped
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-mapped
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-check-map

    // Check for a cycle on this call's own recursion path BEFORE consulting
    // `inFlight` — `filename` being an ancestor here means its `inFlight`
    // entry (if any) is the very promise this call would otherwise block
    // on, which is the deadlock this guard exists to avoid. This alone only
    // catches a cycle that stays on one call stack; the `inFlight`-join
    // branch below (see the class-level doc comment) covers a cycle that
    // closes across two branches that fanned out independently.
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-check-ancestor-cycle
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-ancestor-cycle
    if (ancestors.has(filename)) {
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-ancestor-cycle
      // Reject rather than await: returning the rejection (instead of
      // awaiting anything) is what keeps liveness — no circular wait is
      // created, and the rejection propagates through the sibling
      // `Promise.allSettled` scan into `build.failed`.
      return Promise.reject(
        this.onDependencyCycleDetected(
          loadState,
          build,
          filename,
          ancestors,
          'own lineage'
        )
      );
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-ancestor-cycle
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-ancestor-cycle
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-check-ancestor-cycle

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-check-inflight
    const existing = loadState.inFlight.get(filename);
    if (existing) {
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-inflight
      // A join, not a fresh construction: `filename` is already being built
      // by another branch. Check membership against the union of our own
      // lineage and the entry's recorded lineage before committing to await
      // it — if either already names `filename`, awaiting it would close a
      // cycle back onto ourselves. This is a defensive companion to the
      // ancestor check above, which only sees `filename` if it was
      // literally on the caller's own path; here `filename` could instead
      // have arrived via a contribution from some third branch.
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-join-lineage-union
      const union = new Set(ancestors);
      for (const inherited of existing.lineage) union.add(inherited);
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-join-lineage-union
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-join-cycle
      if (union.has(filename)) {
        // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-join-cycle
        // Same treatment as the own-lineage case, and for the same reason:
        // reject without awaiting the joined entry, so the cross-branch
        // circular wait is never entered.
        return Promise.reject(
          this.onDependencyCycleDetected(
            loadState,
            build,
            filename,
            union,
            'joined lineage'
          )
        );
        // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-join-cycle
      }
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-join-cycle
      // Contribute our own lineage into the joined entry before awaiting it
      // (synchronously — no `await` between the check above and this), so
      // that if the joined filename's own construction later requests
      // something in our lineage, it can detect that as the cycle it is.
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-contribute-lineage
      for (const inherited of ancestors) existing.lineage.add(inherited);
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-contribute-lineage
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-inflight
      return this.joinInFlightConstruction(
        loadState,
        filename,
        build,
        ancestors,
        existing
      );
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-inflight
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-inflight
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-check-inflight

    // This filename's own lineage starts as a copy of the caller's — it is
    // then threaded (by reference, mutably) through the construction below
    // and into every dependency it recurses into, so a later join can
    // contribute into it and this construction will see that contribution
    // the next time it reads its own lineage (see the class-level doc
    // comment for why that liveness is what makes cross-branch cycles
    // detectable).
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-register-inflight
    const lineage = new Set(ancestors);
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-register-inflight

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-settle-drop-inflight
    // The `inFlight` entry is a join point for a construction still in
    // progress, not a record that one happened — `blobUrlMap` is the only
    // durable record. Three paths inside `createBlobUrlChainInternal`
    // resolve WITHOUT minting a blob URL (the build already failed on
    // entry, it failed while this fetch was in flight, or it failed in a
    // sibling subtree), and a rejection leaves nothing behind either. An
    // entry left in `inFlight` after any of those settles is a settled
    // promise that produced nothing: every later request for the filename
    // joins it, resolves immediately, never re-fetches, and then finds no
    // `blobUrlMap` entry. Dropping the entry on settle-without-a-blob-URL
    // is what lets a later build re-attempt the construction. It does
    // nothing for a caller that had ALREADY joined the promise before it
    // settled — that case is handled on the join side, by
    // {@link joinInFlightConstruction}.
    // Identity-checked against the wrapped promise below, so a construction
    // that settles late cannot delete an entry a NEWER request already
    // registered for the same filename.
    const dropIfUnproductive = (): void => {
      if (loadState.blobUrlMap.has(filename)) return;
      if (loadState.inFlight.get(filename)?.promise === promise) {
        loadState.inFlight.delete(filename);
      }
    };
    // The wrapped promise — not the raw construction — is what goes into
    // `inFlight`, so a joining caller cannot observe the construction as
    // settled before the entry has been pruned.
    const promise = this.createBlobUrlChainInternal(
      loadState,
      filename,
      build,
      lineage
    ).then(
      () => {
        dropIfUnproductive();
      },
      (error: unknown) => {
        dropIfUnproductive();
        throw error;
      }
    );
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-register-inflight
    loadState.inFlight.set(filename, { promise, lineage });
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-register-inflight
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-settle-drop-inflight
    return promise;
  }

  /**
   * Await a construction another branch already had in flight, then verify
   * it actually produced something — and construct it ourselves if it did
   * not.
   *
   * An `inFlight` entry is a join point for a construction in progress, not
   * a record that one succeeded: the entry's construction can settle
   * cleanly without minting a blob URL (a sibling of ITS build failed and it
   * abandoned the chunk — see `inst-settle-drop-inflight`). Dropping the unproductive entry helps the
   * NEXT requester, but not one that already joined the promise: that
   * joiner would resume, find no `blobUrlMap` entry for the filename, and
   * fail its own load at {@link relativeImportBlob} for a chunk nothing
   * ever tried to build on its behalf.
   *
   * So the joiner re-attempts the construction inside its OWN build. By the
   * time this resumes, the entry it joined has already been pruned —
   * `dropIfUnproductive` runs inside the `.then` of the very promise
   * awaited here, so it cannot race the re-attempt — and the recursive call
   * re-enters {@link createBlobUrlChain} with this requester's own
   * `ancestors`, so the re-attempt is subject to the same lineage cycle
   * checks as any other request and cannot reintroduce a circular wait.
   *
   * The re-attempt is skipped when this build has itself failed: the absence
   * from `blobUrlMap` is then this build's own outcome, not a hole left by
   * someone else's.
   */
  private async joinInFlightConstruction(
    loadState: LoadBlobState,
    filename: string,
    build: ChainBuildState,
    ancestors: ReadonlySet<string>,
    joined: InFlightChainEntry
  ): Promise<void> {
    await joined.promise;
    if (loadState.blobUrlMap.has(filename)) return;
    if (build.failed) return;
    return this.createBlobUrlChain(loadState, filename, build, ancestors);
  }

  /**
   * The single point at which a detected dependency cycle becomes a
   * failure — both detection sites in {@link createBlobUrlChain} route
   * through here, and a future mechanism that could actually LOAD a cyclic
   * graph (a per-load naming layer) substitutes here rather than reopening
   * either site's check-then-set region.
   *
   * Returns the error rather than throwing it, so the callers can reject
   * without awaiting anything and without becoming `async` — the
   * `blobUrlMap`/`inFlight` check-then-set in {@link createBlobUrlChain}
   * must stay synchronous.
   *
   * The diagnostic IS the report: the condition is fatal, so a console
   * warning alongside it would be noise. It is raised once per chunk per
   * chain build, since several branches can reach the same cycle before
   * `build.failed` is observed by all of them.
   */
  private onDependencyCycleDetected(
    loadState: LoadBlobState,
    build: ChainBuildState,
    filename: string,
    lineage: ReadonlySet<string>,
    detectedVia: string
  ): ManifestDataLoadError {
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-diagnose-cycle
    const alreadyReported = build.reportedCycles.has(filename);
    build.reportedCycles.add(filename);
    const message = alreadyReported
      ? `dependency cycle: chunk '${filename}' — already diagnosed for this ` +
        'chain build by the branch that reached the cycle first.'
      : `dependency cycle: chunk '${filename}' is already in the ` +
        `${detectedVia} of the branch requesting it (${[...lineage].join(' → ')}). ` +
        'A cyclic chunk graph has no order in which per-load blob URLs ' +
        'could be minted, and resolving the cycle-closing import from its ' +
        "origin URL would evaluate that module outside this load's " +
        'isolated graph. Rebuild the microfrontend so that its chunk graph ' +
        'is acyclic.';
    return new ManifestDataLoadError(message, loadState.entryId);
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-diagnose-cycle
  }

  private async createBlobUrlChainInternal(
    loadState: LoadBlobState,
    filename: string,
    build: ChainBuildState,
    ancestors: ReadonlySet<string>
  ): Promise<void> {
    // A sibling elsewhere in THIS build already failed — stop before issuing
    // further fetches for work this build will never use. Scoped to
    // `build` (this one chain-build), not `loadState` (the whole
    // load) — see `ChainBuildState`.
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-failed-at-entry
    if (build.failed) {
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-failed-at-entry
      return;
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-failed-at-entry
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-failed-at-entry

    // Portable shared dep chunks use absolute URLs (resolved at generation time
    // to a canonical shared base). Use as-is to ensure sourceTextCache dedup.
    const chunkUrl = MfeHandlerMF.resolveChunkUrl(loadState.baseUrl, filename);
    let source: string;
    {
      // The entry chunk's text is this load's own early request, taken
      // directly rather than looked up by URL (`inst-md-fetch-entry-concurrent`).
      const seeded =
        filename === loadState.entryChunkFilename
          ? loadState.entrySource
          : undefined;
      if (seeded !== undefined) loadState.entrySource = undefined;
      // An own chunk the list's `ownChunks` prefetched is taken from the
      // load's own map, not looked up in the shared handler cache. A named
      // chunk whose prefetched text an earlier, failed build consumed or
      // dropped is obtained again through the handler source-text cache,
      // under the load's request gates.
      const shared = loadState.sharedDepLists;
      const taken =
        seeded ??
        shared?.ownChunkTexts.get(chunkUrl) ??
        shared?.requestOwnChunk(chunkUrl);
      shared?.ownChunkTexts.delete(chunkUrl);
      source =
        taken !== undefined
          ? await taken
          : await this.fetchSourceText(chunkUrl, loadState.attemptLedger);
    }

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-failed-after-fetch
    if (build.failed) {
      // Re-check after the `await` above: another branch of THIS build may
      // have failed while this fetch was in flight.
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-failed-after-fetch
      return;
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-failed-after-fetch
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-failed-after-fetch

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-parse-static-imports
    // The chunk is read once: the dependencies, every rewrite and every
    // survivor check below work from this scan's records.
    const scan = DynamicImportScan.scan(source);
    const deps = this.staticImportFilenames(scan.imports, filename, loadState.baseUrl);
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-parse-static-imports

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-fanout-siblings
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-for-each-dep
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-recurse-dep
    // Siblings are fanned out concurrently instead of being awaited
    // serially one at a time — a sibling's entire recursive subtree does
    // not block the next sibling from starting. The fan-out itself is
    // deliberately unbounded: every own-chunk request was issued in the
    // load's one round, so the fan-out adds no request. Cross-sibling / cross-load dedup for a shared
    // filename still holds because `createBlobUrlChain`'s check-then-set
    // against `blobUrlMap`/`inFlight` is synchronous (the method itself is
    // not `async`, so no other call can interleave between the check and
    // the `inFlight.set`); two siblings requesting the same filename settle
    // on one underlying fetch/chain. Dispatching with `map` keeps those
    // check-then-sets in declaration order.
    //
    // `ancestors` here is `loadState.inFlight.get(filename)!.lineage` — the
    // same mutable object passed down from `createBlobUrlChain` — so any
    // contribution another branch made into it while this fetch was
    // in-flight (see that method's join branch) is already visible.
    // `childAncestors` copies it and adds `filename` itself so a dependency
    // that cycles back here is detected by the plain ancestor check.
    const childAncestors = new Set(ancestors);
    childAncestors.add(filename);
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    // A static own-chunk import neither named by a list the load delivered
    // (`namedOwnChunks`) nor already built or being built was omitted by the
    // list: the load fails as manifest data, before any request is issued
    // for it.
    const omitted = this.findOmittedOwnChunk(loadState, deps);
    if (omitted !== undefined) {
      build.failed = true;
      throw new ManifestDataLoadError(
        `list '${build.listKey ?? loadState.listOrigin?.key ?? ''}' of manifest ` +
          `'${loadState.listOrigin?.manifestId ?? ''}' omits own chunk ` +
          `${omitted}, reached from ${filename}`,
        loadState.entryId
      );
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    const settled = await Promise.allSettled(
      deps.map((dep) =>
        this.createBlobUrlChain(loadState, dep, build, childAncestors)
      )
    );
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-recurse-dep
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-for-each-dep
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-fanout-siblings

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-first-failure-declaration-order
    // Deterministic error surfacing: report the first failing dependency in
    // its declaration order, matching the pre-concurrency sequential loop's
    // error semantics rather than whichever sibling lost the race in
    // wall-clock time. `Promise.allSettled` preserves input order, so this
    // scan is unaffected by which sibling settled first.
    const failure = settled.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-first-failure-declaration-order
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-sibling-failed
    if (failure) {
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-build-failure
      build.failed = true;
      throw failure.reason;
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-build-failure
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-sibling-failed
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-failed-elsewhere
    if (build.failed) {
      // A sibling outside this call's own subtree, but within THIS build,
      // already failed: stop here rather than minting a blob URL this
      // build will never use.
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-failed-elsewhere
      return;
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-failed-elsewhere
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-failed-elsewhere

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-rewrite-static
    // Each static relative specifier binds to the blob of the chunk it
    // names; a bare specifier binds to the pre-built shared dep blob URL
    // map (from "react" → from "blob:xxx").
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-rewrite-lazy-specifiers
    // A lazy target's chunks take the references the parent load's
    // per-load map holds, the same map the entry chunk took.
    const replacements = new Map<string, string>();
    for (const { specifier } of scan.imports) {
      const blob = MfeHandlerMF.isRelativeSpecifier(specifier)
        ? this.relativeImportBlob(specifier, loadState, filename)
        : loadState.sharedDepBlobUrls.get(specifier);
      if (blob !== undefined) replacements.set(specifier, blob);
    }
    const edits = DynamicModuleOps.specifierEdits(source, scan.imports, replacements);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-rewrite-lazy-specifiers
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-rewrite-static

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-rewrite-meta-url
    // A blob-evaluated chunk's `import.meta.url` is a `blob:` URL, which breaks
    // relative URL resolution; the chunk's resolved HTTP location restores it.
    edits.push(...ImportMetaUrlRewriter.edits(scan.metaUrls, chunkUrl));
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-rewrite-meta-url

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-rewrite-shared
    // The records no replacement names are what the rewrite left unbound.
    const surviving = scan.imports.filter(
      (record) => !replacements.has(record.specifier)
    );
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-rewrite-shared

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-assert-own-no-bare-specifier
    const ownSurvivor = SharedDepSpecifierScan.findSurvivingDeclared(
      surviving,
      loadState.declaredSpecifiers
    );
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-assert-own-no-bare-specifier
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-own-bare-specifier
    if (ownSurvivor !== undefined) {
      // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-own-bare-specifier
      build.failed = true;
      throw new ManifestDataLoadError(
        `own chunk '${filename}' still imports the bare specifier ` +
          `'${ownSurvivor}' after rewriting, for microfrontend ` +
          `'${loadState.entryId}'. Every declared specifier must resolve ` +
          'to a blob URL; no unit of the load answers it.',
        loadState.entryId
      );
      // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-own-bare-specifier
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-own-bare-specifier
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-warn-own-undeclared-specifier
    for (const specifier of SharedDepSpecifierScan.findUndeclaredWellFormedSpecifiers(
      surviving,
      loadState.declaredSpecifiers
    )) {
      console.warn(
        `own chunk '${filename}' imports '${specifier}', which the ` +
          `manifest does not declare, for microfrontend ` +
          `'${loadState.entryId}'. This specifier cannot resolve inside an ` +
          'isolated module. The load proceeds — this is a diagnostic only.'
      );
    }
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-warn-own-undeclared-specifier

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-lazy-ref
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-inject-lazy-stub
    // Inject the per-load `__frontx_lazy` loader stub at the top of the chunk
    // when the chunk references it. The stub is the runtime half of ADR-0012:
    // a build-time AST transform rewrote every dynamic `import('./X')` to
    // `__frontx_lazy('./X')`; the loader stub closes over this load's resolver
    // and routes those calls through the parent load's blob URL chain so
    // lazy chunks inherit the same `sharedDepBlobUrls` as the entry chunk.
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-inject-stub
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-rewrite-nested-lazy
    let rewritten = SourceSplice.apply(source, edits);
    // Every chunk of the load that references the ABI — a lazy target's
    // nested calls included — takes a `__frontx_lazy` that imports the same
    // per-load loader stub and tags each call with this chunk's own
    // location, so the path resolves against the chunk that makes the call.
    if (rewritten.includes('__frontx_lazy(')) {
      const loaderUrl = this.ensureLazyLoaderUrl(loadState);
      rewritten =
        UnitDynamicImportRewriter.callerBinding(rewritten, loaderUrl, filename) +
        rewritten;
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-rewrite-nested-lazy
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-inject-stub
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-inject-lazy-stub
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-if-lazy-ref

    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-create-blob
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-complete
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-mint-lazy-blob
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-mint-serialised
    // A mint is one synchronous step — the dependencies this chunk imports
    // are minted before it, and nothing interleaves between creating the
    // reference and recording it — so one load's mints never overlap while
    // its fetches stay concurrent.
    const blob = new Blob([rewritten], { type: 'text/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    loadState.blobUrlMap.set(filename, blobUrl);
    // The minted chunk's prefetched text has no further reader.
    loadState.sharedDepLists?.ownChunkTexts.delete(chunkUrl);
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-mint-serialised
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-mint-lazy-blob
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-return-complete
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-create-blob
  }

  /**
   * The first dependency of a chunk, in declaration order, that no list the
   * load delivered names and no branch has built or started: an own chunk
   * its list omits. The record of named chunks lasts as long as the load, so
   * a chunk whose text a failed build consumed is still a named one. Applies
   * on the fetch-list path only.
   */
  private findOmittedOwnChunk(
    loadState: LoadBlobState,
    deps: readonly string[]
  ): string | undefined {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    const named = loadState.sharedDepLists?.namedOwnChunks;
    if (named === undefined || loadState.listOrigin === undefined) return undefined;
    return deps.find(
      (dep) =>
        !loadState.blobUrlMap.has(dep) &&
        !loadState.inFlight.has(dep) &&
        !named.has(MfeHandlerMF.resolveChunkUrl(loadState.baseUrl, dep))
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
  }

  // ---- Lazy-import ABI runtime resolver (ADR-0012) ----

  /**
   * Mint (lazily) and return this load's `__frontx_lazy` loader stub blob URL.
   *
   * The stub is a tiny ESM module that re-exports a `__frontx_lazy` function
   * closed over this load's resolver id. Vendor MFE chunks transformed by
   * the build plugin reference `__frontx_lazy` as an imported binding from
   * this stub URL — that import is injected at the top of every chunk that
   * uses the identifier (see {@link createBlobUrlChainInternal}).
   *
   * Stub URL is per-load (sibling loads get distinct stubs) and never
   * revoked — per ADR-0011 + ADR-0012 the stub joins the parent load's
   * blob URL chain and shares its page-lifetime invariant.
   */
  // @cpt-algo:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1
  private ensureLazyLoaderUrl(loadState: LoadBlobState): string {
    if (loadState.lazyLoaderUrl !== undefined) return loadState.lazyLoaderUrl;

    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-mint-stub
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-mint-lazy-stub
    const registry = LazyLoaderRegistry.ensureExposed();
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-lazy-exercised
    // @cpt-begin:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-resolve-lazy-chunks
    // Each call exercised in a loaded chunk reaches this load's resolver,
    // so the lazy target joins this load's isolated graph.
    const loaderId = registry.register((path) => this.resolveLazyChunk(path, loadState));
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-resolve-lazy-chunks
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-if-lazy-exercised

    // The stub uses the `resolve` this copy publishes ({@link LazyLoaderRegistry})
    // to reach the host-side resolver. Returning
    // a `Promise<Module>` mirrors the original `import()` semantic so the
    // caller's transformed code (`__frontx_lazy('./X').then(m => m.X)`) keeps
    // working unchanged. The source text is built in the audited trust
    // kernel (`buildLazyLoaderStubSource` in `mf-dynamic-module-ops.ts`)
    // rather than here, so it stays the sole site that writes dynamic-import
    // text — see that function's doc comment for why.
    const stubSource = DynamicModuleOps.buildLazyLoaderStubSource(loaderId);

    const blob = new Blob([stubSource], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    loadState.lazyLoaderUrl = url;
    return url;
    // @cpt-end:cpt-frontx-flow-mfe-loading-on-demand-load:p1:inst-mint-lazy-stub
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-mint-stub
  }

  /**
   * Resolve a vendor-relative lazy-import path to a per-load blob URL.
   *
   * The vendor's compiled chunk emits `__frontx_lazy('./LayoutElements-X.js')`
   * (sibling chunk reference — Rollup constant-folds the path to a hashed
   * filename relative to the importing chunk's directory). All MFE chunks
   * share a single output directory, so the path resolves to a filename
   * under `loadState.baseUrl`.
   *
   * The chunk is then funneled through {@link createBlobUrlChain}, which
   * fetches its source (via the URL-keyed `sourceTextCache`), recursively
   * rewrites bare specifiers + nested `__frontx_lazy()` calls (the static-
   * chain path takes care of both), mints a blob URL in this load's
   * `blobUrlMap`, and returns. Subsequent `__frontx_lazy(...)` calls for the
   * same path within the same load reuse the cached blob URL.
   *
   * This call site runs after `load()` has already resolved (the caller is
   * runtime code inside an already-mounted MFE, not the initial load
   * chain), so it has no static-import ancestor path to seed
   * `createBlobUrlChain`'s lineage with — the host-side registry this stub
   * calls through (see {@link ensureLazyLoaderUrl}) does not thread the
   * calling chunk's own filename back to us, so it genuinely cannot be
   * determined here. Seeding with the entry chunk instead still gives
   * `createBlobUrlChain` a non-empty starting lineage to grow from, which is
   * what the cross-branch join/contribute mechanism it implements needs to
   * detect a cycle between two lazy chunks triggered concurrently and
   * cross-referencing each other — the same shape of deadlock the
   * class-level doc comment on {@link createBlobUrlChain} describes for the
   * static-import case, reachable here too because this does not start a
   * disconnected, empty lineage against the load's shared `inFlight` map.
   */
  private async resolveLazyChunk(
    argument: string,
    loadState: LoadBlobState
  ): Promise<string> {
    // A call made by a compiled chunk of this load names that chunk
    // (`UnitDynamicImportRewriter.callerBinding`), and its path resolves
    // against the URL of the calling chunk or unit
    // (`inst-lai-resolve-relative-path`). An argument that names no caller
    // is the entry chunk's.
    const split = UnitDynamicImportRewriter.splitCallerArgument(argument);
    const caller = split?.caller ?? loadState.entryChunkFilename;
    const path = split?.path ?? argument;
    // A bare argument that a unit answers resolves through the list held
    // under that specifier, when one is held, and never as an own chunk;
    // any other bare argument loads as an own chunk.
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
    const shared = loadState.sharedDepLists;
    if (
      shared !== undefined &&
      MfeHandlerMF.isBareSpecifier(path) &&
      shared.ctx.declaredSpecifiers.has(path)
    ) {
      // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-bare-cached
      const minted = shared.ctx.specifierToBlob.get(path);
      if (minted !== undefined) return minted;
      // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-bare-cached
      if (shared.ctx.dependentLists.has(path)) {
        return this.runLazyOperation(shared.entryId, path, shared.attemptLedger, () =>
          MfeHandlerMF.resolveListedTarget(shared, path, undefined)
        );
      }
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-bare-specifier
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    // Any other argument resolves against the URL of the calling chunk and
    // names an own chunk, keyed relative to the asset base directory when
    // it lies under it and by its absolute `href` otherwise. An argument
    // that resolves to no URL names no target, so no list.
    let key: string;
    try {
      key = MfeHandlerMF.chunkKey(loadState.baseUrl, path, caller);
    } catch {
      throw MfeHandlerMF.ownTargetWithoutList(path, loadState.entryId);
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    return this.resolveLazyTarget(key, loadState);
  }

  /** The failure of an own lazy call whose target matches no list of the load. */
  private static ownTargetWithoutList(target: string, entryId: string): ManifestDataLoadError {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-no-list-fail
    return new ManifestDataLoadError(
      `__frontx_lazy: '${target}', imported by the microfrontend's own ` +
        'code, matches no lazy-target or pattern fetch list of the load ' +
        `for '${entryId}'; a lazy target with no list cannot be loaded.`,
      entryId
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-no-list-fail
  }

  /** A path that is neither relative, rooted nor an absolute URL. */
  private static isBareSpecifier(path: string): boolean {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    return !(
      path.startsWith('./') ||
      path.startsWith('../') ||
      path.startsWith('/') ||
      AssetBaseUrl.hasScheme(path)
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
  }

  /**
   * Resolve a lazy target named by its location relative to the asset
   * base — or an absolute URL — into this load's isolated graph.
   * Concurrent resolutions of one target share one resolution; the entry
   * is dropped once it settles so a failed import can be retried and a
   * settled one answers from the per-load map.
   */
  private resolveLazyTarget(
    filename: string,
    loadState: LoadBlobState
  ): Promise<string> {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-cached
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-return-cached
    const existing = loadState.blobUrlMap.get(filename);
    if (existing !== undefined) return Promise.resolve(existing);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-return-cached
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-cached
    const resolutions = (loadState.lazyResolutions ??= new Map());
    const joined = resolutions.get(filename);
    if (joined !== undefined) return joined;
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-through-execute
    // The resolution is one operation of the strategy, called once per
    // memoised resolution, so concurrent callers of one target share the
    // strategy's decision and its repeats.
    const resolution = this.runLazyOperation(loadState.entryId, filename, loadState.attemptLedger, () =>
      this.runLazyResolution(filename, loadState)
    );
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-through-execute
    resolutions.set(filename, resolution);
    const release = (): void => {
      if (resolutions.get(filename) === resolution) resolutions.delete(filename);
    };
    resolution.then(release, release);
    return resolution;
  }

  /**
   * Run the resolution of one lazy target. After its load has completed it
   * is one operation of the errors handling strategy; the operation adds no
   * timeout. A call of it made while a previous call is still running is
   * rejected; a failed call leaves the flag cleared, so a repeat starts
   * clean. While the load attempt that made the import is still running,
   * the resolution is part of that attempt: it runs directly, and a failure
   * fails the attempt with its typed error, which the strategy repeats as a
   * whole.
   */
  private runLazyOperation<T>(
    entryId: string,
    target: string,
    attemptLedger: AttemptSourceTextLedger | undefined,
    resolution: () => Promise<T>
  ): Promise<T> {
    if (attemptLedger !== undefined && !attemptLedger.hasSettled) {
      return new Promise<T>((resolve) => resolve(resolution())).catch((error: unknown) => {
        throw MfeHandlerMF.nameEntry(error, entryId);
      });
    }
    let running = false;
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-through-execute
    return this.config.errorsHandlingStrategy.execute(async () => {
      // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-reject-overlap
      if (running) {
        throw new MfeLoadError(
          `__frontx_lazy: the resolution of '${target}' for '${entryId}' was called again while a previous call is still running`,
          entryId
        );
      }
      running = true;
      // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-reject-overlap
      // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-safe-rerun
      try {
        return await resolution();
      } catch (error) {
        throw MfeHandlerMF.nameEntry(error, entryId);
      } finally {
        running = false;
      }
      // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-safe-rerun
    });
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-through-execute
  }

  private async runLazyResolution(
    filename: string,
    loadState: LoadBlobState
  ): Promise<string> {
    const shared = loadState.sharedDepLists;
    if (shared !== undefined) {
      await this.fetchLazyTargetLists(filename, loadState, shared);
    }

    // Fresh per-build failure token (see `ChainBuildState`) for THIS
    // lazy resolution, scoped to `loadState`. A network blip on one
    // lazy import must not latch a load-wide flag that then blocks every
    // later, otherwise-independent, lazy import on the same already-mounted
    // MFE — each call here gets its own token instead of sharing one on
    // `loadState`.
    // @cpt-begin:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-lazy-failed
    // The target's list — found above, or the load fails — is the list
    // whose `ownChunks` requested this build's own chunks.
    const build = createChainBuildState(
      undefined,
      shared !== undefined ? filename : undefined
    );
    // @cpt-end:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-lazy-failed

    // @cpt-begin:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-lazy-extend
    await this.createBlobUrlChain(
      loadState,
      filename,
      build,
      new Set([loadState.entryChunkFilename])
    );
    // @cpt-end:cpt-frontx-state-mfe-isolation-load-blob-state:p1:inst-blob-lazy-extend

    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-return-lazy-blob
    const blobUrl = loadState.blobUrlMap.get(filename);
    if (blobUrl === undefined) {
      throw new EvaluationLoadError(
        `__frontx_lazy: failed to mint blob URL for lazy chunk '${filename}'`,
        loadState.entryId
      );
    }
    return blobUrl;
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-return-lazy-blob
  }

  /**
   * The one round of a lazy target of the microfrontend's own code — a
   * literal target or a file a pattern call names: the target's own chunk,
   * the units its list names that are missing and the list's own chunks are
   * all requested together, before any response arrives. A target matching
   * no lazy or pattern list fails, with no request.
   */
  private async fetchLazyTargetLists(
    filename: string,
    loadState: LoadBlobState,
    shared: SharedDepListLoadContext
  ): Promise<void> {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    // An own chunk's list is held under the key its call computed, matched
    // by exact string equality and never normalized: a list held under
    // another spelling of the same target is not found.
    const key = filename;
    const hasList = shared.ctx.dependentLists.has(key);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-no-list
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-no-list-fail
    if (!hasList) {
      throw MfeHandlerMF.ownTargetWithoutList(filename, loadState.entryId);
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-no-list-fail
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-if-no-list
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-fetch-lazy-chunk
    // One round: the own chunk, the list's missing shared units and its
    // `ownChunks` go out in one step, none waiting for another.
    const lists = shared.loader.resolveDependent(
      shared.ctx,
      key,
      shared.resolveAssetUrl,
      shared.dynamicImports,
      shared.fetchOwnChunk
    );
    const ownChunk = shared.fetchOwnChunk(filename);
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-fetch-lazy-chunk
    const settled = await Promise.allSettled([lists, ownChunk]);
    const failure = settled.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failure) {
      // The chunk is not built after a failed round: nothing reads its
      // prefetched text, so the hand-off is not kept.
      shared.ownChunkTexts.delete(MfeHandlerMF.resolveChunkUrl(loadState.baseUrl, filename));
      throw failure.reason;
    }
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
    shared.deliverList(shared.ctx.dependentLists.get(key));
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-own-chunk-omitted
  }

  /**
   * The identity of a chunk within a load: its resolved URL — what a fetch
   * of it requests, however its location is spelled — written relative to
   * `baseUrl` when it lies under it. `importer` is the key of the chunk
   * whose import names `location`; without one, `location` resolves against
   * `baseUrl` itself. Two spellings of one URL (`./a.js` and `a.js`, an
   * explicit default port) are one chunk on the request side
   * (`cpt-frontx-algo-unit-format-contract-fetch-list-schema`,
   * `inst-location-identity`). For an own lazy target this is also the key
   * its list is looked up by, compared as an exact string with the list
   * keys as written (`cpt-frontx-algo-mfe-loading-lazy-import-abi`,
   * `inst-lai-find-target-list`).
   */
  private static chunkKey(
    baseUrl: string,
    location: string,
    importer?: string
  ): string {
    // @cpt-begin:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-location-identity
    const from =
      importer === undefined ? baseUrl : MfeHandlerMF.resolveChunkUrl(baseUrl, importer);
    const href = new URL(location, from).href;
    return href.startsWith(baseUrl) ? href.slice(baseUrl.length) : href;
    // @cpt-end:cpt-frontx-algo-unit-format-contract-fetch-list-schema:p1:inst-location-identity
  }

  /** Absolute URL of the chunk a key or location names, as a fetch requests it. */
  private static resolveChunkUrl(baseUrl: string, location: string): string {
    return new URL(location, baseUrl).href;
  }

  /**
   * A request failure raised under the entry of the load that surfaces it.
   * File requests are shared between loads, so the request layer cannot know
   * one entry: the load that surfaces the failure names its own. The class,
   * `url` and `status` are kept (the strategy classifies by class), the
   * request's error is the `cause`, and the message is the request's text
   * without its own prefix. The shared rejection is not changed, so each load
   * gets its own error; an error that already names the entry, and any other
   * error, is returned as it is.
   */
  // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
  private static nameEntry(error: unknown, entryId: string): unknown {
    if (
      !(
        error instanceof HttpStatusLoadError ||
        error instanceof InvalidResponseLoadError ||
        error instanceof NetworkLoadError
      ) ||
      error.entryTypeId === entryId
    ) {
      return error;
    }
    const prefix = `Failed to load MFE '${error.entryTypeId}': `;
    const text = error.message.startsWith(prefix) ? error.message.slice(prefix.length) : error.message;
    if (error instanceof HttpStatusLoadError) {
      return new HttpStatusLoadError(text, entryId, error, error.url, error.status);
    }
    if (error instanceof InvalidResponseLoadError) {
      return new InvalidResponseLoadError(text, entryId, error, error.url);
    }
    return new NetworkLoadError(text, entryId, error, error.url);
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure

  /**
   * The failure of a fetch asked for after its load attempt was released or
   * failed: the attempt issues no request and publishes nothing.
   */
  private static endedAttempt(url: string, entryId: string): MfeLoadError {
    return new MfeLoadError(
      `the load attempt ended before '${url}' was requested`,
      entryId
    );
  }

  /**
   * The failure state of the load's concurrent requests: the entry
   * module's request outcome and whichever list/item work {@link guard} wraps. The
   * first of them to fail names the load's error and the others' outcomes
   * are discarded; every promise the guard stops listening to gets a no-op
   * handler, so a discarded rejection never surfaces as unhandled.
   */
  // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-concurrent-failure
  private static concurrentRequestGuard(entryOutcome: Promise<void>): {
    guard<T>(work: Promise<T>): Promise<T>;
    failure(): { readonly error: unknown } | undefined;
  } {
    let failed: { readonly error: unknown } | undefined;
    const markFailed = (error: unknown): void => {
      failed ??= { error };
    };
    const entryFailure = new Promise<never>((_resolve, reject) => {
      entryOutcome.catch((error: unknown) => {
        markFailed(error);
        reject(error);
      });
    });
    entryFailure.catch(() => undefined);
    return {
      guard: <T>(work: Promise<T>): Promise<T> => {
        work.catch(markFailed);
        // One source of truth names the error: the recorded first failure,
        // even when both rejections settle in the same drain.
        return Promise.race([work, entryFailure]).catch((error: unknown) => {
          throw failed === undefined ? error : failed.error;
        });
      },
      failure: () => failed,
    };
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-concurrent-failure

  // ---- Source text fetching and parsing ----

  /**
   * Fetch the source text of one of the microfrontend's own chunks — its
   * entry module, its further and lazy chunks and the own chunks a fetch
   * list names. The handler's source-text cache holds only that own code,
   * so each URL is fetched at most once across all loads. `priority` is the
   * request's fetch priority; absent leaves the browser's default.
   */
  // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-fetch-source
  private fetchSourceText(
    absoluteChunkUrl: string,
    ledger?: AttemptSourceTextLedger,
    priority?: 'high'
  ): Promise<string> {
    const cached = this.sourceTextCache.get(absoluteChunkUrl);
    if (cached !== undefined) {
      // Joining an entry another load registered still makes this attempt a
      // waiter on it, so it belongs in the attempt's ledger.
      ledger?.record(this.sourceTextCache, absoluteChunkUrl, cached);
      return cached;
    }
    // An attempt that was released or failed issues no request and publishes
    // nothing: a fetch it started could never be recorded for release, and a
    // retry would rejoin it.
    if (ledger?.hasFailed === true) {
      return Promise.reject(MfeHandlerMF.endedAttempt(absoluteChunkUrl, absoluteChunkUrl));
    }

    const fetchPromise: Promise<string> = this.requestSourceText(
      absoluteChunkUrl,
      priority
    ).catch((error: unknown) => {
      // Only while the cache still holds THIS promise: a late rejection
      // of an abandoned attempt must not evict a retry's newer one.
      // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-release-generation-identity
      if (this.sourceTextCache.get(absoluteChunkUrl) === fetchPromise) {
        this.sourceTextCache.delete(absoluteChunkUrl);
      }
      // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-release-generation-identity
      throw error;
    });
    // The entry stays in flight until it settles: a full cache never evicts
    // a request someone is still waiting on.
    const settled = (): void => {
      this.settledSourceTexts.add(fetchPromise);
    };
    fetchPromise.then(settled, settled);

    this.sourceTextCache.set(absoluteChunkUrl, fetchPromise);
    ledger?.record(this.sourceTextCache, absoluteChunkUrl, fetchPromise);
    return fetchPromise;
  }
  // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-fetch-source

  /**
   * Fetch the source text of a shared unit. The
   * request neither reads nor populates the handler source-text cache: the
   * realm cache alone holds shared text, so the realm byte budget bounds all
   * of it. An attempt that was released or failed issues no request.
   */
  private fetchSharedText(
    absoluteUrl: string,
    ledger?: AttemptSourceTextLedger
  ): Promise<string> {
    if (ledger?.hasFailed === true) {
      return Promise.reject(MfeHandlerMF.endedAttempt(absoluteUrl, absoluteUrl));
    }
    return this.requestSourceText(absoluteUrl);
  }

  /**
   * One request for the text of `absoluteUrl`: a request that fails or a
   * non-success status raises a typed failure (the strategy decides whether
   * to repeat the attempt); an HTML answer (an SPA dev
   * server's fallback for an unknown path) is not a module and is refused.
   */
  private requestSourceText(
    absoluteUrl: string,
    priority?: 'high'
  ): Promise<string> {
    // The request starts inside a promise executor, so a `fetch` that throws
    // synchronously (an invalid URL, a patched implementation) rejects the
    // chain below instead of escaping it.
    return new Promise<Response>((resolve) => {
      resolve(
        priority === undefined
          ? fetch(absoluteUrl)
          : fetch(absoluteUrl, { priority })
      );
    })
      .then((response) => {
        if (!response.ok) {
          // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
          throw new HttpStatusLoadError(
            `HTTP ${response.status} fetching chunk source: ${absoluteUrl}`,
            absoluteUrl,
            undefined,
            absoluteUrl,
            response.status
          );
          // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
        }
        // SPA dev servers (e.g. Vite) return a 200 HTML document for unknown
        // paths. Detecting this early gives a clear error instead of a cryptic
        // SyntaxError when the HTML is imported as JavaScript.
        const contentType = response.headers.get('content-type') ?? '';
        if (contentType.includes('text/html')) {
          // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
          throw new InvalidResponseLoadError(
            `Server returned HTML for chunk URL (Content-Type: ${contentType}). ` +
              `The chunk does not exist at the expected path: ${absoluteUrl}. ` +
              'Run "npm run generate:mfe-manifests" to synchronize chunk paths with the current MFE build.',
            absoluteUrl,
            undefined,
            absoluteUrl
          );
          // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
        }
        return response.text();
      })
      .then((text) => {
        // Belt-and-suspenders: reject any response that looks like HTML regardless
        // of the Content-Type header (some servers omit or misreport it).
        if (text.trimStart().startsWith('<')) {
          throw new InvalidResponseLoadError(
            `Chunk response starts with "<" — server returned HTML instead of JavaScript: ${absoluteUrl}. ` +
              'Run "npm run generate:mfe-manifests" to synchronize chunk paths with the current MFE build.',
            absoluteUrl,
            undefined,
            absoluteUrl
          );
        }
        return text;
      })
      .catch((error: unknown) => {
        if (error instanceof MfeLoadError) {
          throw error;
        }
        // @cpt-begin:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
        throw new NetworkLoadError(
          `Network error fetching chunk source: ${absoluteUrl}: ${error instanceof Error ? error.message : String(error)}`,
          absoluteUrl,
          error instanceof Error ? error : undefined,
          absoluteUrl
        );
        // @cpt-end:cpt-frontx-algo-mfe-loading-attempt-timeout:p1:inst-lto-raise-typed-failure
      });
  }

  /**
   * The resolved filenames of the relative static imports in `records`.
   *
   * Every relative specifier (both './' and '../' prefixed) resolves
   * relative to the importing chunk's path. For example, a chunk at
   * '__federation_shared_@gears-frontx/react.js' importing '../runtime.js'
   * resolves to 'runtime.js' (relative to baseUrl). A specifier inside a
   * string or comment is never a record, so never a dependency.
   */
  private staticImportFilenames(
    records: readonly StaticImportRecord[],
    chunkFilename: string,
    baseUrl: string
  ): string[] {
    const filenames = new Set<string>();
    for (const { specifier } of records) {
      if (MfeHandlerMF.isRelativeSpecifier(specifier)) {
        filenames.add(MfeHandlerMF.chunkKey(baseUrl, specifier, chunkFilename));
      }
    }
    return [...filenames];
  }

  private static isRelativeSpecifier(specifier: string): boolean {
    return specifier.startsWith('./') || specifier.startsWith('../');
  }

  /**
   * The blob URL a relative import specifier of a chunk binds to.
   *
   * Each relative specifier is resolved against the chunk's own path to
   * produce a normalized key for the blobUrlMap lookup.
   *
   * A dependency missing from `blobUrlMap` has no sanctioned reading: it is
   * a chunk that was never built, and no case exists in which an absence is
   * deliberate, because a detected dependency cycle fails the build where
   * it is detected.
   * Emitting an origin URL for an absent dependency would silently hand
   * back a module that evaluates outside the load's isolated graph with its
   * own bare specifiers unrewritten — a far worse outcome than a
   * diagnostic, so it fails the load instead.
   *
   * Dynamic `import('<rel>')` calls are NOT bound here. A build-time AST
   * transform converts every dynamic import to `__frontx_lazy('<rel>')`
   * (ADR-0012); the loader stub injected by `createBlobUrlChainInternal`
   * routes those calls through `resolveLazyChunk`, which mints per-load
   * blob URLs that inherit the parent load's `sharedDepBlobUrls`. Eagerly
   * binding `import(...)` here would either bypass that path (loading lazy
   * chunks from origin with unrewritten bare specifiers — the failure mode
   * ADR-0012 prevents) or eagerly resolve every lazy chunk into the static
   * chain (defeating lazy semantics).
   */
  private relativeImportBlob(
    relPath: string,
    loadState: LoadBlobState,
    chunkFilename: string
  ): string {
    const resolved = MfeHandlerMF.chunkKey(loadState.baseUrl, relPath, chunkFilename);
    const blobUrl = loadState.blobUrlMap.get(resolved);
    if (blobUrl) return blobUrl;
    // @cpt-begin:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-unbuilt-dep
    throw new EvaluationLoadError(
      `Chunk '${chunkFilename}' imports '${relPath}' (resolved to ` +
        `'${resolved}'), which has no blob URL in this load — its ` +
        'construction never completed. There is no sanctioned reason for ' +
        'the absence: a detected dependency cycle fails the build where ' +
        'it is detected. Refusing to rewrite the import to its origin ' +
        "URL, which would evaluate that module outside the load's " +
        'isolated module graph.',
      loadState.entryId
    );
    // @cpt-end:cpt-frontx-algo-mfe-isolation-blob-url-chain:p1:inst-raise-unbuilt-dep
  }
}

/**
 * Confirm that a value the type system returned for a manifest id is shaped
 * like an `MfManifest`.
 *
 * The plugin's registry is keyed by opaque ids and holds every kind of schema
 * a consumer registered, so a lookup can legitimately answer with something
 * that is not a manifest at all; the load must fail on that as it would on a
 * miss rather than cache the value and fail deeper in the chain. Whether the
 * manifest's contents are themselves valid stays the plugin's responsibility.
 */
function isMfManifest(value: unknown): value is MfManifest {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'id' in value && typeof value.id === 'string' &&
    'metaData' in value && typeof value.metaData === 'object' && value.metaData !== null &&
    'exposes' in value && typeof value.exposes === 'object' && value.exposes !== null
  );
}

export { MfeHandlerMF };
