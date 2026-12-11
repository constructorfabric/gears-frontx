/**
 * MfeHandlerMF — handler-level behaviour tests.
 *
 * Covers, in file order:
 *  - the unresolved `publicPath` placeholder guard (`assertResolvedPublicPath`);
 *  - a relative `publicPath` resolving to an absolute base at load time;
 *  - chunk-source fetch concurrency: sibling fan-out, cross-caller dedup,
 *    the build-wide fetch width, cross-branch dependency cycles, the
 *    per-attempt timeout, and declaration-order failure reporting;
 *  - lazy-import isolation: one failed chain build must not poison a later
 *    independent one, sequentially or concurrently;
 *  - the hard failure for a dependency that was never built;
 *  - the per-load isolation invariant: every specifier in every minted
 *    source is an inline-content URL this load minted — no origin URL and
 *    no unrewritten bare specifier survives anywhere;
 *  - deterministic failures (cycles, refused manifest data) not being retried;
 *  - the stylesheet-injecting lifecycle wrapper staying transparent to the
 *    mount contract (mount context, synchronous rendezvous window) and
 *    keeping the stylesheets until the MFE's own unmount settles;
 *  - the gate revealing in the animation frame in which the injected
 *    stylesheets are found applied, with no `load` event needed.
 *  - `LruCache` capacity eviction and MRU re-insertion.
 *
 * On the `publicPath` guard specifically: Module Federation emits
 * `publicPath: "auto"` for any remote whose vite.config.ts does not set an
 * explicit publicPath — that literal string must never reach the fetch
 * layer as a base URL (see MfeHandlerMF.ts header comment: "No bundler
 * entry file is read" — this handler has no channel to
 * recover the real origin at runtime, so an unresolved "auto" must fail
 * loudly rather than silently building a bogus same-origin relative URL).
 */
import type { ErrorsHandlingStrategy } from '../../errors-handling/ErrorsHandlingStrategy';
import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Opt-in stub for `importBlobModule`.
 *
 * Dynamic `import()` of a `blob:` URL is unsupported under Node/vitest's
 * module loader, so a `load()` that gets all the way through its chain
 * build still rejects at the import step. Tests that need to observe a
 * SUCCESSFUL load (the timeout-recovery test below) set
 * `blobModuleStub.current` to the module the expose chunk would have
 * evaluated to; every other test leaves it `undefined` and gets the real
 * implementation, unchanged.
 */
const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock('../mf-dynamic-module-ops', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../mf-dynamic-module-ops')>();
  return {
    ...actual,
    DynamicModuleOps: class extends actual.DynamicModuleOps {
      static override async importBlobModule(
        blobUrl: string,
      ): Promise<unknown> {
        return blobModuleStub.current !== undefined
          ? Promise.resolve(blobModuleStub.current)
          : super.importBlobModule(blobUrl);
      }
    },
  };
});

import { MfeHandlerMF } from '../MfeHandlerMF';
import { newHandler } from './helpers/registered-manifest';
import { buildEntry as sharedBuildEntry, sha256Hex } from './helpers/manifest-builder';
import { LruCache } from '../LruCache';
import { MfeLoadError, StylesheetLoadError } from '../../../errors';
import type { MfeEntryMF } from '../../../types/mfe-entry-mf';
import type { MfManifest } from '../../../manifest/mf-manifest';
import { ChildMfeBridge } from '../../ChildMfeBridge';
import type { MfeMountContext } from '../../MfeHandler';
import {
  adoptAmbientInboundBridgeLink,
  popAmbientMountingBridge,
  pushAmbientMountingBridge,
  registerInboundBridgeLink,
  type InboundBridgeLink,
} from '../../../runtime/inbound-bridge-link';

// The shared-dependency source-text cache is REALM-shared
// (`RealmSharedDepTextCacheProvider.getCache`, `RealmSharedDepTextCacheProvider.ts`) — every
// `newHandler(...)` in this file, no matter the test, resolves to
// the SAME cache slot on `globalThis`, rather than each getting its own
// fresh `LruCache`. Without this reset, an earlier test's cached shared-dep
// source text (or fetch call) would leak into a later test that declares
// the identical name@version(@contentHash) key with different fixture
// text, defeating this suite's per-test isolation. Deleting the known
// rendezvous symbol in `beforeEach` AND `afterEach` guarantees no realm
// state survives from a previous test or leaks into the next one, matching
// this cache's own page-lifetime design: within one page load it is never
// cleared, but this suite is not one page load.
const SHARED_DEP_TEXT_CACHE_SYMBOL = Symbol.for(
  '@gears-frontx/mfes:shared-dep-text-cache:1'
);
function resetRealmSharedDepTextCache(): void {
  delete (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL];
}
beforeEach(resetRealmSharedDepTextCache);
afterEach(resetRealmSharedDepTextCache);

// Fixture type IDs use a mock notation rather than the real GTS strings: the
// handler treats them as opaque cache keys and error context, and MFES-1
// forbids @gears-frontx/mfes from carrying type-format literals at all.
const MANIFEST_ID = 'mock.mfe.mf_manifest.v1~test.manifest.v1';
const ENTRY_BASE_ID = 'mock.mfe.entry.v1~';
const ENTRY_ID = `${ENTRY_BASE_ID}test.entry.v1`;

function buildManifest(publicPath: string, ownChunks: string[] = []): MfManifest {
  return {
    // One id names one registered manifest; manifests that differ in
    // publicPath are distinct registered manifests.
    id: `${MANIFEST_ID}@${publicPath}`,
    metaData: {
      publicPath,
    },
    exposes: {},
    units: [],
    lists: { './lifecycle': { units: [], ownChunks } },
  } as unknown as MfManifest;
}

function buildEntry(
  manifest: MfManifest,
  exposeChunk: string = 'assets/lifecycle.js',
  css?: string[]
): MfeEntryMF {
  return sharedBuildEntry(manifest, './lifecycle', { module: exposeChunk, css });
}

/** A `Response`-shaped object satisfying `fetchSourceText`'s checks. */
function jsResponse(body: string): Response {
  return {
    ok: true,
    headers: { get: () => 'application/javascript' },
    text: () => Promise.resolve(body),
  } as unknown as Response;
}

/**
 * Builds a `fetch` mock implementation that resolves each URL against
 * `routes` (keyed by the URL's trailing path segment, e.g. 'a.js'), after an
 * optional per-route delay, and records the wall-clock time each URL was
 * first invoked (dispatch time) and how many times it was called — the
 * signal these concurrency tests assert on.
 */
function createFetchRouter(
  routes: Record<string, { body: string; delayMs?: number }>
): {
  fetchImpl: (input: string | URL | Request) => Promise<Response>;
  dispatchedAt: Map<string, number>;
  callCounts: Map<string, number>;
} {
  const dispatchedAt = new Map<string, number>();
  const callCounts = new Map<string, number>();

  const fetchImpl = (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    callCounts.set(url, (callCounts.get(url) ?? 0) + 1);
    if (!dispatchedAt.has(url)) {
      dispatchedAt.set(url, Date.now());
    }
    if (!key) {
      return Promise.reject(new TypeError(`unmocked fetch: ${url}`));
    }
    const route = routes[key];
    if (route.delayMs === undefined || route.delayMs === 0) {
      return Promise.resolve(jsResponse(route.body));
    }
    return new Promise((resolve) => {
      setTimeout(() => resolve(jsResponse(route.body)), route.delayMs);
    });
  };

  return { fetchImpl, dispatchedAt, callCounts };
}

/** Sum of every recorded fetch call across all URLs. */
function totalFetches(callCounts: Map<string, number>): number {
  return [...callCounts.values()].reduce((sum, n) => sum + n, 0);
}

/** Calls recorded for the single URL ending in `suffix` (0 when never fetched). */
function fetchesFor(callCounts: Map<string, number>, suffix: string): number {
  let total = 0;
  for (const [url, count] of callCounts) {
    if (url.endsWith(suffix)) total += count;
  }
  return total;
}

/**
 * The per-load blob state `loadExposedModuleIsolated` builds internally.
 * Hand-built here so tests can drive `resolveLazyChunk` directly and then
 * inspect `blobUrlMap` — the durable record of which chunks actually got a
 * blob URL — which a `load()`-level test cannot observe (dynamic `import()`
 * of a `blob:` URL is unsupported under Node/vitest's module loader, so
 * `load()` always rejects downstream of the chain build).
 */
function buildLoadState(): {
  blobUrlMap: Map<string, string>;
  inFlight: Map<string, unknown>;
  baseUrl: string;
  entryId: string;
  sharedDepBlobUrls: Map<string, string>;
  declaredSpecifiers: ReadonlySet<string>;
  entryChunkFilename: string;
} {
  return {
    blobUrlMap: new Map<string, string>(),
    inFlight: new Map<string, unknown>(),
    baseUrl: PUBLIC_PATH,
    entryId: ENTRY_ID,
    sharedDepBlobUrls: new Map<string, string>(),
    declaredSpecifiers: new Set<string>(),
    entryChunkFilename: 'assets/lifecycle.js',
  };
}

/** Invoke the handler's private `resolveLazyChunk` against a hand-built state. */
function resolveLazy(
  handler: MfeHandlerMF,
  relPath: string,
  loadState: unknown
): Promise<string> {
  return (
    handler as unknown as {
      resolveLazyChunk: (p: string, s: unknown) => Promise<string>;
    }
  ).resolveLazyChunk(relPath, loadState);
}

/**
 * Capture the source text of every module this load mints.
 *
 * `URL.createObjectURL` is the single choke point through which every minted
 * module passes (chunks and shared deps alike), so spying on it recovers
 * exactly the set of sources the browser would have evaluated — which is what
 * the isolation invariant has to be asserted over. The real implementation is
 * still called, so the URLs the handler stores stay genuine `blob:` URLs.
 */
function captureMintedSources(): {
  sources: () => Promise<string[]>;
  restore: () => void;
} {
  const blobs: Blob[] = [];
  const original = URL.createObjectURL.bind(URL);
  const spy = vi
    .spyOn(URL, 'createObjectURL')
    .mockImplementation((object: Blob | MediaSource) => {
      if (object instanceof Blob) blobs.push(object);
      return original(object);
    });
  // jsdom's Blob has no `text()`, so the text comes back through FileReader.
  const readAsText = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('read failed'));
      reader.readAsText(blob);
    });
  return {
    sources: () => Promise.all(blobs.map(readAsText)),
    restore: () => {
      spy.mockRestore();
    },
  };
}

/**
 * Every static/side-effect import specifier in `source` that is NOT an
 * inline-content URL minted by this load — i.e. every specifier that would
 * make the browser instantiate a module under a URL some other load could
 * reach too (`http(s):`), or that it could not resolve at all (a bare
 * specifier left unrewritten).
 */
function foreignSpecifiers(source: string): string[] {
  const found: string[] = [];
  const pattern = /(?:^|[^.\w$])(?:from|import)\s*(['"])([^'"]+)\1/g;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[2];
    if (!specifier.startsWith('blob:') && !specifier.startsWith('data:')) {
      found.push(specifier);
    }
  }
  return found;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('MfeHandlerMF — unresolved publicPath placeholder guard', () => {
  it.each(['auto', 'auto/'])(
    'rejects manifest.metaData.publicPath === %j with a diagnostic MfeLoadError',
    async (placeholder) => {
      // retries: 0 — the guard's rejection is deterministic and must not be
      // masked by the strategy's exponential-backoff retries (default 2
      // retries would add seconds of real delay per assertion here).
      const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
      const entry = buildEntry(buildManifest(placeholder));

      // Fetch must never be reached — the guard fires before any network
      // access derived from the unresolved baseUrl.
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await expect(
        handler.load(entry, `extension-${placeholder}`)
      ).rejects.toThrow(MfeLoadError);
      await expect(
        handler.load(entry, `extension-${placeholder}-msg`)
      ).rejects.toThrow(/unresolved Module Federation placeholder "auto/);

      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    }
  );

  it('does not reject a concrete resolved publicPath at the guard step', async () => {
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const entry = buildEntry(buildManifest('http://localhost:3099/'));

    // A concrete publicPath passes the guard and proceeds to fetch the
    // (nonexistent, in this unit test) chunk — asserting on the failure
    // mode confirms the guard did NOT reject it as an "auto" placeholder.
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('network error for test'));

    await expect(handler.load(entry, 'extension-concrete')).rejects.toThrow(
      MfeLoadError
    );
    await expect(handler.load(entry, 'extension-concrete-2')).rejects.not.toThrow(
      /unresolved Module Federation placeholder/
    );
    expect(fetchSpy).toHaveBeenCalledWith('http://localhost:3099/assets/lifecycle.js', { priority: 'high' });

    fetchSpy.mockRestore();
  });
});

const PUBLIC_PATH = 'http://localhost:3099/';

/**
 * A relative `publicPath` ('/' or a document-relative path) is valid manifest
 * data. The handler resolves it once per load against `document.baseURI`, so
 * every URL derived from it (chunk chain, shared dependencies, the
 * `import.meta.url` rewrite, stylesheets) is absolute and does not move when
 * the host document URL changes after the load.
 */
describe('MfeHandlerMF - relative publicPath resolves to an absolute base', () => {
  const ROUTES = {
    'lifecycle.js': {
      body:
        "import './a.js';\n" +
        "export const asset = new URL('./x.svg', import.meta.url).href;\n" +
        'export default {};',
    },
    'a.js': { body: 'export const a = 1;' },
  };

  /** Run the loads in order on one handler, sharing one fetch router. */
  async function loadAll(loads: Array<[publicPath: string, extensionId: string]>) {
    const { fetchImpl, callCounts } = createFetchRouter(ROUTES);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);
    const minted = captureMintedSources();
    blobModuleStub.current = {
      default: { mount: (): void => {}, unmount: (): void => {} },
    };
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    try {
      const lifecycles = [];
      for (const [publicPath, extensionId] of loads) {
        const entry = buildEntry(buildManifest(publicPath, ['assets/a.js']), undefined, ['assets/style.css']);
        lifecycles.push(await handler.load(entry, extensionId));
      }
      return { lifecycles, callCounts, sources: await minted.sources() };
    } finally {
      blobModuleStub.current = undefined;
      minted.restore();
      fetchSpy.mockRestore();
    }
  }

  async function loadWith(publicPath: string, extensionId: string) {
    const { lifecycles, callCounts, sources } = await loadAll([[publicPath, extensionId]]);
    return { lifecycle: lifecycles[0], fetchedUrls: [...callCounts.keys()], sources };
  }

  /** Load once and return the rejection, asserting no fetch was issued. */
  async function rejectionOf(publicPath: string, extensionId: string) {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
      const error = await handler
        .load(buildEntry(buildManifest(publicPath)), extensionId)
        .then(() => undefined, (reason: unknown) => reason);
      expect(fetchSpy).not.toHaveBeenCalled();
      return error;
    } finally {
      fetchSpy.mockRestore();
    }
  }

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('fetches a chunk once when two manifests name the same base as "/" and as an absolute URL', async () => {
    const origin = window.location.origin;
    const { callCounts } = await loadAll([
      ['/', 'ext-dedupe-root-relative'],
      [`${origin}/`, 'ext-dedupe-absolute'],
    ]);

    expect(Object.fromEntries(callCounts)).toEqual({
      [`${origin}/assets/lifecycle.js`]: 1,
      [`${origin}/assets/a.js`]: 1,
    });
  });

  it('resolves an empty publicPath to the document directory, not to the document URL itself', async () => {
    window.history.replaceState(null, '', '/host/page?q=1');
    const { fetchedUrls } = await loadWith('', 'ext-empty-public-path');

    const hostBase = `${window.location.origin}/host/`;
    expect(fetchedUrls.sort()).toEqual([
      `${hostBase}assets/a.js`,
      `${hostBase}assets/lifecycle.js`,
    ]);
  });

  it('reports a publicPath that is not a valid URL as an MfeLoadError naming the field and the entry', async () => {
    const error = await rejectionOf('http://[', 'ext-malformed-public-path');

    expect(error).toBeInstanceOf(MfeLoadError);
    expect((error as MfeLoadError).entryTypeId).toBe(ENTRY_ID);
    expect((error as MfeLoadError).message).toMatch(
      /manifest\.metaData\.publicPath "http:\/\/\[" is not a valid URL/
    );
  });

  // publicPath is an http(s) base. An opaque URL such as data:, blob: or
  // javascript: has no directory to join chunk paths under, and file: is not
  // a served origin, so each fails the load before any fetch.
  it.each([
    'data:text/javascript,x',
    'blob:https://host.test/0b8f',
    'javascript:alert(1)',
    'file:///app/mfe/',
  ])('rejects the publicPath %j as not an http(s) URL', async (publicPath) => {
    const error = await rejectionOf(publicPath, `ext-non-http-public-path-${publicPath}`);

    expect(error).toBeInstanceOf(MfeLoadError);
    expect((error as MfeLoadError).entryTypeId).toBe(ENTRY_ID);
    expect((error as MfeLoadError).message).toContain(
      `manifest.metaData.publicPath "${publicPath}" is not an http(s) URL`
    );
  });

  describe('in a realm without a document', () => {
    beforeEach(() => {
      vi.stubGlobal('document', undefined);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('loads an MFE whose publicPath is absolute', async () => {
      const { fetchedUrls } = await loadWith(PUBLIC_PATH, 'ext-no-document-absolute');

      expect(fetchedUrls).toContain(`${PUBLIC_PATH}assets/lifecycle.js`);
    });

    it('reports a malformed absolute publicPath as not a valid URL rather than as relative', async () => {
      const error = await rejectionOf('http://[', 'ext-no-document-malformed');

      expect(error).toBeInstanceOf(MfeLoadError);
      expect((error as MfeLoadError).message).toMatch(
        /manifest\.metaData\.publicPath "http:\/\/\[" is not a valid URL/
      );
    });

    it('rejects a relative publicPath with an MfeLoadError instead of failing on the missing document', async () => {
      const error = await rejectionOf('/', 'ext-no-document-relative');

      expect(error).toBeInstanceOf(MfeLoadError);
      expect((error as MfeLoadError).message).toMatch(
        /manifest\.metaData\.publicPath "\/" is relative and there is no document/
      );
    });
  });

  // A trailing '/' is added when missing and a query or hash is dropped, so
  // the chunk chain (base + filename), the shared-dependency URL resolution
  // and the stylesheets all name the same directory.
  it.each([
    ['https://cdn.test/mfe/x', 'https://cdn.test/mfe/x/'],
    ['https://cdn.test/mfe/x?v=1#top', 'https://cdn.test/mfe/x/'],
    ['mfe/x', `${window.location.origin}/host/mfe/x/`],
  ])('treats publicPath %j as the directory %s', async (publicPath, base) => {
    window.history.replaceState(null, '', '/host/');
    const { lifecycle, fetchedUrls } = await loadWith(publicPath, `ext-dir-${publicPath}`);
    const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, {} as ChildMfeBridge);

    expect(fetchedUrls.sort()).toEqual([
      `${base}assets/a.js`,
      `${base}assets/lifecycle.js`,
    ]);
    expect(
      Array.from(shadowRoot.querySelectorAll('link'), (link) => link.href)
    ).toEqual([`${base}assets/style.css`]);
  });

  it('rejects a publicPath that is not a string with an MfeLoadError naming the field', async () => {
    const error = await rejectionOf(
      undefined as unknown as string,
      'ext-non-string-public-path'
    );

    expect(error).toBeInstanceOf(MfeLoadError);
    expect((error as MfeLoadError).message).toContain(
      'manifest.metaData.publicPath undefined is not a string'
    );
  });

  it('rewrites import.meta.url to the absolute chunk URL that new URL() resolves against when publicPath is "/"', async () => {
    const { sources } = await loadWith('/', 'ext-root-relative-meta-url');

    const entrySource = sources.find((source) => source.includes('./x.svg'));
    const literal = entrySource?.match(/new URL\('\.\/x\.svg', ("[^"]*")\)/)?.[1];
    expect(literal).toBeDefined();
    const chunkBase = JSON.parse(literal as string) as string;
    expect(new URL('./x.svg', chunkBase).href).toBe(
      `${window.location.origin}/assets/x.svg`
    );
  });

  it('resolves a document-relative publicPath against the document base at load time, not at a later navigation', async () => {
    window.history.replaceState(null, '', '/host/');
    const { lifecycle, fetchedUrls } = await loadWith('mfe/x/', 'ext-document-relative');
    const loadTimeBase = `${window.location.origin}/host/mfe/x/`;

    window.history.pushState(null, '', '/host/deep/route/page');
    const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, {} as ChildMfeBridge);

    expect(fetchedUrls).toContain(`${loadTimeBase}assets/lifecycle.js`);
    expect(
      Array.from(shadowRoot.querySelectorAll('link'), (link) => link.href)
    ).toEqual([`${loadTimeBase}assets/style.css`]);
  });
});

/**
 * Concurrent-fetch behaviour of the dependency-fanout loop
 * (`createBlobUrlChain`'s sibling loop) and the cycle-detection
 * fallback that keeps them from deadlocking on circular dependencies. Prior
 * coverage of these loops only mocked `fetch` to reject immediately, so the
 * concurrent-dispatch path, the cross-caller `inFlight`/`blobUrlMap` dedup
 * path, and the cycle-detection fallback were never actually exercised.
 */
describe('MfeHandlerMF — concurrent dependency fetch', () => {
  it('dispatches all own-chunk requests of the round concurrently rather than one at a time', async () => {
    // Each dep is deliberately slow (40ms) and there are three of them.
    // A serial loop (await inside the loop before issuing the next fetch)
    // would issue dep-2's fetch only after dep-1's 40ms response arrived,
    // and dep-3's only after dep-2's — so the SECOND and THIRD fetch calls
    // would be dispatched ~40ms and ~80ms after the first. Concurrent
    // dispatch issues all three within a few ms of each other, regardless of
    // when each later resolves. Asserting on dispatch time (not total
    // elapsed load() time) isolates the dispatch-ordering behaviour and is
    // robust to the expose-chunk fetch that runs afterward.
    const manifest = buildManifest(PUBLIC_PATH, [
      'shared/dep-a.js',
      'shared/dep-b.js',
      'shared/dep-c.js',
    ]);
    const entry = buildEntry(manifest);

    const { fetchImpl, dispatchedAt } = createFetchRouter({
      'dep-a.js': { body: 'export const a = 1;', delayMs: 40 },
      'dep-b.js': { body: 'export const b = 1;', delayMs: 40 },
      'dep-c.js': { body: 'export const c = 1;', delayMs: 40 },
      // Expose chunk: reject fast so the test doesn't wait on it — the
      // shared-dep dispatch timing has already been captured by then.
      'lifecycle.js': { body: '' },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    await handler.load(entry, 'ext-concurrent-shared').catch(() => {
      // The expose chunk resolves with an empty module (no lifecycle
      // exports), so load() rejects downstream of the assertion below —
      // irrelevant to what this test checks.
    });

    const depTimes = ['dep-a.js', 'dep-b.js', 'dep-c.js'].map((suffix) => {
      const url = [...dispatchedAt.keys()].find((u) => u.endsWith(suffix));
      expect(url, `expected a fetch call for ${suffix}`).toBeDefined();
      return dispatchedAt.get(url as string) as number;
    });

    const spread = Math.max(...depTimes) - Math.min(...depTimes);
    // Sequential dispatch would spread these by ~40-80ms (one full response
    // per iteration before the next fetch is even issued); concurrent
    // dispatch issues all three within a handful of milliseconds.
    expect(spread).toBeLessThan(30);

    fetchSpy.mockRestore();
  });

  it('shares a single underlying fetch across two concurrent callers requesting the same chunk', async () => {
    // The expose chunk imports two siblings, both of which statically
    // import a common chunk. Serial (depth-first, fully-awaited) sibling
    // processing would still de-dup this correctly; what this test isolates
    // is that fanning the two siblings out concurrently doesn't regress the
    // `inFlight` dedup for the chunk they share — a race the synchronous
    // check-then-set in `createBlobUrlChain` is documented to prevent, but
    // which this test alone (dedup count only) would still pass against a
    // fully serial implementation. See the next test for an assertion that
    // actually requires concurrent dispatch to pass.
    const manifest = buildManifest(PUBLIC_PATH, [
      'assets/sibling-a.js',
      'assets/sibling-b.js',
      'assets/common.js',
    ]);
    const entry = buildEntry(manifest);

    const { fetchImpl, callCounts } = createFetchRouter({
      'lifecycle.js': {
        body: "import './sibling-a.js';\nimport './sibling-b.js';\nexport default { mount(){}, unmount(){} };",
      },
      'sibling-a.js': {
        body: "import './common.js';\nexport const a = 1;",
      },
      'sibling-b.js': {
        body: "import './common.js';\nexport const b = 1;",
      },
      // Delayed so both siblings' requests for it are in flight at once.
      'common.js': { body: 'export const common = 1;', delayMs: 20 },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    // The blob URL chain (what this test targets) fully resolves before
    // `load()` reaches `importBlobModule` — dynamic `import()` of a `blob:`
    // URL isn't supported under Node/vitest's module loader, so the load
    // itself rejects downstream of the assertion below; that rejection is
    // irrelevant to what's being verified here (the fetch de-dup).
    await handler.load(entry, 'ext-shared-common-dep').catch(() => {});

    const commonCalls = [...callCounts.entries()].filter(([url]) =>
      url.endsWith('common.js')
    );
    expect(commonCalls).toHaveLength(1);
    expect(commonCalls[0][1]).toBe(1);

    fetchSpy.mockRestore();
  });

  it('dispatches two independent sibling static-import chains before either one resolves', async () => {
    // Unlike the dedup test above, this asserts on dispatch ORDER (a
    // deterministic in-process log), not dedup count or a wall-clock
    // threshold: sibling-a.js and sibling-b.js share no dependency here, so
    // a fully serial sibling loop (await sibling-a's entire recursive
    // subtree before even starting sibling-b) would still pass every
    // assertion in the test above, but would dispatch sibling-b.js's fetch
    // only AFTER sibling-a.js's fetch has already resolved. Concurrent
    // fan-out dispatches both before either resolves.
    const manifest = buildManifest(PUBLIC_PATH, [
      'assets/sibling-a.js',
      'assets/sibling-b.js',
    ]);
    const entry = buildEntry(manifest);
    const events: string[] = [];

    const fetchImpl = (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.endsWith('lifecycle.js')) {
        events.push('dispatch:lifecycle.js');
        return Promise.resolve(
          jsResponse(
            "import './sibling-a.js';\nimport './sibling-b.js';\nexport default { mount(){}, unmount(){} };"
          )
        );
      }
      const match = ['sibling-a.js', 'sibling-b.js'].find((key) => url.endsWith(key));
      if (!match) {
        return Promise.reject(new TypeError(`unmocked fetch: ${url}`));
      }
      events.push(`dispatch:${match}`);
      return new Promise((resolve) => {
        setTimeout(() => {
          events.push(`resolve:${match}`);
          resolve(jsResponse(`export const v = '${match}';`));
        }, 15);
      });
    };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    await handler.load(entry, 'ext-sibling-dispatch-order').catch(() => {});

    const dispatchB = events.indexOf('dispatch:sibling-b.js');
    const resolveA = events.indexOf('resolve:sibling-a.js');
    expect(dispatchB, `dispatch log: ${events.join(', ')}`).toBeGreaterThan(-1);
    expect(resolveA, `dispatch log: ${events.join(', ')}`).toBeGreaterThan(-1);
    expect(dispatchB).toBeLessThan(resolveA);

    fetchSpy.mockRestore();
  });

  it('fails a diamond-shaped cross-branch cycle with a diagnostic rather than resolving any chunk from origin', async () => {
    // a.js and b.js are independent siblings (both reached directly from
    // root.js) that both statically import c.js, and c.js statically imports
    // back to b.js — the cycle only closes once a's branch and b's branch
    // meet at c, not on either branch's own recursion path. A cycle guard
    // that only tracks each call's own ancestor chain (rather than the
    // shared in-flight entry) misses this shape entirely: c is reached via
    // a's path, which never has b.js as an ancestor, so it falls through to
    // joining b's already in-flight promise while b, elsewhere, is joining
    // c's — a genuine circular wait.
    //
    // The 20ms delay on c.js is the ordering device, not incidental: it is
    // what guarantees b joins c's in-flight construction (contributing its
    // lineage) BEFORE c parses its own imports, which is the order in which
    // the cross-branch cycle is detectable at all.
    //
    // A cyclic chunk graph has no order in which per-load blob URLs could be
    // minted, so the load fails rather than resolving the cycle-closing
    // specifier from origin. The deadlock guard still earns its keep: the
    // rejection has to arrive inside it, which is what proves detection
    // failed the build instead of entering the circular wait.
    const { fetchImpl, callCounts } = createFetchRouter({
      'root.js': { body: "import './a.js';\nimport './b.js';\nexport const r = 1;" },
      'a.js': { body: "import './c.js';\nexport const a = 1;" },
      'b.js': { body: "import './c.js';\nexport const b = 1;" },
      'c.js': { body: "import './b.js';\nexport const c = 1;", delayMs: 20 },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const minted = captureMintedSources();

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const loadState = buildLoadState();

    const startedAt = Date.now();
    const deadlockGuard = new Promise<never>((_resolve, reject) => {
      setTimeout(
        () => reject(new Error('deadlocked: diamond-shaped cycle never settled')),
        2000
      );
    });

    let thrown: unknown;
    try {
      await Promise.race([
        resolveLazy(handler, './root.js', loadState),
        deadlockGuard,
      ]);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MfeLoadError);
    expect((thrown as Error).message).toMatch(
      /dependency cycle: chunk 'assets\/b\.js'/
    );
    // Well inside the guard, not near it: a rejection arriving at 1900ms of
    // a 2000ms guard would be a latent hang rather than a detection.
    expect(Date.now() - startedAt).toBeLessThan(1000);

    // Nothing minted for this build may name a module by anything other than
    // the inline content this load produced.
    for (const source of await minted.sources()) {
      expect(foreignSpecifiers(source), `minted source: ${source}`).toEqual([]);
    }
    // The cross-caller dedup still holds on the chunks that were fetched;
    // fail-at-detection stops the build early, so not every chunk
    // necessarily is.
    for (const chunk of ['root.js', 'a.js', 'b.js', 'c.js']) {
      expect(
        fetchesFor(callCounts, chunk),
        `fetch count for ${chunk}`
      ).toBeLessThanOrEqual(1);
    }
    // The diagnostic IS the raised error; a warning alongside it would be
    // noise for a condition that is fatal.
    expect(warnSpy).not.toHaveBeenCalled();

    minted.restore();
    warnSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('fails mutually-importing chunks with a diagnostic naming the chunk on the cycle', async () => {
    // x.js and y.js statically import each other on a single, linear call
    // path — the simplest cycle shape, and fully deterministic: no fetch
    // delay is needed to reproduce it, because x is on y's own recursion
    // path by construction. x registers itself in `inFlight` and starts
    // resolving y; y's request for x is detected by the plain ancestor
    // check instead of awaiting x's still-pending promise. Being the
    // deterministic fixture, this is where the exact diagnostic text is
    // asserted.
    const { fetchImpl, callCounts } = createFetchRouter({
      'x.js': { body: "import './y.js';\nexport const x = 1;" },
      'y.js': { body: "import './x.js';\nexport const y = 1;" },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const minted = captureMintedSources();

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const loadState = buildLoadState();

    const startedAt = Date.now();
    const deadlockGuard = new Promise<never>((_resolve, reject) => {
      setTimeout(
        () => reject(new Error('deadlocked: mutually-importing chunks never settled')),
        2000
      );
    });

    let thrown: unknown;
    try {
      await Promise.race([
        resolveLazy(handler, './x.js', loadState),
        deadlockGuard,
      ]);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MfeLoadError);
    const message = (thrown as Error).message;
    // Names the chunk on the cycle, the lineage that closes it, the
    // microfrontend, and the remedy.
    expect(message).toMatch(/dependency cycle: chunk 'assets\/x\.js'/);
    expect(message).toContain('own lineage');
    expect(message).toContain('assets/x.js');
    expect(message).toContain(ENTRY_ID);
    expect(message).toMatch(/acyclic/);
    expect(Date.now() - startedAt).toBeLessThan(1000);

    for (const source of await minted.sources()) {
      expect(foreignSpecifiers(source), `minted source: ${source}`).toEqual([]);
    }
    expect(fetchesFor(callCounts, 'x.js')).toBeLessThanOrEqual(1);
    expect(fetchesFor(callCounts, 'y.js')).toBeLessThanOrEqual(1);
    expect(warnSpy).not.toHaveBeenCalled();

    minted.restore();
    warnSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('rejects with a diagnostic MfeLoadError roughly at the configured timeout when a fetch never resolves', async () => {
    const manifest = buildManifest(PUBLIC_PATH, []);
    const entry = buildEntry(manifest);

    // Never resolves — the strategy only repeats on a thrown error
    // and races nothing against a clock on its own, so without a timeout
    // race around the whole attempt this would hang the returned promise
    // indefinitely.
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise<Response>(() => {}));

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }), timeout: 50 });

    const start = Date.now();
    await expect(handler.load(entry, 'ext-timeout')).rejects.toThrow(MfeLoadError);
    await expect(
      handler.load(entry, 'ext-timeout-msg')
    ).rejects.toThrow(/timed out after 50ms/);
    const elapsed = Date.now() - start;

    // Generous upper bound: two sequential 50ms-timeout attempts plus test
    // overhead should stay well under 1s; a hang would blow past this (and
    // the suite's own timeout) entirely.
    expect(elapsed).toBeLessThan(1000);

    fetchSpy.mockRestore();
  });

  it('releases the abandoned attempt\'s source-text cache entry on timeout, so the retry re-fetches and can succeed', async () => {
    // The recovery case, not just the bound: attempt 1's fetch never
    // settles and is abandoned at the budget; attempt 2 must issue its OWN
    // fetch for the same URL and complete the load. Before the release,
    // attempt 2 got the same hung promise back out of `sourceTextCache`
    // (evicted only on rejection, and a hang never rejects) and expired
    // against its own budget, so the load failed after every attempt.
    const manifest = buildManifest(PUBLIC_PATH, []);
    const entry = buildEntry(manifest);

    const lifecycleUrls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(((
      input: string | URL | Request
    ) => {
      const url = String(input);
      if (!url.endsWith('lifecycle.js')) {
        return Promise.reject(new TypeError(`unmocked fetch: ${url}`));
      }
      lifecycleUrls.push(url);
      // Attempt 1 hangs forever; attempt 2's own fetch resolves.
      return lifecycleUrls.length === 1
        ? new Promise<Response>(() => {})
        : Promise.resolve(
            jsResponse('export default { mount(){}, unmount(){} };')
          );
    }) as unknown as typeof fetch);

    const lifecycle = { mount: (): void => {}, unmount: (): void => {} };
    blobModuleStub.current = { default: lifecycle };

    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 1 }),
      timeout: 50,
    });

    try {
      const loaded = await handler.load(entry, 'ext-timeout-recovery');
      expect(typeof loaded.mount).toBe('function');
      // Two SEPARATE fetches for the one chunk URL: the abandoned attempt's
      // and the retry's own. One call would mean the retry rejoined the
      // hung promise.
      expect(lifecycleUrls).toHaveLength(2);
      expect(lifecycleUrls[0]).toBe(lifecycleUrls[1]);
    } finally {
      blobModuleStub.current = undefined;
      fetchSpy.mockRestore();
    }
  });

  it('leaves an entry a concurrent load registered under the same key untouched when an attempt times out', async () => {
    // The release is identity-checked: it removes the key only while it
    // still maps to the very promise the abandoned attempt was waiting on.
    // An entry another, still-live load has since registered under that key
    // must survive.
    const manifest = buildManifest(PUBLIC_PATH, []);
    const entry = buildEntry(manifest);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise<Response>(() => {}));

    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }),
      timeout: 80,
    });
    const sourceTextCache = (
      handler as unknown as {
        sourceTextCache: LruCache<string, Promise<string>>;
      }
    ).sourceTextCache;

    const chunkUrl = `${PUBLIC_PATH}assets/lifecycle.js`;
    const rejection = expect(
      handler.load(entry, 'ext-timeout-identity')
    ).rejects.toThrow(/timed out after 80ms/);

    // Let the attempt register its own hung promise, then stand in for a
    // concurrent load that replaces the entry under the same key.
    await sleep(20);
    expect(sourceTextCache.has(chunkUrl)).toBe(true);
    const concurrentEntry = new Promise<string>(() => {});
    sourceTextCache.set(chunkUrl, concurrentEntry);

    await rejection;

    expect(sourceTextCache.get(chunkUrl)).toBe(concurrentEntry);

    fetchSpy.mockRestore();
  });

  it('reports the first failing sibling in declaration order, not the first to fail in wall-clock time', async () => {
    // `root.js` imports `first-bad.js` then `second-bad.js`; the SECOND one
    // fails immediately while the first takes 40ms to fail. Completion-order
    // reporting would surface `second-bad.js`; declaration-order reporting
    // (what `firstRejection` preserves across the concurrent fan-out) must
    // surface `first-bad.js` regardless of who lost the race.
    const { fetchImpl } = createFetchRouter({
      'root.js': {
        body: "import './first-bad.js';\nimport './second-bad.js';\nexport const r = 1;",
      },
      // Neither bad chunk is routed, so both reject; the delay decides only
      // WHICH rejects first in wall-clock time.
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(((input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('first-bad.js')) {
          return new Promise<Response>((_resolve, reject) => {
            setTimeout(() => reject(new TypeError('slow failure')), 40);
          });
        }
        if (url.endsWith('second-bad.js')) {
          return Promise.reject(new TypeError('fast failure'));
        }
        return fetchImpl(input);
      }) as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const loadState = buildLoadState();

    await expect(resolveLazy(handler, './root.js', loadState)).rejects.toThrow(
      /first-bad\.js/
    );

    fetchSpy.mockRestore();
  });

  it('does not race the attempt against a clock when the configured timeout is non-positive', async () => {
    // 0 is the conventional "no timeout" idiom. A zero-delay timer would
    // fail every attempt immediately; the guard must disable the race.
    const manifest = buildManifest(PUBLIC_PATH, []);
    const entry = buildEntry(manifest);

    const { fetchImpl } = createFetchRouter({
      'lifecycle.js': {
        body: 'export default { mount(){}, unmount(){} };',
        delayMs: 60,
      },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }), timeout: 0 });

    const start = Date.now();
    // The chain build itself completes; `load()` still rejects downstream at
    // `importBlobModule` (dynamic `import()` of a `blob:` URL is unsupported
    // under Node/vitest's module loader). What matters is HOW it rejects.
    await expect(handler.load(entry, 'ext-timeout-disabled')).rejects.not.toThrow(
      /timed out after/
    );
    // The attempt was allowed to run past the 0ms budget rather than being
    // failed at once.
    expect(Date.now() - start).toBeGreaterThanOrEqual(50);
    expect(fetchSpy).toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});

/**
 * Regression coverage for the per-build failure token that replaced a
 * single load-wide `failed` flag on `LoadBlobState`. A shared, never-reset
 * flag latched permanently after the first failed lazy import, causing
 * every subsequent — otherwise entirely independent — lazy import on the
 * same already-mounted MFE to fail with
 * "failed to mint blob URL for lazy chunk" even though it never touched the
 * chunk that actually failed. These tests drive `resolveLazyChunk` directly
 * against a hand-built `LoadBlobState` (the private per-load state
 * `loadExposedModuleIsolated` would otherwise construct), since dynamic
 * `import()` of a `blob:` URL is not supported under Node/vitest's module
 * loader and would otherwise mask the failure downstream of the assertions
 * here.
 */
describe('MfeHandlerMF — lazy-import failure isolation', () => {
  it('does not let one failed lazy import block a later, independent lazy import on the same load', async () => {
    // `broken.js` itself fetches fine but statically imports `missing-dep.js`,
    // which does not. This is deliberate, not incidental: the failure must
    // surface through the sibling-fan-out rejection path in
    // `createBlobUrlChainInternal` (parse deps → fan out → first rejection
    // in declaration order → raise the build's failure signal → throw),
    // which is the path that raises the signal at all. A fetch failure on
    // the top-level lazy chunk's OWN source text rejects before that code
    // ever runs, so it would not exercise the isolation this test asserts.
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(((input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('broken.js')) {
          return Promise.resolve(
            jsResponse("import './missing-dep.js';\nexport const broken = 1;")
          );
        }
        if (url.endsWith('missing-dep.js')) {
          return Promise.reject(new TypeError('network error for test'));
        }
        if (url.endsWith('ok.js')) {
          return Promise.resolve(jsResponse('export const ok = 1;'));
        }
        return Promise.reject(new TypeError(`unmocked fetch: ${url}`));
      }) as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    // Hand-built per-load state, mirroring what `loadExposedModuleIsolated`
    // builds internally. The failure signal is per chain build, never on
    // this per-load state.
    const loadState = {
      blobUrlMap: new Map<string, string>(),
      inFlight: new Map(),
      baseUrl: PUBLIC_PATH,
      entryId: ENTRY_ID,
      sharedDepBlobUrls: new Map<string, string>(),
      declaredSpecifiers: new Set<string>(),
      entryChunkFilename: 'assets/lifecycle.js',
    };

    // First lazy import fails (its target chunk 404s / network-errors).
    await expect(
      (handler as unknown as {
        resolveLazyChunk: (relPath: string, loadState: unknown) => Promise<string>;
      }).resolveLazyChunk('./broken.js', loadState)
    ).rejects.toThrow(MfeLoadError);

    // A second, wholly independent lazy import on the SAME load must still
    // succeed — it never depends on './broken.js' in any way. A failure
    // signal that outlived its own chain build would stop this call inside
    // `createBlobUrlChainInternal` before it fetched anything, leaving no
    // `blobUrlMap` entry for `resolveLazyChunk` to return.
    const blobUrl = await (
      handler as unknown as {
        resolveLazyChunk: (relPath: string, loadState: unknown) => Promise<string>;
      }
    ).resolveLazyChunk('./ok.js', loadState);
    expect(blobUrl).toMatch(/^blob:/);

    fetchSpy.mockRestore();
  });

  it('re-attempts a chunk the failed build abandoned instead of joining its settled, empty in-flight entry', async () => {
    // The previous test uses two DISJOINT lazy chunks, so the failed build
    // and the later one share nothing. This one makes them overlap, in the
    // SEQUENTIAL order: `broken.js` fans out to `a.js` (which imports a
    // chunk that never loads) and to `slow.js` (still mid-fetch when a's
    // failure raises the build's failure signal). `slow.js`'s construction
    // therefore RESOLVES — it returns early rather than throwing — without
    // ever minting a blob URL, leaving a settled promise in `inFlight`
    // under 'assets/slow.js' that produced nothing. Unless that entry is
    // dropped on settle, every later request for the filename joins it,
    // resolves instantly, never re-fetches, and finds no `blobUrlMap`
    // entry — so `resolveLazyChunk` rejects with "failed to mint blob URL
    // for lazy chunk './slow.js'" for the rest of the page's life.
    // The OVERLAPPING-CONCURRENT case is the test below.
    const { fetchImpl, callCounts } = createFetchRouter({
      'broken.js': { body: "import './a.js';\nimport './slow.js';\nexport const b = 1;" },
      // `missing.js` is deliberately unrouted — the router rejects any URL
      // it has no route for, which is the network failure this needs.
      'a.js': { body: "import './missing.js';\nexport const a = 1;" },
      'slow.js': {
        body: "import './slow-dep.js';\nexport const s = 1;",
        delayMs: 50,
      },
      'slow-dep.js': { body: 'export const d = 1;' },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const loadState = buildLoadState();

    await expect(resolveLazy(handler, './broken.js', loadState)).rejects.toThrow(
      MfeLoadError
    );

    // Let `slow.js`'s own fetch settle, so its construction runs its
    // abandon-without-a-blob-URL path while nothing is watching.
    await sleep(120);
    expect(loadState.blobUrlMap.has('assets/slow.js')).toBe(false);
    const fetchesBefore = totalFetches(callCounts);

    const blobUrl = await resolveLazy(handler, './slow.js', loadState);
    expect(blobUrl).toMatch(/^blob:/);
    expect(loadState.blobUrlMap.get('assets/slow.js')).toBe(blobUrl);

    // Construction genuinely re-ran rather than short-circuiting on the
    // stale entry: `slow-dep.js` — a chunk the abandoned build never got as
    // far as parsing, let alone fetching — is fetched now, so the build's
    // total fetch count increases.
    expect(fetchesFor(callCounts, 'slow-dep.js')).toBe(1);
    expect(totalFetches(callCounts)).toBeGreaterThan(fetchesBefore);
    // `slow.js`'s own source text is NOT re-fetched, and must not be: the
    // URL-keyed `sourceTextCache` retains a successful fetch for the
    // handler's lifetime, so re-attempting a construction reuses the source
    // it already has. Re-fetching the SOURCE is not what the fix restores;
    // re-running the CONSTRUCTION is.
    expect(fetchesFor(callCounts, 'slow.js')).toBe(1);

    fetchSpy.mockRestore();
  });

  it('re-attempts a chunk it joined when the build it joined abandons that chunk mid-flight', async () => {
    // The OVERLAPPING-CONCURRENT case: build B does not arrive after build
    // A has finished — it joins A's still-running construction of a chunk
    // two levels down A's graph, and A then abandons that chunk.
    //
    //   A: abandon-root.js → fail-branch.js → nope.js   (unrouted: fails)
    //                      → mid.js         → shared.js → shared-dep.js
    //   B: b-root.js       → shared.js
    //
    // `shared.js` is registered in `inFlight` by A almost immediately and
    // is still mid-fetch when `fail-branch.js` raises A's failure signal,
    // so A's construction of it RESOLVES without minting a blob URL. B
    // joined that promise before it settled, so dropping the unproductive
    // entry afterwards does nothing for B: B resumes on a cleanly-resolved
    // promise with no `blobUrlMap` entry behind it, and — unless it
    // verifies and re-attempts — fails its own build at
    // `relativeImportBlob` with the never-built diagnostic, for a chunk
    // that is perfectly fetchable and that nothing ever tried to build on
    // B's behalf.
    const { fetchImpl, callCounts } = createFetchRouter({
      'abandon-root.js': {
        body: "import './fail-branch.js';\nimport './mid.js';\nexport const r = 1;",
      },
      // `nope.js` is deliberately unrouted — the router rejects any URL it
      // has no route for, which is the network failure this needs. The
      // delay puts A's failure AFTER B has joined `shared.js`.
      'fail-branch.js': {
        body: "import './nope.js';\nexport const f = 1;",
        delayMs: 40,
      },
      'mid.js': { body: "import './shared.js';\nexport const m = 1;" },
      'shared.js': {
        body: "import './shared-dep.js';\nexport const s = 1;",
        delayMs: 80,
      },
      'shared-dep.js': { body: 'export const d = 1;' },
      'b-root.js': { body: "import './shared.js';\nexport const b = 1;" },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const loadState = buildLoadState();

    const buildA = resolveLazy(handler, './abandon-root.js', loadState);
    // Long enough for A to reach `shared.js` and register it in `inFlight`
    // (only zero-delay fetches stand between the two), far short of the
    // 40ms that raises A's failure signal.
    await sleep(5);
    expect(loadState.inFlight.has('assets/shared.js')).toBe(true);
    const buildB = resolveLazy(handler, './b-root.js', loadState);

    await expect(buildA).rejects.toThrow(MfeLoadError);

    // B must survive A's abandonment of the chunk they share.
    const blobUrl = await buildB;
    expect(blobUrl).toMatch(/^blob:/);
    expect(loadState.blobUrlMap.get('assets/shared.js')).toBeDefined();
    // B re-ran the CONSTRUCTION, so `shared.js`'s own dependency — which
    // A's abandoned build never got as far as requesting — is built now.
    expect(loadState.blobUrlMap.has('assets/shared-dep.js')).toBe(true);
    expect(fetchesFor(callCounts, 'shared-dep.js')).toBe(1);
    // The source text is not re-fetched: the URL-keyed `sourceTextCache`
    // still holds A's successful fetch. Re-running the construction is what
    // matters, not re-fetching the bytes.
    expect(fetchesFor(callCounts, 'shared.js')).toBe(1);

    fetchSpy.mockRestore();
  });
});

describe('MfeHandlerMF — own-chunk dependencies come from real import statements', () => {
  it('creates no dependency from a string or comment that merely contains an import', async () => {
    const routes = {
      [`${PUBLIC_PATH}assets/lifecycle.js`]: {
        body:
          'import "./real.js";\n' +
          'const s = "from \'./ghost-string.js\'";\n' +
          "const t = `import './ghost-template.js'`;\n" +
          "// import './ghost-line.js'\n" +
          "/* export * from './ghost-block.js' */\n" +
          'export default {};',
      },
      [`${PUBLIC_PATH}assets/real.js`]: { body: 'export const r = 1;' },
    };
    const { fetchImpl } = createFetchRouter(routes);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);
    blobModuleStub.current = {
      default: { mount: (): void => {}, unmount: (): void => {} },
    };
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const entry = buildEntry(buildManifest(PUBLIC_PATH, ['assets/real.js']));
    try {
      await expect(handler.load(entry, 'ext-ghost-imports')).resolves.toBeDefined();
      const requested = fetchSpy.mock.calls.map(([input]) => String(input));
      expect(requested.some((url) => url.includes('real.js'))).toBe(true);
      expect(requested.some((url) => url.includes('ghost'))).toBe(false);
    } finally {
      blobModuleStub.current = undefined;
      fetchSpy.mockRestore();
    }
  });
});

describe('MfeHandlerMF — an unbuilt dependency at rewrite time', () => {
  // Drives the private `relativeImportBlob` directly. An absence from the
  // per-load blob URL map has a single outcome: there is no sanctioned
  // reason for one, because a detected dependency cycle fails the build
  // where it is detected rather than leaving a hole to be filled from
  // origin here.
  const bindRelative = (
    handler: MfeHandlerMF,
    relPath: string,
    loadState: unknown,
    chunkFilename: string
  ): string =>
    (
      handler as unknown as {
        relativeImportBlob: (
          rel: string,
          state: unknown,
          chunk: string
        ) => string;
      }
    ).relativeImportBlob(relPath, loadState, chunkFilename);

  it('fails the load with a diagnostic naming the referring chunk and the dependency that was never built', () => {
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const loadState = buildLoadState();

    let thrown: unknown;
    try {
      bindRelative(
        handler,
        './never-built.js',
        loadState,
        'assets/referrer.js'
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MfeLoadError);
    expect((thrown as Error).message).toContain('assets/referrer.js');
    expect((thrown as Error).message).toContain('assets/never-built.js');
    // The whole point: no origin URL is emitted for it.
    expect((thrown as Error).message).toMatch(/origin URL/);
  });
});

/**
 * The headline invariant: for every load, cyclic or acyclic, every module
 * this handler mints names its dependencies ONLY by inline-content URLs this
 * load produced. Any `http(s):` specifier would be a module the browser keys
 * by that URL and therefore shares with every other load reaching it; any
 * surviving bare specifier would be a module the browser cannot resolve at
 * all. The property is universal ("never emits"), so it is asserted by
 * scanning every minted source of every fixture rather than by exhibiting
 * one good case.
 */
describe('MfeHandlerMF — per-load isolation invariant over every fixture', () => {
  const FIXTURES: Record<
    string,
    {
      routes: Record<string, { body: string; delayMs?: number }>;
      loads: boolean;
    }
  > = {
    'a linear chunk chain': {
      routes: {
        'lifecycle.js': { body: "import './a.js';\nexport default {};" },
        'a.js': { body: "import './b.js';\nexport const a = 1;" },
        'b.js': { body: 'export const b = 1;' },
      },
      loads: true,
    },
    'a diamond with no back edge': {
      routes: {
        'lifecycle.js': {
          body: "import './a.js';\nimport './b.js';\nexport default {};",
        },
        'a.js': { body: "import './c.js';\nexport const a = 1;", delayMs: 10 },
        'b.js': { body: "import './c.js';\nexport const b = 1;" },
        'c.js': { body: 'export const c = 1;' },
      },
      loads: true,
    },
    'a cyclic chunk graph': {
      routes: {
        'lifecycle.js': { body: "import './a.js';\nexport default {};" },
        'a.js': { body: "import './b.js';\nexport const a = 1;" },
        'b.js': { body: "import './a.js';\nexport const b = 1;" },
      },
      loads: false,
    },
  };

  it.each(Object.keys(FIXTURES))(
    'mints no origin URL and no unrewritten bare specifier for %s',
    async (name) => {
      const fixture = FIXTURES[name];
      const { fetchImpl } = createFetchRouter(fixture.routes);
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(fetchImpl as typeof fetch);
      const minted = captureMintedSources();
      blobModuleStub.current = { default: { mount: (): void => {}, unmount: (): void => {} } };

      const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
      const entry = buildEntry(buildManifest(
          PUBLIC_PATH,
          Object.keys(fixture.routes)
            .filter((route) => route !== 'lifecycle.js')
            .map((route) => `assets/${route}`)
        ));

      try {
        const settled = await handler
          .load(entry, `ext-invariant-${name}`)
          .then(
            () => 'fulfilled' as const,
            () => 'rejected' as const
          );
        expect(settled).toBe(fixture.loads ? 'fulfilled' : 'rejected');

        const sources = await minted.sources();
        // A successful load must actually have minted something, or the
        // scan below would pass vacuously. A failing one legitimately mints
        // nothing — refusing before any blob exists is the strongest form
        // of the property, and the diagnostic itself is asserted by the
        // dedicated cycle tests.
        if (fixture.loads) expect(sources.length).toBeGreaterThan(0);
        for (const source of sources) {
          expect(
            foreignSpecifiers(source),
            `minted source: ${source}`
          ).toEqual([]);
        }
      } finally {
        blobModuleStub.current = undefined;
        minted.restore();
        fetchSpy.mockRestore();
      }
    }
  );

});

describe('MfeHandlerMF — deterministic failures are not retried', () => {
  it('makes one attempt at a cyclic chunk graph, not one per configured retry', async () => {
    // A cycle is a property of the microfrontend's build: every attempt
    // reaches the same refusal, so retrying only multiplies the fetches and
    // delays the same error by the backoff. `retries: 2` is the default the
    // handler ships with, and would otherwise triple the fetch count.
    const { fetchImpl, callCounts } = createFetchRouter({
      'lifecycle.js': { body: "import './a.js';\nexport default {};" },
      'a.js': { body: "import './b.js';\nexport const a = 1;" },
      'b.js': { body: "import './a.js';\nexport const b = 1;" },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 2 }) });
    const entry = buildEntry(
      buildManifest(PUBLIC_PATH, ['assets/a.js', 'assets/b.js'])
    );

    const startedAt = Date.now();
    await expect(handler.load(entry, 'ext-no-retry-cycle')).rejects.toThrow(
      /dependency cycle/
    );

    // One attempt's worth of fetches, not three — and none of the 1000ms /
    // 2000ms backoff a retried attempt would have waited.
    expect(fetchesFor(callCounts, 'lifecycle.js')).toBe(1);
    expect(Date.now() - startedAt).toBeLessThan(1000);

    fetchSpy.mockRestore();
  });

  // A refusal of the manifest's own data depends on nothing a retry could
  // change. Under the default `retries: 2` and its 1000ms / 2000ms backoff a
  // retried refusal would reach the caller only after about 3s.
  const MANIFEST_REFUSALS: Array<
    [label: string, publicPath: string, message: string]
  > = [
    [
      'the unresolved placeholder publicPath',
      'auto',
      'unresolved Module Federation placeholder "auto"',
    ],
    [
      'a non-http(s) publicPath',
      'javascript:alert(1)',
      'publicPath "javascript:alert(1)" is not an http(s) URL',
    ],
  ];

  it.each(MANIFEST_REFUSALS)(
    'makes one attempt at %s under the default retries',
    async (_label, publicPath, message) => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      try {
        const handler = newHandler(ENTRY_BASE_ID);
        const entry = buildEntry(buildManifest(publicPath));

        const startedAt = Date.now();
        await expect(
          handler.load(entry, `ext-no-retry-manifest-${publicPath}`)
        ).rejects.toThrow(message);

        expect(fetchSpy).not.toHaveBeenCalled();
        expect(Date.now() - startedAt).toBeLessThan(1000);
      } finally {
        fetchSpy.mockRestore();
      }
    }
  );

  it('still retries a failure a repeat attempt could change', async () => {
    // The guard above must not disable retrying in general: a transient
    // fetch failure keeps its attempts.
    let calls = 0;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((() => {
        calls += 1;
        return Promise.reject(new TypeError('network error for test'));
      }) as unknown as typeof fetch);

    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 1 }) });
    const entry = buildEntry(buildManifest(PUBLIC_PATH));

    await expect(handler.load(entry, 'ext-retryable')).rejects.toThrow(
      MfeLoadError
    );
    expect(calls).toBe(2);

    fetchSpy.mockRestore();
  });
});

describe('LruCache — capacity eviction and MRU re-insertion', () => {
  it('evicts the oldest entry once capacity is exceeded', () => {
    const cache = new LruCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);

    expect(cache.has('a')).toBe(false);
    expect(cache.has('b')).toBe(true);
    expect(cache.has('c')).toBe(true);
  });

  it('re-inserting via get() marks a key most-recently-used, protecting it from the next eviction', () => {
    const cache = new LruCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);

    // Touch 'a' so it becomes most-recently-used; 'b' is now the oldest.
    expect(cache.get('a')).toBe(1);

    cache.set('c', 3);

    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);
  });

  it('rejects a non-positive capacity', () => {
    expect(() => new LruCache<string, number>(0)).toThrow(RangeError);
    expect(() => new LruCache<string, number>(-1)).toThrow(RangeError);
  });
});

/**
 * The warn-only diagnostic for a specifier an own chunk imports that no unit
 * of the load answers (`inst-warn-own-undeclared-specifier`): it never fails
 * the load.
 */
describe('MfeHandlerMF — undeclared specifier diagnostic (warn, never fail)', () => {
  async function loadWithOwnBody(body: string, extensionId: string): Promise<string[]> {
    const { fetchImpl } = createFetchRouter({
      [`${PUBLIC_PATH}assets/lifecycle.js`]: { body },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    blobModuleStub.current = {
      default: { mount: (): void => {}, unmount: (): void => {} },
    };
    try {
      const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
      await expect(
        handler.load(buildEntry(buildManifest(PUBLIC_PATH)), extensionId)
      ).resolves.toBeDefined();
      return warnSpy.mock.calls
        .map((args: unknown[]) => String(args[0]))
        .filter((message: string) => message.includes('does not declare'));
    } finally {
      blobModuleStub.current = undefined;
      warnSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  }

  it('warns naming the chunk, specifier and microfrontend when an undeclared specifier survives', async () => {
    const warnings = await loadWithOwnBody(
      'import { createSlice } from "react-redux";\nexport default {};',
      'ext-undeclared-react-redux'
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('react-redux');
    expect(warnings[0]).toContain('assets/lifecycle.js');
    expect(warnings[0]).toContain(ENTRY_ID);
  });

  it('does not warn on a relative specifier, which is not a package module specifier', async () => {
    const warnings = await loadWithOwnBody(
      'export const lazy = () => import("./local-thing");\nexport default {};',
      'ext-undeclared-relative'
    );

    expect(warnings).toEqual([]);
  });

  it('does not warn on a dynamic import() of an undeclared package', async () => {
    const warnings = await loadWithOwnBody(
      'export const w = () => import("some-pkg");\nexport default {};',
      'ext-undeclared-dynamic'
    );

    expect(warnings).toEqual([]);
  });
});

/**
 * An entry that declares stylesheets gets its lifecycle wrapped so the
 * stylesheets land in the shadow root at mount. `DefaultMountManager` opens
 * the mount-context rendezvous only for the synchronous portion of
 * `lifecycle.mount(...)` and passes the host's `mountContext` as the third
 * argument; the wrapper must deliver both to the MFE's own `mount`, or a
 * nested registry constructed there never adopts its inbound bridge and the
 * MFE never learns its extension and domain. On the way out the host keeps the
 * container attached until `lifecycle.unmount(...)` settles, so the wrapper
 * removes the stylesheets only after the MFE's own `unmount` settles.
 */
describe('MfeHandlerMF - stylesheet wrapper keeps the mount contract', () => {
  // The reveal runs when the strategy has resolved the stylesheet wait, a few
  // microtasks after the last link settles; this lets them run.
  async function settleReveal(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }
  }

  class InertBridge extends ChildMfeBridge {
    readonly extDomainId = 'mock.domain';
    readonly extensionId = 'mock.extension';
    executeActionsChain(): void {}
    subscribeToProperty(): () => void {
      return () => {};
    }
    getProperty(): undefined {
      return undefined;
    }
    registerActionHandler(): void {}
  }

  interface MountObservation {
    mountContext: MfeMountContext | undefined;
    adoptedLink: InboundBridgeLink | undefined;
    stylesheetHrefs: string[];
    styleRules: string[];
  }

  // `extensionId` keys the handler's class-wide load cache, so each test
  // passes its own to get a lifecycle closed over its own `observations`.
  async function loadStyledLifecycle(
    extensionId: string,
    observations: MountObservation[],
    publicPath: string = PUBLIC_PATH,
    unmount: () => void | Promise<void> = () => {},
    cssPaths: string[] = ['assets/style.css'],
    // An MFE is untyped code loaded from a blob: its `mount` can return
    // anything, a plain handle object included, so the override is not held
    // to the lifecycle's own `void | Promise<void>`.
    mountOverride?: () => unknown,
    strategy: ErrorsHandlingStrategy = new TransientRetryErrorsHandlingStrategy({ retries: 0 })
  ) {
    const entry = buildEntry(buildManifest(publicPath), undefined, cssPaths);
    const { fetchImpl } = createFetchRouter({
      'lifecycle.js': { body: 'export default {};' },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchImpl as typeof fetch);
    const observeMount = (
      container: Element | ShadowRoot,
      _bridge: ChildMfeBridge,
      mountContext?: MfeMountContext
    ): void => {
      observations.push({
        mountContext,
        // What a `DefaultMfeRegistry` constructed inside this mount reads.
        adoptedLink: adoptAmbientInboundBridgeLink(() => {}),
        stylesheetHrefs: Array.from(
          container.querySelectorAll('link'),
          (link) => link.href
        ),
        // What the container hides or shows at the moment the MFE's
        // own mount body runs.
        styleRules: Array.from(
          container.querySelectorAll('style'),
          (style) => style.textContent ?? ''
        ),
      });
    };
    blobModuleStub.current = {
      default: {
        mount: mountOverride ?? observeMount,
        unmount,
      },
    };
    try {
      return await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy }).load(
        entry,
        extensionId
      );
    } finally {
      blobModuleStub.current = undefined;
      fetchSpy.mockRestore();
    }
  }

  // The exact text the gate style element carries. The assertion reads the
  // element's textContent, which is what the `styleRules` observation
  // records and what "the gate style's text" means here.
  const STYLESHEET_GATE_TEXT =
    ':host { opacity: 0 !important; pointer-events: none !important; transition: none !important; } ' +
    'dialog:modal { opacity: 0 !important; pointer-events: none !important; transition: none !important; } ' +
    ':popover-open { opacity: 0 !important; pointer-events: none !important; transition: none !important; } ' +
    'dialog::backdrop { opacity: 0 !important; pointer-events: none !important; transition: none !important; } ' +
    ':popover-open::backdrop { opacity: 0 !important; pointer-events: none !important; transition: none !important; }';

  // The gate text of the reveal: the same five selectors, each with only
  // the transition suppression left. The reveal tests read the gate
  // element's textContent while the reveal runs and compare it with this.
  const STYLESHEET_GATE_REVEAL_TEXT =
    ':host { transition: none !important; } ' +
    'dialog:modal { transition: none !important; } ' +
    ':popover-open { transition: none !important; } ' +
    'dialog::backdrop { transition: none !important; } ' +
    ':popover-open::backdrop { transition: none !important; }';

  it('passes the host mount context through to the MFE mount', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle('ext-styled-context', observations);
    const mountContext: MfeMountContext = {
      extensionId: 'mock.extension',
      domainId: 'mock.domain',
    };

    await lifecycle.mount(
      document.createElement('div').attachShadow({ mode: 'open' }),
      new InertBridge(),
      mountContext
    );

    expect(observations).toHaveLength(1);
    expect(observations[0].mountContext).toBe(mountContext);
  });

  it('runs the MFE mount inside the synchronous rendezvous window, after its stylesheets are in the shadow root', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle('ext-styled-rendezvous', observations);
    const bridge = new InertBridge();
    const link: InboundBridgeLink = {
      edge: bridge,
      propagateAdvertisement: () => true,
      retractAdvertisement: () => {},
      escalate: () => {},
    };
    registerInboundBridgeLink(bridge, link);

    // The same push / synchronous call / pop sequence `DefaultMountManager`
    // runs around `lifecycle.mount`.
    pushAmbientMountingBridge(bridge);
    let pending: void | Promise<void>;
    try {
      pending = lifecycle.mount(
        document.createElement('div').attachShadow({ mode: 'open' }),
        bridge
      );
    } finally {
      popAmbientMountingBridge();
    }
    await pending;

    expect(observations).toHaveLength(1);
    expect(observations[0].adoptedLink).toBe(link);
    expect(observations[0].stylesheetHrefs).toEqual([
      `${PUBLIC_PATH}assets/style.css`,
    ]);
    // The presentation gate is already in the shadow root when the MFE's
    // own mount body runs, so nothing of the MFE paints before it.
    expect(observations[0].styleRules).toHaveLength(1);
    expect(observations[0].styleRules[0]).toBe(STYLESHEET_GATE_TEXT);
    expect(observations[0].styleRules[0]).not.toContain('visibility');
  });

  it('resolves stylesheet hrefs against the host document when publicPath is root-relative', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle('ext-styled-root-relative', observations, '/');

    await lifecycle.mount(
      document.createElement('div').attachShadow({ mode: 'open' }),
      new InertBridge()
    );

    expect(observations).toHaveLength(1);
    expect(observations[0].stylesheetHrefs).toEqual([
      `${window.location.origin}/assets/style.css`,
    ]);
  });

  it('keeps the stylesheets in the shadow root while the MFE unmount is pending and removes them once it resolves', async () => {
    let finishUnmount: () => void = () => {};
    const unmountSettles = new Promise<void>((resolve) => {
      finishUnmount = resolve;
    });
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-unmount-pending',
      [],
      PUBLIC_PATH,
      () => unmountSettles
    );
    const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());

    const unmounting = lifecycle.unmount(shadowRoot);
    await Promise.resolve();
    const hrefsWhilePending = Array.from(
      shadowRoot.querySelectorAll('link'),
      (link) => link.href
    );
    finishUnmount();
    await unmounting;

    expect(hrefsWhilePending).toEqual([`${PUBLIC_PATH}assets/style.css`]);
    expect(shadowRoot.querySelectorAll('link')).toHaveLength(0);
  });

  it('removes the stylesheets when the MFE unmount rejects', async () => {
    const unmountFailure = new Error('unmount failed');
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-unmount-rejects',
      [],
      PUBLIC_PATH,
      () => Promise.reject(unmountFailure)
    );
    const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());

    const unmounting = lifecycle.unmount(shadowRoot);

    await expect(unmounting).rejects.toBe(unmountFailure);
    expect(shadowRoot.querySelectorAll('link')).toHaveLength(0);
  });

  it('hides the host until every stylesheet settles and reveals it with nothing left behind', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-reveal',
      observations,
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css', 'assets/style-b.css']
    );
    const host = document.createElement('div');
    const attributesBeforeMount = host.getAttributeNames();
    const shadowRoot = host.attachShadow({ mode: 'open' });

    await lifecycle.mount(shadowRoot, new InertBridge());

    expect(observations).toHaveLength(1);
    expect(observations[0].styleRules).toHaveLength(1);
    expect(observations[0].styleRules[0]).toBe(STYLESHEET_GATE_TEXT);
    expect(observations[0].styleRules[0]).not.toContain('visibility');
    // `pointer-events: none` is inherited, not absolute: a descendant that
    // itself declares `pointer-events: auto` stays a pointer target while
    // the stylesheets are pending. The declaration is what takes the
    // pointer input away from the host and its subtree.
    expect(observations[0].styleRules[0]).toContain(
      'pointer-events: none !important'
    );

    const links = Array.from(shadowRoot.querySelectorAll('link'));
    expect(links).toHaveLength(2);
    // One stylesheet down, one still on its way: the host stays hidden.
    links[0].dispatchEvent(new Event('load'));
    expect(shadowRoot.querySelector('style')).not.toBeNull();

    links[1].dispatchEvent(new Event('load'));
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
    expect(host.getAttributeNames()).toEqual(attributesBeforeMount);
    expect(host.getAttribute('style')).toBeNull();
  });

  it('reveals the gate and warns once naming the URL when a stylesheet errors', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const observations: MountObservation[] = [];
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-error',
        observations,
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      links[0].dispatchEvent(new Event('load'));
      links[1].dispatchEvent(new Event('error'));

      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String((warnSpy.mock.calls[0][1] as Error).message)).toContain(
        `${PUBLIC_PATH}assets/style-b.css`
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('reveals the gate and warns once naming the pending links when the bound passes', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-bound',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      vi.useFakeTimers();
      await lifecycle.mount(shadowRoot, new InertBridge());

      expect(shadowRoot.querySelector('style')).not.toBeNull();
      // One millisecond short of the bound: the gate is still up and no
      // warning has been logged yet, so a bound shortened below 10 s cannot
      // pass this test.
      await vi.advanceTimersByTimeAsync(9_999);
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const reported = warnSpy.mock.calls[0][1];
      expect(reported).toBeInstanceOf(StylesheetLoadError);
      expect((reported as StylesheetLoadError).urls).toEqual([
        `${PUBLIC_PATH}assets/style-a.css`,
        `${PUBLIC_PATH}assets/style-b.css`,
      ]);
      const message = String((reported as Error).message);
      await settleReveal();
      expect(message).toContain('assets/style-a.css');
      expect(message).toContain('assets/style-b.css');
    } finally {
      vi.useRealTimers();
      warnSpy.mockRestore();
    }
  });

  // jsdom cannot show a fade, so these pin the sequence instead: the reveal
  // must swap the gate text for the reveal rules, resolve the style with
  // one read of the host while the reveal rules are in place, and only then
  // remove the gate element.
  it('reads the host style while the gate holds the reveal text and then removes the gate when a link loads', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-reveal-load',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style.css']
    );
    // The host is connected: on a detached host the gate element is not
    // connected either, and the reveal then skips its steps and removes the
    // gate plainly, which is not the sequence this test pins.
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    const gate = shadowRoot.querySelector('style');
    expect(gate).not.toBeNull();

    const reads: { isHost: boolean; gatePresent: boolean; gateText: string | null }[] = [];
    const original = window.getComputedStyle.bind(window);
    const computedSpy = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((element, pseudoElement) => {
        reads.push({
          isHost: element === host,
          gatePresent: gate!.isConnected,
          gateText: gate!.textContent,
        });
        return original(element, pseudoElement);
      });
    try {
      shadowRoot.querySelector('link')!.dispatchEvent(new Event('load'));

      await settleReveal();
      expect(reads).toEqual([
        {
          isHost: true,
          gatePresent: true,
          gateText: STYLESHEET_GATE_REVEAL_TEXT,
        },
      ]);
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      computedSpy.mockRestore();
      host.remove();
    }
  });

  it('reads the host style while the gate holds the reveal text and then removes the gate when the bound passes', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The original is captured before the spy replaces the property, so the
    // mock can call through to it.
    const original = window.getComputedStyle.bind(window);
    const computedSpy = vi.spyOn(window, 'getComputedStyle');
    let connectedHost: HTMLElement | undefined;
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-reveal-bound',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      // The host is connected: on a detached host the gate element is not
      // connected either, and the reveal then skips its steps and removes
      // the gate plainly, which is not the sequence this test pins.
      const host = document.createElement('div');
      document.body.appendChild(host);
      connectedHost = host;
      const shadowRoot = host.attachShadow({ mode: 'open' });

      vi.useFakeTimers();
      await lifecycle.mount(shadowRoot, new InertBridge());
      const gate = shadowRoot.querySelector('style');
      expect(gate).not.toBeNull();

      const reads: { isHost: boolean; gatePresent: boolean; gateText: string | null }[] = [];
      computedSpy.mockImplementation((element, pseudoElement) => {
        reads.push({
          isHost: element === host,
          gatePresent: gate!.isConnected,
          gateText: gate!.textContent,
        });
        return original(element, pseudoElement);
      });

      await vi.advanceTimersByTimeAsync(10_000);

      expect(reads).toEqual([
        {
          isHost: true,
          gatePresent: true,
          gateText: STYLESHEET_GATE_REVEAL_TEXT,
        },
      ]);
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.useRealTimers();
      computedSpy.mockRestore();
      connectedHost?.remove();
      warnSpy.mockRestore();
    }
  });

  it('removes the gate on a link load when the host style read throws, and no error escapes the load', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-reveal-read-throws',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style.css']
    );
    // The host is connected so the reveal reaches the read.
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    expect(shadowRoot.querySelector('style')).not.toBeNull();

    // An error thrown by a listener is reported on the window, not thrown
    // by `dispatchEvent`, so the window's error events are collected.
    const escaped: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      escaped.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    const computedSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
      throw new Error('style read replaced');
    });
    try {
      shadowRoot.querySelector('link')!.dispatchEvent(new Event('load'));

      await settleReveal();
      expect(computedSpy).toHaveBeenCalled();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(escaped).toEqual([]);
    } finally {
      computedSpy.mockRestore();
      window.removeEventListener('error', onError);
      await lifecycle.unmount(shadowRoot);
      host.remove();
    }
  });

  it('removes the gate on unmount with links pending without the reveal steps', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-reveal-cancel',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style.css']
    );
    // The host is connected here too: on a detached host the reveal would
    // skip its steps for the wrong reason and this negative control would
    // not prove that the cancel path leaves the gate text alone.
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    const gate = shadowRoot.querySelector('style');
    expect(gate).not.toBeNull();

    const computedSpy = vi.spyOn(window, 'getComputedStyle');
    // The gate element's own observer: a textContent replacement removes and
    // adds a text node, so any step 1 on the cancel path would record here;
    // the removal from the shadow root records nothing on it.
    const gateObserver = new MutationObserver(() => {});
    gateObserver.observe(gate!, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    try {
      await lifecycle.unmount(shadowRoot);

      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(gateObserver.takeRecords()).toEqual([]);
      expect(computedSpy.mock.calls.filter(([element]) => element === host)).toEqual([]);
    } finally {
      computedSpy.mockRestore();
      host.remove();
    }
  });

  it('ignores the stylesheet events of an attempt a later mount replaced', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-attempt',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());
      const firstAttemptLinks = Array.from(shadowRoot.querySelectorAll('link'));

      await lifecycle.unmount(shadowRoot);
      await lifecycle.mount(shadowRoot, new InertBridge());

      const secondGate = shadowRoot.querySelector('style');
      expect(secondGate).not.toBeNull();

      // The first attempt is cancelled: its late events remove nothing and
      // warn about nothing.
      firstAttemptLinks[0].dispatchEvent(new Event('load'));
      firstAttemptLinks[1].dispatchEvent(new Event('error'));
      expect(shadowRoot.querySelector('style')).toBe(secondGate);
      expect(warnSpy).not.toHaveBeenCalled();

      const secondAttemptLinks = Array.from(
        shadowRoot.querySelectorAll('link')
      );
      secondAttemptLinks.forEach((link) => link.dispatchEvent(new Event('load')));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('replaces a reused link without a sheet on a later mount so its load can settle the new gate', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-remount-failed',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());
      const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
      firstLinks[0]!.dispatchEvent(new Event('error'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();

      // A later mount into the same container without an unmount: a link
      // whose load already failed never fires again, so it must not be kept.
      await lifecycle.mount(shadowRoot, new InertBridge());

      const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
      expect(secondLinks).toHaveLength(1);
      expect(secondLinks[0]).not.toBe(firstLinks[0]);
      expect(secondLinks[0].href).toBe(firstLinks[0].href);
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      secondLinks[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('cancels the pending gate attempt when the wrapper mount throws and rethrows the error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = stubAnimationFrames();
    try {
      const mountFailure = new Error('mount failed');
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-mount-throws',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css'],
        () => {
          throw mountFailure;
        }
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      vi.useFakeTimers();

      // The gate attempt exists by now: the gate element is in the shadow
      // root, the frame loop is scheduled and the 10 s bound is running.
      let thrown: unknown;
      try {
        lifecycle.mount(shadowRoot, new InertBridge());
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(mountFailure);
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(shadowRoot.querySelectorAll('link')).toHaveLength(0);
      // Nothing of the attempt is left waiting: no frame callback, no timer
      // warning at the bound.
      expect(frames.pendingFrameCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  it('keeps the replacement mount styles when the mount that started it throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mountFailure = new Error('mount failed after replacement');
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      const replacement = await loadStyledLifecycle(
        'ext-styled-gate-throw-replacement',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-c.css']
      );
      // The throwing mount declares more stylesheets than the replacement:
      // its second link sits at an index the replacement's list does not
      // have, so the replacement's injection must remove it.
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-throw-with-replacement',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css'],
        () => {
          // A synchronous mount that starts a replacement in the same
          // shadow root and then throws: the replacement's attempt is the
          // container's current one from here on, so the throwing catch
          // must leave the replacement's gate and stylesheets alone.
          replacement.mount(shadowRoot, new InertBridge());
          throw mountFailure;
        }
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();

      let thrown: unknown;
      try {
        lifecycle.mount(shadowRoot, new InertBridge());
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(mountFailure);
      // The replacement's gate element and its stylesheet link survive the
      // throwing mount that started them.
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      const links = Array.from(shadowRoot.querySelectorAll('link'));
      expect(links).toHaveLength(1);
      expect(links[0].href).toBe(`${PUBLIC_PATH}assets/style-c.css`);

      // The replacement's gate still reveals on its links' load.
      links.forEach((link) => link.dispatchEvent(new Event('load')));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('removes the stylesheet link an earlier mount left at an index the next mount does not have', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });
    const first = await loadStyledLifecycle(
      'ext-styled-surplus-first',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css', 'assets/style-b.css']
    );
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-surplus-second',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-c.css']
    );
    // The loads write their own diagnostic lines; the gate's warnings are counted from here.
    warnSpy.mockClear();
    try {
      await first.mount(shadowRoot, new InertBridge());
      expect(shadowRoot.querySelectorAll('link')).toHaveLength(2);

      // A mount of another lifecycle into the same container without an
      // unmount in between.
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      expect(links).toHaveLength(1);
      expect(links[0].href).toBe(`${PUBLIC_PATH}assets/style-c.css`);
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      links[0].dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      await lifecycle.unmount(shadowRoot);
      warnSpy.mockRestore();
    }
  });

  it('cancels the pending gate attempt when the wrapper mount rejects asynchronously and the caller receives the same rejection', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = stubAnimationFrames();
    try {
      const mountFailure = new Error('mount rejected');
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-mount-rejects',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css'],
        () => Promise.reject(mountFailure)
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      vi.useFakeTimers();

      // The gate attempt exists by now: the gate element is in the shadow
      // root, the frame loop is scheduled and the 10 s bound is running, all
      // while the microfrontend's own mount promise is still pending.
      let rejected: unknown;
      try {
        await lifecycle.mount(shadowRoot, new InertBridge());
      } catch (error) {
        rejected = error;
      }

      expect(rejected).toBe(mountFailure);
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(shadowRoot.querySelectorAll('link')).toHaveLength(0);
      // Nothing of the attempt is left waiting: no frame callback, no timer
      // warning at the bound.
      expect(frames.pendingFrameCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  it('leaves the later mount attempt in place when a replaced mount rejects asynchronously', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const staleFailure = new Error('stale mount rejected');
      // Only the first mount of this lifecycle rejects; the later mount is
      // the container's current attempt while the stale rejection arrives.
      let mountCount = 0;
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-stale-rejection',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css'],
        () => {
          mountCount += 1;
          if (mountCount === 1) {
            return Promise.reject(staleFailure);
          }
          return undefined;
        }
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      vi.useFakeTimers();

      const stale = lifecycle.mount(shadowRoot, new InertBridge());
      const staleRejection = expect(stale).rejects.toBe(staleFailure);
      // A later mount into the same container without an unmount cancels the
      // first attempt and opens its own; the first mount's rejection arrives
      // only after that replacement.
      await lifecycle.mount(shadowRoot, new InertBridge());

      await staleRejection;
      // Nothing of the later mount is removed: its gate element and its
      // links are still there and its bound is still running.
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(shadowRoot.querySelectorAll('link')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  it('returns a plain-object mount result unchanged and keeps the injected stylesheets', async () => {
    const mountResult: { handle: string } = { handle: 'react-root' };
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-mount-plain-object',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css'],
      () => mountResult
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });

    // A plain object is not a thenable: attaching a rejection branch to it
    // threw a TypeError here and the catch removed the stylesheets of a
    // mount that had succeeded. The wrapper must hand the value back
    // unchanged and leave its attempt alone.
    const outcome: unknown = lifecycle.mount(shadowRoot, new InertBridge());

    expect(outcome).toBe(mountResult);
    // The attempt is still open: the gate is in place and the link waits
    // for its load event, which settles the attempt as a browser would.
    expect(shadowRoot.querySelector('style')).not.toBeNull();
    shadowRoot.querySelector('link')!.dispatchEvent(new Event('load'));
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
    expect(shadowRoot.querySelectorAll('link')).toHaveLength(1);
  });

  it('replaces a kept link with a sheet whose href changed on a later mount so the new gate watches the new load', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-reused-link-old-href',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
    applyStylesheet(firstLinks[0]!);
    // The first attempt settles before the remount: the sheet is applied
    // and its load event reveals that attempt's gate, so the only gate the
    // rest of the test can see is the remount's own.
    firstLinks[0]!.dispatchEvent(new Event('load'));
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();

    // A later mount into the same container wants a different stylesheet in
    // the same slot: the kept link has a sheet, but it serves the old URL.
    const remounted = await loadStyledLifecycle(
      'ext-styled-gate-reused-link-new-href',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-b.css']
    );
    await remounted.mount(shadowRoot, new InertBridge());

    const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
    expect(secondLinks).toHaveLength(1);
    expect(secondLinks[0]).not.toBe(firstLinks[0]);
    expect(secondLinks[0]!.href).toBe(`${PUBLIC_PATH}assets/style-b.css`);
    // The gate waits for the new link: the kept one's sheet must not settle
    // the new attempt.
    expect(shadowRoot.querySelector('style')).not.toBeNull();
    secondLinks[0]!.dispatchEvent(new Event('load'));
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
  });

  it('puts a replaced link in the place of the old one so the kept stylesheets stay in manifest order', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-replaced-link-keeps-order',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css', 'assets/style-b.css']
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });
    // Unmounting in a `finally` releases the gate this mount leaves pending:
    // under real timers its bound warning would fire inside a later test
    // that spies on `console.warn`, even when an assertion fails here.
    try {
      await lifecycle.mount(shadowRoot, new InertBridge());
      const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
      expect(firstLinks.map((link) => link.href)).toEqual([
        `${PUBLIC_PATH}assets/style-a.css`,
        `${PUBLIC_PATH}assets/style-b.css`,
      ]);
      // The first kept link serves no sheet any more, the second still does:
      // only the first one has to be replaced on the remount.
      applyStylesheet(firstLinks[1]!);

      await lifecycle.mount(shadowRoot, new InertBridge());

      const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
      expect(secondLinks.map((link) => link.href)).toEqual([
        `${PUBLIC_PATH}assets/style-a.css`,
        `${PUBLIC_PATH}assets/style-b.css`,
      ]);
      expect(secondLinks[0]).not.toBe(firstLinks[0]);
      expect(secondLinks[1]).toBe(firstLinks[1]);
    } finally {
      await lifecycle.unmount(shadowRoot);
    }
  });

  it('removes the gate on unmount while links are pending and leaves no timer behind', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-unmount',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      vi.useFakeTimers();
      await lifecycle.mount(shadowRoot, new InertBridge());
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      await lifecycle.unmount(shadowRoot);

      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(shadowRoot.querySelectorAll('link')).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      warnSpy.mockRestore();
    }
  });

  it('injects no gate into a container that is not a shadow root', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-plain-container',
      observations
    );
    const container = document.createElement('div');

    await lifecycle.mount(container, new InertBridge());

    expect(observations).toHaveLength(1);
    expect(observations[0].styleRules).toEqual([]);
    expect(container.querySelectorAll('style')).toHaveLength(0);
    expect(container.querySelectorAll('link')).toHaveLength(1);
  });

  it('injects no gate and no stylesheet when the entry declares none', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-unstyled-no-gate',
      observations,
      PUBLIC_PATH,
      () => {},
      []
    );
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });

    await lifecycle.mount(shadowRoot, new InertBridge());

    expect(observations).toHaveLength(1);
    expect(shadowRoot.querySelector('style')).toBeNull();
    expect(shadowRoot.querySelectorAll('link')).toHaveLength(0);
    expect(host.getAttributeNames()).toEqual([]);
    expect(host.getAttribute('style')).toBeNull();
  });

  /**
   * An observer over a shadow root, started before the mount it watches:
   * child and subtree, the options both gate-insert checks share. Started
   * before the mount, so an insert that a later removal undoes is still
   * recorded: the final DOM alone cannot tell those apart.
   */
  function observeShadowRoot(shadowRoot: ShadowRoot): MutationObserver {
    const observer = new MutationObserver(() => {});
    observer.observe(shadowRoot, { childList: true, subtree: true });
    return observer;
  }

  /** The gate inserts the observer has recorded so far, drained at once. */
  function gateInsertsOf(observer: MutationObserver): HTMLElement[] {
    return observer
      .takeRecords()
      .flatMap((record) => Array.from(record.addedNodes))
      .filter(
        (node): node is HTMLElement =>
          node instanceof HTMLElement &&
          node.id === '__frontx-mfe-style-gate'
      );
  }

  it('never inserts a gate element into the shadow root when the entry declares no stylesheets', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-unstyled-no-gate-observer',
      observations,
      PUBLIC_PATH,
      () => {},
      []
    );
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const observer = observeShadowRoot(shadowRoot);

    // No await before takeRecords: the wrapper's mount is synchronous, and
    // the observer's callback would drain the record queue at the first
    // microtask checkpoint, hiding an insert a later removal undid. The
    // styled twin of this test below records the gate insert on the same
    // observer setup, so an empty record list here is evidence of no
    // insert, not of a blind observer.
    const pending = lifecycle.mount(shadowRoot, new InertBridge());
    const inserted = gateInsertsOf(observer);
    await pending;
    expect(inserted).toEqual([]);
    observer.disconnect();
  });

  it('records exactly one gate element insert for a styled entry on the same observer', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-observer',
      observations,
      PUBLIC_PATH,
      () => {},
      ['assets/style.css']
    );
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const observer = observeShadowRoot(shadowRoot);

    // The same synchronous mount, the same takeRecords: the insert of the
    // gate style element the no-stylesheets test above expects to be absent
    // is present and single here, so that test's empty list is meaningful.
    // Unmounting in a `finally` releases the gate this mount leaves pending:
    // under real timers its bound warning would fire inside a later test
    // that spies on `console.warn`, even when an assertion fails here.
    try {
      const pending = lifecycle.mount(shadowRoot, new InertBridge());
      const inserted = gateInsertsOf(observer);
      await pending;
      expect(inserted).toHaveLength(1);
      expect(inserted[0]!.id).toBe('__frontx-mfe-style-gate');
    } finally {
      observer.disconnect();
      await lifecycle.unmount(shadowRoot);
    }
  });

  // The preloads live in the document head, outside any shadow root: left
  // behind, one test's links would surface in a later test as duplicates.
  afterEach(() => {
    document.head
      .querySelectorAll('link[rel="preload"]')
      .forEach((link) => link.remove());
  });

  const headPreloadHrefs = (): string[] =>
    Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]'),
      (link) => link.href
    );

  it('puts a preload link for every stylesheet in the document head while the load still waits for its JavaScript', async () => {
    const entry = buildEntry(buildManifest(PUBLIC_PATH), undefined, ['assets/style.css']);
    let releaseEntry: () => void = () => {};
    const entryRequested = new Promise<void>((resolve) => {
      releaseEntry = resolve;
    });
    let headPreloadHrefsAtFirstFetch: string[] | undefined;
    const fetchStub = (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.endsWith('assets/lifecycle.js')) {
        // The snapshot is taken when the load's first fetch is dispatched,
        // not when the test later reads the head: a preload inserted after
        // the dispatch must not count as "there before the JavaScript".
        headPreloadHrefsAtFirstFetch ??= headPreloadHrefs();
        return entryRequested.then(() => jsResponse('export default {};'));
      }
      return Promise.reject(new TypeError(`unmocked fetch: ${url}`));
    };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(fetchStub as typeof fetch);
    // Declared here so the `finally` can settle it even when an assertion
    // throws before the body reaches its own release.
    let loading: Promise<unknown> = Promise.resolve();
    try {
      loading = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) }).load(
        entry,
        'ext-styled-preload-pending'
      );

      // The entry chunk request is the first fetch of the load and it is
      // held unresolved; the preloads must already be in the head.
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      expect(headPreloadHrefs()).toEqual([`${PUBLIC_PATH}assets/style.css`]);
      // The same, as the head looked at the moment the first fetch was
      // dispatched.
      expect(headPreloadHrefsAtFirstFetch).toEqual([
        `${PUBLIC_PATH}assets/style.css`,
      ]);

      blobModuleStub.current = {
        default: { mount: (): void => {}, unmount: (): void => {} },
      };
      releaseEntry();
      await expect(loading).resolves.toBeDefined();
    } finally {
      // A failed assertion must not leave the load pending: with the mocks
      // restored under it, it would only reject later on its own timeout
      // with no handler left and add an unrelated failure beside the one
      // the body reported. Release the entry and let the load settle here,
      // swallowing its outcome; the happy path has already asserted on it.
      releaseEntry();
      await loading.catch(() => {});
      blobModuleStub.current = undefined;
      fetchSpy.mockRestore();
    }
  });

  it('preloads exactly the stylesheet URLs the mount later injects as stylesheet links', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-preload-hrefs',
      observations,
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css', 'assets/style-b.css']
    );
    const preloaded = headPreloadHrefs();

    const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
    // Unmounting in a `finally` releases the gate the mount leaves pending:
    // under real timers its bound warning would fire inside a later test
    // that spies on `console.warn`, even when an assertion fails here.
    try {
      await lifecycle.mount(shadowRoot, new InertBridge());

      expect(preloaded).toEqual([
        `${PUBLIC_PATH}assets/style-a.css`,
        `${PUBLIC_PATH}assets/style-b.css`,
      ]);
      expect(preloaded).toEqual(observations[0]!.stylesheetHrefs);
    } finally {
      await lifecycle.unmount(shadowRoot);
    }
  });

  it('resolves the preload of a root-relative publicPath against the host document like the stylesheet link', async () => {
    const observations: MountObservation[] = [];
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-preload-root-relative',
      observations,
      '/'
    );
    const preloaded = headPreloadHrefs();

    const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
    // Unmounting in a `finally` releases the gate the mount leaves pending:
    // under real timers its bound warning would fire inside a later test
    // that spies on `console.warn`, even when an assertion fails here.
    try {
      await lifecycle.mount(shadowRoot, new InertBridge());

      expect(preloaded).toEqual([`${window.location.origin}/assets/style.css`]);
      expect(preloaded).toEqual(observations[0]!.stylesheetHrefs);
    } finally {
      await lifecycle.unmount(shadowRoot);
    }
  });

  it('adds one preload link per URL when the same entry loads twice and two entries name the same stylesheet', async () => {
    await loadStyledLifecycle('ext-styled-preload-dedupe-same', [], PUBLIC_PATH);
    await loadStyledLifecycle('ext-styled-preload-dedupe-again', [], PUBLIC_PATH);
    // A publicPath without the trailing slash normalises to the same
    // directory, so the stylesheet URL is the same one.
    await loadStyledLifecycle('ext-styled-preload-dedupe-absolute', [], 'http://localhost:3099');

    const preloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')
    );
    expect(preloads).toHaveLength(1);
    expect(preloads[0]!.href).toBe(`${PUBLIC_PATH}assets/style.css`);
  });

  it('does not let a preload that cannot serve a stylesheet suppress the style preload of the same URL', async () => {
    const asScript = document.createElement('link');
    asScript.setAttribute('rel', 'preload');
    // jsdom does not reflect the `as` property; the tests go through
    // `setAttribute`, which the selectors read.
    asScript.setAttribute('as', 'script');
    asScript.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(asScript);

    await loadStyledLifecycle('ext-styled-preload-as-script', []);

    const stylePreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]'
      )
    );
    expect(stylePreloads).toHaveLength(1);
    expect(stylePreloads[0]!.href).toBe(`${PUBLIC_PATH}assets/style.css`);
  });

  it('does not let a crossorigin preload of the same URL suppress the style preload', async () => {
    const crossOrigin = document.createElement('link');
    crossOrigin.setAttribute('rel', 'preload');
    crossOrigin.setAttribute('as', 'style');
    crossOrigin.setAttribute('crossorigin', 'anonymous');
    crossOrigin.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(crossOrigin);

    await loadStyledLifecycle('ext-styled-preload-crossorigin', []);

    const stylePreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]'
      )
    );
    expect(stylePreloads).toHaveLength(2);
    // The injected link sets no `crossorigin`: only a preload with the same
    // credentials mode can be the response it reuses.
    expect(stylePreloads.filter((link) => !link.hasAttribute('crossorigin')))
      .toHaveLength(1);
  });

  it('still dedupes against a compatible preload of the same URL', async () => {
    const compatible = document.createElement('link');
    compatible.setAttribute('rel', 'preload');
    compatible.setAttribute('as', 'style');
    compatible.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(compatible);

    await loadStyledLifecycle('ext-styled-preload-compatible', []);

    const stylePreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]'
      )
    );
    expect(stylePreloads).toHaveLength(1);
  });

  it('does not let a preload whose type the browser rejects for styles suppress the style preload', async () => {
    const typed = document.createElement('link');
    typed.setAttribute('rel', 'preload');
    typed.setAttribute('as', 'style');
    // A preload with a `type` the browser does not accept for a style is
    // never fetched as one, so it cannot serve the stylesheet link and must
    // not suppress the handler's own preload.
    typed.setAttribute('type', 'image/png');
    typed.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(typed);

    await loadStyledLifecycle('ext-styled-preload-type-image', []);

    // The handler's own preload never sets a `type`, so the links without
    // one are exactly the ones it added.
    const ownPreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]:not([type])'
      )
    );
    expect(ownPreloads).toHaveLength(1);
    expect(ownPreloads[0]!.href).toBe(`${PUBLIC_PATH}assets/style.css`);
  });

  it('does not let a preload whose type is malformed suppress the style preload', async () => {
    const malformed = document.createElement('link');
    malformed.setAttribute('rel', 'preload');
    malformed.setAttribute('as', 'style');
    // A non-empty `type` without a valid MIME essence, such as a bare
    // parameter, is rejected by the browser and must not suppress the
    // handler's own preload.
    malformed.setAttribute('type', '; charset=utf-8');
    malformed.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(malformed);

    await loadStyledLifecycle('ext-styled-preload-type-malformed', []);

    const ownPreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]:not([type])'
      )
    );
    expect(ownPreloads).toHaveLength(1);
    expect(ownPreloads[0]!.href).toBe(`${PUBLIC_PATH}assets/style.css`);
  });

  it('still dedupes against a compatible preload whose type is text/css', async () => {
    const compatible = document.createElement('link');
    compatible.setAttribute('rel', 'preload');
    compatible.setAttribute('as', 'style');
    compatible.setAttribute('type', 'text/css');
    compatible.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(compatible);

    await loadStyledLifecycle('ext-styled-preload-type-css', []);

    const stylePreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]'
      )
    );
    expect(stylePreloads).toHaveLength(1);
  });

  it('still dedupes against a compatible preload whose type is text/css with a charset', async () => {
    const compatible = document.createElement('link');
    compatible.setAttribute('rel', 'preload');
    compatible.setAttribute('as', 'style');
    // Browsers compare the MIME essence, so a `type` with parameters is
    // still a style preload the stylesheet link can reuse.
    compatible.setAttribute('type', 'text/css; charset=utf-8');
    compatible.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(compatible);

    await loadStyledLifecycle('ext-styled-preload-type-css-charset', []);

    const stylePreloads = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="style"]'
      )
    );
    expect(stylePreloads).toHaveLength(1);
  });

  it('does not let a preload whose media does not match the document suppress the style preload', async () => {
    // A preload with a `media` that does not match the document, `print` on
    // a screen for one, is never fetched by the browser, so it cannot serve
    // the stylesheet link and must not suppress the handler's own preload.
    const matchMediaStub = vi.fn(
      () => ({ matches: false }) as MediaQueryList
    );
    vi.stubGlobal('matchMedia', matchMediaStub);
    const printed = document.createElement('link');
    printed.setAttribute('rel', 'preload');
    printed.setAttribute('as', 'style');
    printed.setAttribute('media', 'print');
    printed.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(printed);

    try {
      await loadStyledLifecycle('ext-styled-preload-media-unmatched', []);

      // The handler's own preload sets no `media`, so the links without one
      // are exactly the ones it added.
      const ownPreloads = Array.from(
        document.head.querySelectorAll<HTMLLinkElement>(
          'link[rel="preload"][as="style"]:not([type]):not([media])'
        )
      );
      expect(ownPreloads).toHaveLength(1);
      expect(ownPreloads[0]!.href).toBe(`${PUBLIC_PATH}assets/style.css`);
      expect(matchMediaStub).toHaveBeenCalledWith('print');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('still dedupes against a compatible preload whose media matches the document', async () => {
    const matchMediaStub = vi.fn(() => ({ matches: true }) as MediaQueryList);
    vi.stubGlobal('matchMedia', matchMediaStub);
    const matching = document.createElement('link');
    matching.setAttribute('rel', 'preload');
    matching.setAttribute('as', 'style');
    matching.setAttribute('media', 'print');
    matching.setAttribute('href', `${PUBLIC_PATH}assets/style.css`);
    document.head.appendChild(matching);

    try {
      await loadStyledLifecycle('ext-styled-preload-media-matching', []);

      const stylePreloads = Array.from(
        document.head.querySelectorAll<HTMLLinkElement>(
          'link[rel="preload"][as="style"]'
        )
      );
      expect(stylePreloads).toHaveLength(1);
      expect(stylePreloads[0]!.href).toBe(`${PUBLIC_PATH}assets/style.css`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('adds no preload link when the entry declares no stylesheets', async () => {
    const observations: MountObservation[] = [];
    await loadStyledLifecycle(
      'ext-styled-preload-none',
      observations,
      PUBLIC_PATH,
      () => {},
      []
    );

    expect(document.head.querySelectorAll('link[rel="preload"]')).toHaveLength(0);
  });

  it('marks each preload link with rel=preload, as=style and no crossorigin', async () => {
    await loadStyledLifecycle('ext-styled-preload-attrs', [], PUBLIC_PATH);

    const links = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')
    );
    expect(links).toHaveLength(1);
    const link = links[0]!;
    expect(link.getAttribute('rel')).toBe('preload');
    expect(link.getAttribute('as')).toBe('style');
    expect(link.hasAttribute('crossorigin')).toBe(false);
  });

  it('rejects a protocol-relative sharedBase before any stylesheet preload reaches the document', async () => {
    // The manifest carries a list with one unit for the exposed module.
    const unit = {
      location: 'shared/react/index.abc.js',
      contentHash: sha256Hex('export const r = 1;\n'),
      answers: ['react'],
      imports: [],
    };
    const manifest = buildManifest(PUBLIC_PATH);
    manifest.metaData.sharedBase = '//evil.example.com/shared/';
    manifest.units = [unit];
    manifest.lists = {
      './lifecycle': { units: [unit.contentHash], ownChunks: [] },
    };
    const entry = buildEntry(manifest, undefined, ['assets/style.css']);

    const appendSpy = vi.spyOn(document.head, 'appendChild');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('no fetch of the load is expected'));
    try {
      const outcome = await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) })
        .load(entry, 'ext-preload-sharedbase-invalid')
        .then(() => null, (error: unknown) => error);

      expect(outcome).toBeInstanceOf(MfeLoadError);
      expect((outcome as MfeLoadError).message).toContain('sharedBase');
      // The sharedBase is a manifest field the handler refuses: the refusal
      // must come before any request of the load, and a preload link in the
      // document head is one.
      expect(
        document.head.querySelectorAll('link[rel="preload"]')
      ).toHaveLength(0);
      const appendedLinks = appendSpy.mock.calls
        .map((call) => call[0] as Element)
        .filter((node) => node?.tagName === 'LINK');
      expect(appendedLinks).toEqual([]);
    } finally {
      appendSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it('rejects a protocol-relative unit location before any stylesheet preload reaches the document', async () => {
    const unit = {
      location: '//evil.example.com/shared/react/index.abc.js',
      contentHash: sha256Hex('export const r = 1;\n'),
      answers: ['react'],
      imports: [],
    };
    const manifest = buildManifest(PUBLIC_PATH);
    manifest.units = [unit];
    manifest.lists = {
      './lifecycle': { units: [unit.contentHash], ownChunks: [] },
    };
    const entry = buildEntry(manifest, undefined, ['assets/style.css']);

    const appendSpy = vi.spyOn(document.head, 'appendChild');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('no fetch of the load is expected'));
    try {
      const outcome = await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) })
        .load(entry, 'ext-preload-unit-location-invalid')
        .then(() => null, (error: unknown) => error);

      expect(outcome).toBeInstanceOf(MfeLoadError);
      expect((outcome as MfeLoadError).message).toContain('shared-file location');
      // The unit location is a manifest field the handler refuses: the
      // refusal must come before any request of the load, and a preload
      // link in the document head is one.
      expect(
        document.head.querySelectorAll('link[rel="preload"]')
      ).toHaveLength(0);
      const appendedLinks = appendSpy.mock.calls
        .map((call) => call[0] as Element)
        .filter((node) => node?.tagName === 'LINK');
      expect(appendedLinks).toEqual([]);
    } finally {
      appendSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it('rejects a list naming a content identity the units lack before any stylesheet preload reaches the document', async () => {
    const manifest = buildManifest(PUBLIC_PATH);
    manifest.units = [
      {
        location: 'shared/react/index.abc.js',
        contentHash: sha256Hex('export const r = 1;\n'),
        answers: ['react'],
        imports: [],
      },
    ];
    manifest.lists = {
      './lifecycle': {
        units: [sha256Hex('export const missing = 1;\n')],
        ownChunks: [],
      },
    };
    const entry = buildEntry(manifest, undefined, ['assets/style.css']);

    const appendSpy = vi.spyOn(document.head, 'appendChild');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('no fetch of the load is expected'));
    try {
      const outcome = await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) })
        .load(entry, 'ext-preload-list-units-invalid')
        .then(() => null, (error: unknown) => error);

      expect(outcome).toBeInstanceOf(MfeLoadError);
      expect((outcome as MfeLoadError).message).toContain('does not hold');
      // The list's content identities are manifest data the handler
      // refuses: the refusal must come before any request of the load, and
      // a preload link in the document head is one.
      expect(
        document.head.querySelectorAll('link[rel="preload"]')
      ).toHaveLength(0);
      const appendedLinks = appendSpy.mock.calls
        .map((call) => call[0] as Element)
        .filter((node) => node?.tagName === 'LINK');
      expect(appendedLinks).toEqual([]);
    } finally {
      appendSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it('refuses a manifest without the exposed module\'s list and requests no stylesheet for it', async () => {
    const manifest = buildManifest(PUBLIC_PATH);
    manifest.lists = {};
    const entry = buildEntry(manifest, undefined, ['assets/style.css']);

    const appendSpy = vi.spyOn(document.head, 'appendChild');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('no fetch of the load is expected'));
    try {
      const outcome = await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) })
        .load(entry, 'ext-preload-list-missing')
        .then(() => null, (error: unknown) => error);

      expect(outcome).toBeInstanceOf(MfeLoadError);
      expect((outcome as MfeLoadError).message).toContain('lists["./lifecycle"] is missing');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(
        document.head.querySelectorAll('link[rel="preload"]')
      ).toHaveLength(0);
      const appendedLinks = appendSpy.mock.calls
        .map((call) => call[0] as Element)
        .filter((node) => node?.tagName === 'LINK');
      expect(appendedLinks).toEqual([]);
    } finally {
      appendSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  /**
   * A controllable `requestAnimationFrame` / `cancelAnimationFrame` pair.
   *
   * jsdom does not implement `requestAnimationFrame`, so the stub is always
   * installed explicitly: callbacks collect in a queue and run only when
   * `runAnimationFrames` is called, which keeps the test in charge of which
   * animation frame the gate check runs in. Cancellation removes a queued
   * callback, so `pendingFrameCount` doubles as the observable "does the
   * gate still ask for frames" answer.
   */
  function stubAnimationFrames(): {
    pendingFrameCount: () => number;
    runAnimationFrames: () => void;
    cancelledHandles: () => number[];
  } {
    const pending = new Map<number, FrameRequestCallback>();
    const cancelled: number[] = [];
    let nextHandle = 1;
    const request = vi.fn((callback: FrameRequestCallback): number => {
      const handle = nextHandle;
      nextHandle += 1;
      pending.set(handle, callback);
      return handle;
    });
    const cancel = vi.fn((handle: number): void => {
      cancelled.push(handle);
      pending.delete(handle);
    });
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    return {
      pendingFrameCount: () => pending.size,
      runAnimationFrames: () => {
        const callbacks = Array.from(pending.values());
        pending.clear();
        callbacks.forEach((callback) => callback(0));
      },
      cancelledHandles: () => Array.from(cancelled),
    };
  }

  // jsdom never attaches a stylesheet to a link element, so the getter
  // stands in for a browser that serves the stylesheet from its memory
  // cache: the styles are applied, the sheet is attached and fully parsed
  // (an empty rule list, no import waiting on its own sheet) while the
  // `load` event has yet to be dispatched.
  function applyStylesheet(link: HTMLLinkElement): void {
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () => ({ cssRules: [] }),
    });
  }

  it('reveals the host in the animation frame in which every injected stylesheet has a sheet, without a load event', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-reveal',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      expect(links).toHaveLength(2);
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      // Sealing the attempt scheduled exactly one frame check.
      expect(frames.pendingFrameCount()).toBe(1);

      links.forEach(applyStylesheet);
      frames.runAnimationFrames();

      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(frames.pendingFrameCount()).toBe(0);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  it('keeps the host hidden across animation frames while one stylesheet has no sheet and reveals it in the frame the sheet appears', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-partial',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applyStylesheet(links[0]!);
      frames.runAnimationFrames();

      // One stylesheet applied, the other not: the host stays hidden and
      // the attempt asks for the next frame.
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(frames.pendingFrameCount()).toBe(1);

      applyStylesheet(links[1]!);
      frames.runAnimationFrames();

      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(frames.pendingFrameCount()).toBe(0);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  // Chromium attaches a link's sheet before it parses it and tracks loading
  // separately, so a slow `@import` inside the file leaves the sheet attached
  // while the import rule's `styleSheet` is still null and no rule of the
  // imported file is applied. A probe on Chromium 143 measured on such a page
  // (the imported file answered after 2 s): the sheet non-null at 54 ms, the
  // import rule's `styleSheet` null at 54 ms, the `load` event and the
  // applied rules only at 2051 ms.
  function applyPartialImport(link: HTMLLinkElement): void {
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () => ({ cssRules: [{ styleSheet: null }] }),
    });
  }

  it('keeps the host hidden while the sheet is attached but an import inside it is still loading', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-import-pending',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applyPartialImport(links[0]!);
      frames.runAnimationFrames();

      // The sheet is attached, the imported sheet is not there: the gate
      // keeps waiting and keeps asking for frames.
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(frames.pendingFrameCount()).toBe(1);

      links[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  // A cross-origin sheet answers the `cssRules` read with a throw, and
  // Chromium attaches the sheet before it parses the file, so the sheet can
  // be non-null while the link's `@import`s are still on their way.
  function applyCrossOriginSheet(link: HTMLLinkElement): void {
    const crossOriginSheet = {
      get cssRules(): CSSRuleList {
        throw new TypeError('Failed to read cssRules: cross-origin sheet');
      },
    } as unknown as CSSStyleSheet;
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () => crossOriginSheet,
    });
  }

  it('keeps a fresh link whose sheet is unreadable pending until its load event', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-cross-origin-fresh',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applyCrossOriginSheet(links[0]!);
      frames.runAnimationFrames();

      // The sheet is attached but its rules cannot be read and the link has
      // not reported yet: that is not readiness, since its imports may
      // still be arriving. The gate stays until the link reports.
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      links[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts a link whose load event has fired as ready on a later mount', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-cross-origin-reused',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
    applyCrossOriginSheet(firstLinks[0]!);

    // The link reports during the first mount: its load event fires and the
    // unreadable sheet has been seen reported since. An already loaded link
    // fires no load or error event again, so a later mount counts the same
    // link ready by that report and the new gate reveals at once.
    firstLinks[0]!.dispatchEvent(new Event('load'));

    await lifecycle.mount(shadowRoot, new InertBridge());

    const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
    expect(secondLinks[0]).toBe(firstLinks[0]);
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
  });

  it('keeps a reused link that has not reported yet pending until its load event', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-cross-origin-unreported',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());
      const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
      applyCrossOriginSheet(firstLinks[0]!);

      // The first mount's link has attached its sheet but has fired no load
      // or error event, so it has not reported yet. A second mount into the
      // same container reuses that link, and its gate waits: an unreadable
      // sheet counts as applied only for a link whose load or error event
      // has already been seen.
      await lifecycle.mount(shadowRoot, new InertBridge());

      const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
      expect(secondLinks[0]).toBe(firstLinks[0]);
      frames.runAnimationFrames();
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      firstLinks[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts a reused link whose load event has fired as ready even when an import inside its sheet has no sheet', async () => {
    const frames = stubAnimationFrames();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-unfetched-import-reused',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
      // An import the browser decided never to fetch, one whose `supports()`
      // condition is false for example, keeps its rule's `styleSheet` null
      // for the link's whole life, also after the link has loaded.
      applyPartialImport(firstLinks[0]!);
      frames.runAnimationFrames();

      // Before the link reports, the import without its own sheet keeps the
      // gate up, as for any unreported link.
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      firstLinks[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();

      warnSpy.mockClear();

      // A second mount into the same container reuses the link. The import
      // inside its sheet still has no sheet of its own and will never grow
      // one, but the link's load event has already been seen: the gate is
      // removed without any new event and without waiting for the bound,
      // so no timeout warning is logged either.
      await lifecycle.mount(shadowRoot, new InertBridge());
      frames.runAnimationFrames();

      const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
      expect(secondLinks[0]).toBe(firstLinks[0]);
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  // A readable sheet that imports a cross-origin one: the link's own rule
  // list answers, the imported sheet's `cssRules` read throws. What holds
  // for an unreadable top-level sheet holds for this one too, at any depth
  // of the import tree.
  function applyReadableSheetWithUnreadableImport(link: HTMLLinkElement): void {
    const importedSheet = {
      get cssRules(): CSSRuleList {
        throw new TypeError('Failed to read cssRules: cross-origin sheet');
      },
    } as unknown as CSSStyleSheet;
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () => ({ cssRules: [{ styleSheet: importedSheet }] }),
    });
  }

  it('keeps a fresh link whose readable sheet imports an unreadable sheet pending until its load event', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-nested-cross-origin-fresh',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applyReadableSheetWithUnreadableImport(links[0]!);
      frames.runAnimationFrames();

      // The link's own sheet reads, but the sheet it imports cannot be
      // read and the link has not reported yet: the imported sheet may
      // still be bringing its own imports in, so this is not readiness.
      // The gate stays until the link reports.
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      links[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts a reused link whose readable sheet imports an unreadable sheet as ready on a later mount', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-nested-cross-origin-reused',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
    applyReadableSheetWithUnreadableImport(firstLinks[0]!);

    // The link reports during the first mount: its load event fires. An
    // already loaded link fires no load or error event again, so a later
    // mount counts the same link ready by that report, its unreadable
    // nested import included, and the new gate reveals at once.
    firstLinks[0]!.dispatchEvent(new Event('load'));

    await lifecycle.mount(shadowRoot, new InertBridge());

    const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
    expect(secondLinks[0]).toBe(firstLinks[0]);
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
  });

  // The walk stops at the first rule of the sheet that carries
  // declarations (`style` in the rule), since CSS allows no `@import`
  // after such a rule. A style rule first, a pending import after it: the
  // later rule's `styleSheet` getter counts its reads so the test can
  // prove the scan never touched it.
  function applySheetWithStyleRuleBeforePendingImport(link: HTMLLinkElement): {
    importRuleStyleSheetReads: () => number;
  } {
    let reads = 0;
    const pendingImportRule = {
      get styleSheet(): CSSStyleSheet | null {
        reads += 1;
        return null;
      },
    };
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () =>
        ({
          cssRules: [
            { selectorText: '.a', style: {} },
            // A parsed sheet cannot hold an import after a style rule; the
            // later rule exists only to prove the walk stops.
            pendingImportRule,
          ],
        }) as unknown as CSSStyleSheet,
    });
    return { importRuleStyleSheetReads: () => reads };
  }

  it('treats a sheet whose first rule is a style rule as clear without reading a later pending import', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-scan-stops-at-style-rule',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      const probe = applySheetWithStyleRuleBeforePendingImport(links[0]!);
      frames.runAnimationFrames();

      // The scan stops at the style rule: the pending import behind it is
      // never read, the sheet counts as clear and the gate reveals.
      expect(probe.importRuleStyleSheetReads()).toBe(0);
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(frames.pendingFrameCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // A `@layer` statement rule carries a `nameList` and no `cssRules`; it is
  // skipped, not a stop, so an import rule after it still holds the gate.
  function applySheetWithLayerStatementThenPendingImport(
    link: HTMLLinkElement
  ): void {
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () =>
        ({
          cssRules: [{ nameList: ['gate-probe'] }, { styleSheet: null }],
        }) as unknown as CSSStyleSheet,
    });
  }

  it('keeps the host hidden when a layer statement rule precedes a pending import', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-scan-layer-statement',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applySheetWithLayerStatementThenPendingImport(links[0]!);
      frames.runAnimationFrames();

      // The layer statement is skipped and the import rule behind it is
      // still without its own sheet: the gate keeps waiting.
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(frames.pendingFrameCount()).toBe(1);

      links[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // An unreadable imported sheet followed by a style rule: the `unreadable`
  // finding is accumulated before the scan stops at the style rule, and it
  // is kept, so an unreported link stays pending until its load event.
  function applySheetWithUnreadableImportThenStyleRule(
    link: HTMLLinkElement
  ): void {
    const importedSheet = {
      get cssRules(): CSSRuleList {
        throw new TypeError('Failed to read cssRules: cross-origin sheet');
      },
    } as unknown as CSSStyleSheet;
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () =>
        ({
          cssRules: [
            { styleSheet: importedSheet },
            { selectorText: '.a', style: {} },
          ],
        }) as unknown as CSSStyleSheet,
    });
  }

  it('keeps a link whose unreadable import precedes a style rule pending until its load event', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-scan-unreadable-then-style-rule',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applySheetWithUnreadableImportThenStyleRule(links[0]!);
      frames.runAnimationFrames();

      // The unreadable imported sheet is read before the walk reaches the
      // style rule that stops it, and the finding is kept: the link has not
      // reported yet, so the gate stays until its load event.
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      links[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // A rule kind the code does not know - none of `styleSheet`, `style` or
  // `nameList`, a future at-rule that CSS allows before `@import` for
  // example - carries no declarations and proves nothing about what
  // follows: it is skipped, not a stop, so the pending import behind it
  // still holds the gate.
  function applySheetWithUnknownRuleThenPendingImport(
    link: HTMLLinkElement
  ): void {
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () =>
        ({
          cssRules: [
            { cssText: '@future-rule x;' },
            { styleSheet: null },
          ],
        }) as unknown as CSSStyleSheet,
    });
  }

  it('keeps the host hidden when an unknown rule kind precedes a pending import', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-scan-unknown-rule',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      applySheetWithUnknownRuleThenPendingImport(links[0]!);
      frames.runAnimationFrames();

      // The unknown rule is skipped and the import rule behind it is
      // still without its own sheet: the gate keeps waiting.
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(frames.pendingFrameCount()).toBe(1);

      links[0]!.dispatchEvent(new Event('load'));
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reveals the host when a later mount from another handler instance loads its stylesheet into the same container', async () => {
    // Two handler instances are exactly what a host that registers handlers
    // of its own can hold (`MfeHandler.ts`: a handler is constructed by the
    // host application long before any registry exists), and a container can
    // host extensions of different entry types over time, so a later mount
    // into one container can come from another instance.
    const first = await loadStyledLifecycle(
      'ext-styled-gate-cross-handler-first',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    const second = await loadStyledLifecycle(
      'ext-styled-gate-cross-handler-second',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });

    await first.mount(shadowRoot, new InertBridge());
    expect(shadowRoot.querySelector('style')).not.toBeNull();

    // The second instance mounts into the same container while the first
    // stylesheet is still pending. Its gate attempt replaces the pending
    // link of the first mount, so the first attempt can never settle on its
    // own and its gate must not hold the host hidden once the second
    // stylesheet has loaded.
    await second.mount(shadowRoot, new InertBridge());
    const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
    secondLinks[0]!.dispatchEvent(new Event('load'));

    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
  });

  it('does not settle a kept link whose sheet still loads an import on a later mount', async () => {
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-import-kept',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    const shadowRoot = document
      .createElement('div')
      .attachShadow({ mode: 'open' });
    await lifecycle.mount(shadowRoot, new InertBridge());
    const firstLinks = Array.from(shadowRoot.querySelectorAll('link'));
    applyPartialImport(firstLinks[0]!);

    // A later mount into the same container: the kept link still serves the
    // URL and its sheet is attached, though the import inside it is pending.
    await lifecycle.mount(shadowRoot, new InertBridge());

    const secondLinks = Array.from(shadowRoot.querySelectorAll('link'));
    expect(secondLinks[0]).toBe(firstLinks[0]);
    expect(shadowRoot.querySelector('style')).not.toBeNull();
    secondLinks[0]!.dispatchEvent(new Event('load'));
    await settleReveal();
    expect(shadowRoot.querySelector('style')).toBeNull();
  });

  it('stops asking for animation frames once the reveal has happened', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-stops-reveal',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());
      const links = Array.from(shadowRoot.querySelectorAll('link'));
      expect(frames.pendingFrameCount()).toBe(1);

      links.forEach(applyStylesheet);
      frames.runAnimationFrames();
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(frames.pendingFrameCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('cancels the pending frame check when the microfrontend unmounts', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-stops-unmount',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());
      expect(frames.pendingFrameCount()).toBe(1);

      await lifecycle.unmount(shadowRoot);

      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(frames.pendingFrameCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('cancels the pending frame check of the attempt a later mount supersedes', async () => {
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-stops-supersede',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });

      await lifecycle.mount(shadowRoot, new InertBridge());
      expect(frames.pendingFrameCount()).toBe(1);

      await lifecycle.mount(shadowRoot, new InertBridge());

      // The superseded attempt's callback is out of the queue, the new
      // attempt's is in it: exactly one callback pending.
      expect(frames.cancelledHandles()).toHaveLength(1);
      expect(frames.pendingFrameCount()).toBe(1);
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      links.forEach(applyStylesheet);
      frames.runAnimationFrames();
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(frames.pendingFrameCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('changes nothing and warns nothing for a load or error event that arrives after a frame-check reveal', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = stubAnimationFrames();
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-late-events',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      links.forEach(applyStylesheet);
      frames.runAnimationFrames();
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();

      links[0]!.dispatchEvent(new Event('load'));
      links[1]!.dispatchEvent(new Event('error'));

      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(frames.pendingFrameCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  it('works without requestAnimationFrame and still reveals on the load events', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('requestAnimationFrame', undefined);
    vi.stubGlobal('cancelAnimationFrame', undefined);
    try {
      const lifecycle = await loadStyledLifecycle(
        'ext-styled-gate-frame-no-raf-events',
        [],
        PUBLIC_PATH,
        () => {},
        ['assets/style-a.css', 'assets/style-b.css']
      );
      // The load writes its own diagnostic line; the gate's warnings are counted from here.
      warnSpy.mockClear();
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());

      const links = Array.from(shadowRoot.querySelectorAll('link'));
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      links[0]!.dispatchEvent(new Event('load'));
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      links[1]!.dispatchEvent(new Event('load'));

      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });

  it('works without requestAnimationFrame and still reveals on the timeout bound with the pending-link warning', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lifecycle = await loadStyledLifecycle(
      'ext-styled-gate-frame-no-raf-bound',
      [],
      PUBLIC_PATH,
      () => {},
      ['assets/style-a.css']
    );
    // The load writes its own diagnostic line; the gate's warnings are counted from here.
    warnSpy.mockClear();
    vi.stubGlobal('requestAnimationFrame', undefined);
    vi.stubGlobal('cancelAnimationFrame', undefined);
    vi.useFakeTimers();
    try {
      const shadowRoot = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());
      expect(shadowRoot.querySelector('style')).not.toBeNull();

      // One millisecond short of the bound: the gate is still up and no
      // warning has been logged yet, so a bound shortened below 10 s cannot
      // pass this test.
      await vi.advanceTimersByTimeAsync(9_999);
      expect(shadowRoot.querySelector('style')).not.toBeNull();
      expect(warnSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      expect(shadowRoot.querySelector('style')).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      await settleReveal();
      expect(String((warnSpy.mock.calls[0][1] as Error).message)).toContain(
        'assets/style-a.css'
      );
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      warnSpy.mockRestore();
    }
  });
  describe('the stylesheet wait runs through executeOptional', () => {
    function recordingStrategy(outcome: 'pass' | 'reject') {
      const waits: Promise<void>[] = [];
      const strategy: ErrorsHandlingStrategy = {
        execute: <T,>(operation: () => Promise<T>) => operation(),
        executeOptional: (operation: () => Promise<void>) => {
          waits.push(operation());
          return outcome === 'reject'
            ? Promise.reject(new Error('strategy refused'))
            : waits[waits.length - 1];
        },
      };
      return { strategy, waits };
    }

    async function mountWith(
      id: string,
      strategy: ErrorsHandlingStrategy,
      cssPaths: string[] = ['assets/style-a.css']
    ) {
      const lifecycle = await loadStyledLifecycle(
        id, [], PUBLIC_PATH, () => {}, cssPaths, undefined, strategy
      );
      const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
      await lifecycle.mount(shadowRoot, new InertBridge());
      return { lifecycle, shadowRoot };
    }

    it('resolves the wait when every link has settled, then reveals', async () => {
      const { strategy, waits } = recordingStrategy('pass');
      const { shadowRoot } = await mountWith('ext-gate-opt-resolve', strategy);
      expect(waits).toHaveLength(1);
      shadowRoot.querySelector('link')!.dispatchEvent(new Event('load'));
      await expect(waits[0]).resolves.toBeUndefined();
      await settleReveal();
      expect(shadowRoot.querySelector('style')).toBeNull();
    });

    it('rejects the wait with a StylesheetLoadError carrying the URLs of a failed link', async () => {
      const { strategy, waits } = recordingStrategy('pass');
      const { shadowRoot } = await mountWith('ext-gate-opt-fail', strategy);
      shadowRoot.querySelector('link')!.dispatchEvent(new Event('error'));
      const error = await waits[0].catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StylesheetLoadError);
      expect((error as StylesheetLoadError).urls).toEqual([`${PUBLIC_PATH}assets/style-a.css`]);
    });

    it('collects every failed link in failure order into one error', async () => {
      const { strategy, waits } = recordingStrategy('pass');
      const { shadowRoot } = await mountWith('ext-gate-opt-fail-two', strategy, [
        'assets/style-a.css',
        'assets/style-b.css',
      ]);
      const [linkA, linkB] = Array.from(shadowRoot.querySelectorAll('link'));
      linkB.dispatchEvent(new Event('error'));
      linkA.dispatchEvent(new Event('error'));
      const error = await waits[0].catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StylesheetLoadError);
      expect((error as StylesheetLoadError).urls).toEqual([
        `${PUBLIC_PATH}assets/style-b.css`,
        `${PUBLIC_PATH}assets/style-a.css`,
      ]);
    });

    it('names the failed link once and carries only it when the others load', async () => {
      const { strategy, waits } = recordingStrategy('pass');
      const { shadowRoot } = await mountWith('ext-gate-opt-fail-one', strategy, [
        'assets/style-a.css',
        'assets/style-b.css',
      ]);
      const [linkA, linkB] = Array.from(shadowRoot.querySelectorAll('link'));
      linkA.dispatchEvent(new Event('error'));
      linkB.dispatchEvent(new Event('load'));
      const error = await waits[0].catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StylesheetLoadError);
      expect((error as StylesheetLoadError).urls).toEqual([`${PUBLIC_PATH}assets/style-a.css`]);
    });

    it('resolves when no link fails', async () => {
      const { strategy, waits } = recordingStrategy('pass');
      const { shadowRoot } = await mountWith('ext-gate-opt-none-fail', strategy, [
        'assets/style-a.css',
        'assets/style-b.css',
      ]);
      Array.from(shadowRoot.querySelectorAll('link')).forEach((link) =>
        link.dispatchEvent(new Event('load'))
      );
      await expect(waits[0]).resolves.toBeUndefined();
    });

    it('at the bound carries the failed URLs followed by the pending ones', async () => {
      vi.useFakeTimers();
      try {
        const { strategy, waits } = recordingStrategy('pass');
        const { shadowRoot } = await mountWith('ext-gate-opt-fail-pending', strategy, [
          'assets/style-a.css',
          'assets/style-b.css',
        ]);
        const outcome = waits[0].catch((e: unknown) => e);
        shadowRoot.querySelectorAll('link')[0].dispatchEvent(new Event('error'));
        await vi.advanceTimersByTimeAsync(10_000);
        const error = (await outcome) as StylesheetLoadError;
        expect(error).toBeInstanceOf(StylesheetLoadError);
        const failed = `${PUBLIC_PATH}assets/style-a.css`;
        const pending = `${PUBLIC_PATH}assets/style-b.css`;
        expect(error.urls).toEqual([failed, pending]);
        expect(error.message).toMatch(/failed[^]*style-a\.css[^]*pending[^]*style-b\.css/);
      } finally {
        vi.useRealTimers();
      }
    });

    it('the default strategy warning names every URL', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const { shadowRoot } = await mountWith(
          'ext-gate-opt-default-all',
          new TransientRetryErrorsHandlingStrategy({ retries: 0 }),
          ['assets/style-a.css', 'assets/style-b.css']
        );
        warnSpy.mockClear();
        shadowRoot.querySelectorAll('link').forEach((link) => link.dispatchEvent(new Event('error')));
        await settleReveal();
        expect(warnSpy).toHaveBeenCalledTimes(1);
        const message = String((warnSpy.mock.calls[0][1] as Error).message);
        expect(message).toContain(`${PUBLIC_PATH}assets/style-a.css`);
        expect(message).toContain(`${PUBLIC_PATH}assets/style-b.css`);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('rejects the wait with a StylesheetLoadError when the bound passes', async () => {
      vi.useFakeTimers();
      try {
        const { strategy, waits } = recordingStrategy('pass');
        await mountWith('ext-gate-opt-timeout', strategy);
        const outcome = waits[0].catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(10_000);
        const error = await outcome;
        expect(error).toBeInstanceOf(StylesheetLoadError);
        expect((error as StylesheetLoadError).urls).toEqual([`${PUBLIC_PATH}assets/style-a.css`]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not reveal and raises no unhandled rejection when executeOptional rejects', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const { strategy } = recordingStrategy('reject');
        const { shadowRoot } = await mountWith('ext-gate-opt-reject', strategy);
        shadowRoot.querySelector('link')!.dispatchEvent(new Event('load'));
        await settleReveal();
        await new Promise((r) => setTimeout(r, 0));
        expect(shadowRoot.querySelector('style')).not.toBeNull();
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('warns once and still reveals with the default strategy when a stylesheet fails', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const { shadowRoot } = await mountWith(
          'ext-gate-opt-default',
          new TransientRetryErrorsHandlingStrategy({ retries: 0 })
        );
        warnSpy.mockClear();
        shadowRoot.querySelector('link')!.dispatchEvent(new Event('error'));
        await settleReveal();
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy.mock.calls[0][1]).toBeInstanceOf(StylesheetLoadError);
        expect(shadowRoot.querySelector('style')).toBeNull();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('lets an unmount cancel the pending wait without a warning or a rejection', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const { strategy, waits } = recordingStrategy('pass');
        const { lifecycle, shadowRoot } = await mountWith('ext-gate-opt-unmount', strategy);
        warnSpy.mockClear();
        await lifecycle.unmount(shadowRoot);
        await expect(waits[0]).resolves.toBeUndefined();
        expect(warnSpy).not.toHaveBeenCalled();
        expect(shadowRoot.querySelector('style')).toBeNull();
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
