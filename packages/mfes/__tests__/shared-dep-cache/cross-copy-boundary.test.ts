/**
 * Realm-shared shared-dependency source-text cache across TWO independently
 * loaded copies of this package.
 *
 * `MfeHandlerMF.sharedDepTextCache` is obtained from
 * `RealmSharedDepTextCacheProvider.getCache()` (`RealmSharedDepTextCacheProvider.ts`) rather
 * than constructed per handler instance, so a nested extension host that
 * constructs its own `MfeHandlerMF` from its own independently loaded copy
 * of `@gears-frontx/mfes` (per `cpt-frontx-adr-mfe-load-isolation`)
 * converges on the same cache as its host and fetches shared-dependency
 * source text once rather than once per copy, whenever both loads'
 * deduplication keys agree they reuse the same emitted build. This suite
 * proves that convergence by rendezvousing on a `globalThis`-anchored,
 * version-namespaced slot — the exact pattern `inbound-bridge-link.ts`'s
 * mount-context rendezvous already uses, and the exact `vi.resetModules()`
 * + dynamic `import()` technique
 * `registration-propagation/cross-copy-boundary.test.ts` uses to obtain two
 * GENUINELY SEPARATE module instances, since a shared import would
 * trivially "pass" even a module-scoped cache that is fundamentally broken
 * across copies.
 *
 * Most cases drive `buildSharedDepBlobUrls` directly via reflection (it is
 * `private`), following this package's existing pattern of reflecting into
 * private handler methods for tests that don't need a full `load()` — it
 * reaches the realm cache through the manifest's fetch list and mints real
 * blob URLs (via the real, unstubbed `URL.createObjectURL`) without
 * importing one, which jsdom does not support. The timeout cases drive the
 * full `handler.load()` path (with a stubbed `importBlobModule`), because
 * the attempt ledger that owns identity-checked release is `load()`-internal
 * state with no other test seam.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MfManifest } from '../../src/manifest/mf-manifest';
import type { MfeEntryMF } from '../../src/types/mfe-entry-mf';
import type { TypeSystemPlugin } from '../../src/type-substrate';
import { createFakeTypeSystem } from '../../src/handler/mfe-handler-mf/__tests__/helpers/registered-manifest';

/**
 * Opt-in stub for `importBlobModule`: dynamic `import()` of a `blob:` URL is
 * unsupported under jsdom/vitest's module loader, so a `load()` that reaches
 * the import step still rejects unless stubbed. Only the staggered-timeout
 * case needs a load to SUCCEED (copy A's retry).
 */
const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock('../../src/handler/mfe-handler-mf/mf-dynamic-module-ops', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/handler/mfe-handler-mf/mf-dynamic-module-ops')>();
  return {
    ...actual,
    DynamicModuleOps: class extends actual.DynamicModuleOps {
      static override async importBlobModule(blobUrl: string): Promise<unknown> {
        return blobModuleStub.current !== undefined
          ? Promise.resolve(blobModuleStub.current)
          : super.importBlobModule(blobUrl);
      }
    },
  };
});

// ─── Realm rendezvous symbol — page-lifetime state that must not leak ─────

/**
 * Mirrors the literal in `RealmSharedDepTextCacheProvider.ts` exactly (a test
 * double for the protocol string, not an import of production code's
 * constant, so a change to that literal without a matching test update
 * surfaces as a cross-copy-adoption failure here rather than silently
 * passing against a private constant only one side changed).
 */
const SHARED_DEP_TEXT_CACHE_SYMBOL = Symbol.for(
  '@gears-frontx/mfes:shared-dep-text-cache:1'
);

function resetRealmSharedDepTextCache(): void {
  delete (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL];
}

// Deleted in setup AND teardown: this cache is deliberately page-lifetime
// (never cleared by handler discard or registry disposal), so nothing but
// an explicit reset stops one test's realm state from leaking into another.
beforeEach(() => {
  resetRealmSharedDepTextCache();
  vi.resetModules();
});
afterEach(() => {
  resetRealmSharedDepTextCache();
  vi.restoreAllMocks();
  blobModuleStub.current = undefined;
});

// ─── Loading a genuinely separate module copy ──────────────────────────────

/**
 * Imports the handler module fresh. Calling this twice with
 * `vi.resetModules()` in between produces two copies with no shared class
 * identity — `copyA.MfeHandlerMF !== copyB.MfeHandlerMF` — while
 * `globalThis` (unaffected by `vi.resetModules()`) is the one thing both
 * copies still share, which is the entire premise the realm rendezvous
 * depends on.
 */
async function loadCopy() {
  const handlerModule = await import('../../src/handler/mfe-handler-mf/MfeHandlerMF');
  const strategyModule = await import(
    '../../src/handler/errors-handling/TransientRetryErrorsHandlingStrategy'
  );
  return {
    MfeHandlerMF: handlerModule.MfeHandlerMF,
    TransientRetryErrorsHandlingStrategy: strategyModule.TransientRetryErrorsHandlingStrategy,
  };
}

type Copy = Awaited<ReturnType<typeof loadCopy>>;
type Handler = InstanceType<Copy['MfeHandlerMF']>;

// ─── Fixture builders (mirrors MfeHandlerMF.test.ts's own helpers) ────────

const MANIFEST_ID_A = 'mock.mfe.mf_manifest.v1~copy-a.manifest.v1';
const MANIFEST_ID_B = 'mock.mfe.mf_manifest.v1~copy-b.manifest.v1';
const ENTRY_BASE_ID = 'mock.mfe.entry.v1~';
const MANIFEST_TYPE_ID = 'mock.mfe.mf_manifest.v1~';

/** A shared unit a manifest holds: its file, its declared content identity and what it answers. */
interface UnitSpec {
  name: string;
  location: string;
  contentHash: string;
}

function buildManifest(id: string, publicPath: string, units: UnitSpec[]): MfManifest {
  return {
    id,
    metaData: {
      publicPath,
    },
    exposes: {},
    units: units.map((unit) => ({
      location: unit.location,
      contentHash: unit.contentHash,
      answers: [unit.name],
      imports: [],
    })),
    lists: {
      './lifecycle': { units: units.map((unit) => unit.contentHash), ownChunks: [] },
    },
  } as unknown as MfManifest;
}

// The registry the handlers of the `load()` cases are registered into: the
// handler finds the manifest serving an entry by querying this type system.
const registeredManifests = new Map<string, unknown>();
const registryTypeSystem: TypeSystemPlugin = createFakeTypeSystem(registeredManifests);

/** Name `id` as the entry `manifest`'s exposed module serves, and register the manifest. */
function buildEntry(manifest: MfManifest, id: string): MfeEntryMF {
  manifest.exposes = {
    './lifecycle': { entries: [id], module: 'assets/lifecycle.js' },
  };
  registeredManifests.set(manifest.id, manifest);
  return { id, requiredProperties: [], actions: [], domainActions: [] };
}

/** The declared content identity every unit of this suite carries. */
const HASH_X = '6657467c596bb6a5668bce58bbd363b4345d1da83976e25c24774c5bf64ee316';
/** A `Response`-shaped object satisfying `fetchSourceText`'s checks. */
function jsResponse(body: string): Response {
  return {
    ok: true,
    headers: { get: () => 'application/javascript' },
    text: () => Promise.resolve(body),
  } as unknown as Response;
}

/**
 * The absolute asset base a load hands to the shared-dependency methods,
 * resolved from the manifest by the handler's own private
 * `resolvePublicPath`, via reflection.
 */
function baseUrlOf(handler: Handler, manifest: MfManifest, entryId: string): string {
  return (
    handler as unknown as {
      resolvePublicPath: (p: string, e: string) => string;
    }
  ).resolvePublicPath(manifest.metaData.publicPath, entryId);
}

/** The entry id the load of these tests names. */
const FETCH_ENTRY_ID = 'gts.x.test.mfe.entry.v1~x.test.cross_copy.v1';

/**
 * Invoke a handler's private `buildSharedDepBlobUrls` via reflection: the
 * load's round for the exposed module's list (the entry request included).
 */
function buildSharedBlobUrls(
  handler: Handler,
  manifest: MfManifest,
  entryId: string = FETCH_ENTRY_ID
): Promise<Map<string, string>> {
  return (
    handler as unknown as {
      buildSharedDepBlobUrls: (
        m: MfManifest,
        b: string,
        e: string,
        k: string,
        c: string
      ) => Promise<{ urls: Map<string, string> }>;
    }
  )
    .buildSharedDepBlobUrls(
      manifest,
      baseUrlOf(handler, manifest, entryId),
      entryId,
      './lifecycle',
      'assets/lifecycle.js'
    )
    .then((result) => result.urls);
}

const isUnitRequest = (url: string): boolean => url.includes('/shared/');

/** Reads a handler's `sharedDepTextCache` field via reflection. */
function realmCacheOf(handler: Handler): {
  get(key: string): Promise<string> | undefined;
  set(key: string, value: Promise<string>): void;
  delete(key: string): boolean;
} {
  return (
    handler as unknown as {
      sharedDepTextCache: {
        get(key: string): Promise<string> | undefined;
        set(key: string, value: Promise<string>): void;
        delete(key: string): boolean;
      };
    }
  ).sharedDepTextCache;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('Realm-shared shared-dependency source-text cache across two independently loaded module instances', () => {
  it('two copies produce distinct MfeHandlerMF constructors, yet adopt the SAME protocol-v1 realm cache', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    expect(copyA.MfeHandlerMF).not.toBe(copyB.MfeHandlerMF);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    expect(handlerA instanceof copyB.MfeHandlerMF).toBe(false);
    // Identical CACHE object across two unrelated class hierarchies — the
    // whole point of the realm rendezvous.
    expect(realmCacheOf(handlerA)).toBe(realmCacheOf(handlerB));
  });

  it('concurrent loads from both copies for the same content identity, at DIFFERENT absolute URLs, issue exactly one unit request', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    // The declared hash is only the sharing key: text is admitted as
    // fetched under it.
    const fetchCalls: string[] = [];
    const pending: Array<() => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(((
      input: string | URL | Request
    ) => {
      fetchCalls.push(String(input));
      return new Promise<Response>((resolve) => {
        pending.push(() => resolve(jsResponse('export const depx = 1;')));
      });
    }) as unknown as typeof fetch);

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-x', location: 'shared/dep-x.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-x', location: 'shared/dep-x.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    const resultA = buildSharedBlobUrls(handlerA, manifestA);
    const resultB = buildSharedBlobUrls(handlerB, manifestB);

    // Let both copies reach their cache-get/fetch decision before resolving.
    await sleep(10);
    expect(fetchCalls.filter(isUnitRequest)).toHaveLength(1);
    for (const release of pending) release();

    const [urlsA, urlsB] = await Promise.all([resultA, resultB]);
    expect(urlsA.get('dep-x')).toMatch(/^blob:/);
    expect(urlsB.get('dep-x')).toMatch(/^blob:/);
    await expect(realmCacheOf(handlerA).get(`chunk:${HASH_X}`)).resolves.toBe(
      'export const depx = 1;'
    );

    fetchSpy.mockRestore();
  });

  it('sequential cross-copy reuse of a fulfilled promise: copy B\'s later load never requests the unit', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depx = 1;'));

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-x', location: 'shared/dep-x.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-x', location: 'shared/dep-x.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    await buildSharedBlobUrls(handlerA, manifestA);
    await buildSharedBlobUrls(handlerB, manifestB);

    const unitCalls = fetchSpy.mock.calls.filter(([input]) => isUnitRequest(String(input)));
    expect(unitCalls).toHaveLength(1);

    fetchSpy.mockRestore();
  });

  it('both loads still mint DISTINCT blob URLs — distinct module specifiers prepared per load — despite sharing the fetched source text (module evaluation itself is out of scope: jsdom cannot import a blob: URL)', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depx = 1;'));

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-x', location: 'shared/dep-x.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-x', location: 'shared/dep-x.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    const blobUrlsA = await buildSharedBlobUrls(handlerA, manifestA, 'entry-a');
    const blobUrlsB = await buildSharedBlobUrls(handlerB, manifestB, 'entry-b');

    const unitCalls = fetchSpy.mock.calls.filter(([input]) => isUnitRequest(String(input)));
    expect(unitCalls).toHaveLength(1); // source text shared
    expect(blobUrlsA.get('dep-x')).toMatch(/^blob:/);
    expect(blobUrlsB.get('dep-x')).toMatch(/^blob:/);
    // Distinct blob URLs = distinct module SPECIFIERS prepared, one per
    // load, over the shared text — module records never cross the
    // boundary. This does NOT prove distinct module EVALUATION: jsdom does
    // not support dynamic `import()` of a `blob:` URL, so this test never
    // imports either blob URL and makes no claim about what evaluating
    // them would do.
    expect(blobUrlsA.get('dep-x')).not.toBe(blobUrlsB.get('dep-x'));

    fetchSpy.mockRestore();
  });

  it('an entry with an unrecognized protocol version is left unread/unmutated/unreplaced/undeleted, and the load still succeeds by falling back to a local cache', async () => {
    const copyA = await loadCopy();

    // Pre-occupy the rendezvous slot with an entry a future, incompatible
    // protocol might publish.
    const bogusEntry = { v: 999, cache: 'not-a-cache' };
    (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL] =
      bogusEntry;
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depz = 1;'));

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-z', location: 'shared/dep-z.js', contentHash: HASH_X },
    ]);
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    // Load still succeeds — the copy degrades to a local fallback rather
    // than failing or attempting to operate on the unrecognized entry.
    await expect(buildSharedBlobUrls(handlerA, manifestA)).resolves.toBeDefined();

    // The unrecognized entry is untouched: same object, same fields.
    expect(
      (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL]
    ).toBe(bogusEntry);
    expect(debugSpy).toHaveBeenCalled();

    debugSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('a pre-existing, structurally conforming protocol-v1 cache is ADOPTED by BOTH independently loaded copies — the accepted trust model, not authentication', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    // A structural stand-in, not `LruCache` by class identity — the
    // rendezvous accepts it because it conforms to get/set/delete, exactly
    // as ADR-0035 records: no cross-copy authentication is possible or
    // attempted.
    const preOccupied = {
      store: new Map<string, Promise<string>>(),
      get(k: string) {
        return this.store.get(k);
      },
      set(k: string, v: Promise<string>) {
        this.store.set(k, v);
      },
      delete(k: string) {
        return this.store.delete(k);
      },
    };
    (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL] = {
      v: 1,
      cache: preOccupied,
    };

    // BOTH copies — constructed only after the slot was pre-occupied above
    // — must resolve to the exact same pre-existing object, neither
    // replacing it nor minting one of their own.
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    expect(realmCacheOf(handlerA)).toBe(preOccupied);
    expect(realmCacheOf(handlerB)).toBe(preOccupied);
    expect(realmCacheOf(handlerA)).toBe(realmCacheOf(handlerB));

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depu = 1;'));
    const HASH_U = 'u'.repeat(64);
    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-u', location: 'shared/dep-u.js', contentHash: HASH_U },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-u', location: 'shared/dep-u-b.js', contentHash: 'v'.repeat(64) },
    ]);
    await buildSharedBlobUrls(handlerA, manifestA);
    await buildSharedBlobUrls(handlerB, manifestB);

    // Both fetches actually landed IN the pre-occupied store — proof of
    // real adoption BY BOTH copies, not merely a returned reference
    // nothing writes through.
    expect(preOccupied.store.size).toBe(2);

    fetchSpy.mockRestore();
  });

  it('realm-wide byte-budget LRU: pushing retained bytes past the realm budget evicts the least-recently-used FULFILLED entry, with no multiplication by handler or copy count', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const cacheA = realmCacheOf(handlerA);
    const cacheB = realmCacheOf(handlerB);
    expect(cacheA).toBe(cacheB); // same realm-wide instance, both copies

    // 8 × 512 KiB = exactly the 4 MiB default realm budget
    // (DEFAULT_SHARED_DEP_TEXT_CACHE_MAX_BYTES); the ninth admission
    // pushes retained bytes past it and evicts the LRU fulfilled entry.
    const chunk = 'x'.repeat(512 * 1024);
    for (let i = 0; i < 8; i += 1) {
      cacheA.set(`k${i}`, Promise.resolve(chunk));
      await sleep(0);
    }
    expect(cacheA.get('k0')).toBeDefined(); // still resident, re-inserted as MRU
    expect(cacheB.get('k1')).toBeDefined(); // visible from the OTHER copy's reference

    // k0 and k1 are now MRU (just re-`get`); the next insertion evicts the
    // actual least-recently-used entry — k2.
    cacheA.set('k8', Promise.resolve('y'));
    await sleep(0);

    expect(cacheA.get('k2')).toBeUndefined();
    expect(cacheB.get('k0')).toBeDefined();
    expect(cacheB.get('k8')).toBeDefined();
  });

  it('a second, independently constructed handler in the same copy hits the same realm cache the first handler used', async () => {
    // NOTE on scope: this test demonstrates only that the cache is not
    // per-handler-instance. It does NOT exercise or claim anything about
    // lifetime, disposal, or discard: the first handler (`handlerA` below)
    // stays referenced for the whole test, no handler is ever discarded,
    // and no `MfeRegistry` is constructed or disposed here (`MfeHandlerMF`
    // has no disposal contract to begin with —
    // `cpt-frontx-dod-mfe-isolation-realm-shared-dep-text-cache` is
    // explicit that none exists). What IS shown: two handlers, constructed
    // one after the other with no relationship between them (no shared
    // reference, no registry gluing them together), both resolve to the
    // same realm cache, and the second's call is a cache hit.
    const copyA = await loadCopy();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const dept = 1;'));
    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-t', location: 'shared/dep-t.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    await buildSharedBlobUrls(handlerA, manifestA);
    const unitRequests = (): number =>
      fetchSpy.mock.calls.filter(([input]) => isUnitRequest(String(input))).length;
    expect(unitRequests()).toBe(1);

    // A second, independently constructed handler — no reference to
    // `handlerA` is passed or reused here — still hits.
    const handlerLater = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    expect(realmCacheOf(handlerLater)).toBe(realmCacheOf(handlerA));
    await buildSharedBlobUrls(handlerLater, manifestA);
    expect(unitRequests()).toBe(1);

    fetchSpy.mockRestore();
  });

  it('the fallback used when the realm slot is unrecognized is SHARED by every handler in the SAME evaluated copy, and evicts at the realm byte budget — while the unrecognized entry stays untouched throughout', async () => {
    const copyA = await loadCopy();

    // Pre-occupy the rendezvous slot with an entry a future, incompatible
    // protocol might publish — BEFORE either handler below is constructed,
    // so both resolve their `sharedDepTextCache` field against this same
    // unrecognized entry.
    const bogusEntry = { v: 999, cache: 'not-a-cache' };
    (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL] =
      bogusEntry;
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

    // Two handlers from the SAME copy, constructed independently (no
    // reference passed between them).
    const handlerA1 = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerA2 = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const fallback1 = realmCacheOf(handlerA1);
    const fallback2 = realmCacheOf(handlerA2);

    // One shared fallback per evaluated copy, not a fresh cache per
    // handler — and not the realm slot's own (bogus, unusable) cache.
    expect(fallback1).toBe(fallback2);
    expect(fallback1).not.toBe(bogusEntry.cache);

    // Bounded by the same BYTE budget as the realm cache (ADR-0035 — the
    // bound is retained bytes, not a mapping count), checked directly on
    // the fallback before anything else touches it.
    const chunk = 'x'.repeat(512 * 1024);
    for (let i = 0; i < 8; i += 1) {
      fallback1.set(`fb-k${i}`, Promise.resolve(chunk));
      await sleep(0); // let fulfillment-time byte accounting settle
    }
    expect(fallback1.get('fb-k0')).toBeDefined(); // re-inserted as MRU
    expect(fallback2.get('fb-k1')).toBeDefined(); // MRU'd via the OTHER handler's reference
    fallback1.set('fb-k8', Promise.resolve('y')); // pushes retained bytes over 4 MiB
    await sleep(0);
    expect(fallback1.get('fb-k2')).toBeUndefined(); // evicted: least-recently-used
    expect(fallback2.get('fb-k0')).toBeDefined();
    expect(fallback2.get('fb-k8')).toBeDefined();

    // Genuinely shared, not merely equal by accident: a unit fetched
    // through handlerA1 is a cache hit for handlerA2.
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depz2 = 1;'));
    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-z2', location: 'shared/dep-z2.js', contentHash: HASH_X },
    ]);
    const unitRequests = (): number =>
      fetchSpy.mock.calls.filter(([input]) => isUnitRequest(String(input))).length;
    await buildSharedBlobUrls(handlerA1, manifestA);
    expect(unitRequests()).toBe(1);
    await buildSharedBlobUrls(handlerA2, manifestA);
    expect(unitRequests()).toBe(1); // handlerA2 hit the shared fallback

    // Throughout, the unrecognized realm-slot entry was never read for its
    // (bogus) cache, mutated, replaced or deleted.
    expect(
      (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL]
    ).toBe(bogusEntry);
    expect(debugSpy).toHaveBeenCalled();

    debugSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('the fallback used when the realm slot is unrecognized is SEPARATE across independently evaluated copies: two copies get two DIFFERENT fallback instances, and a fetch through one copy is not observed as a hit by the other', async () => {
    const copyA = await loadCopy();
    vi.resetModules();
    const copyB = await loadCopy();

    // Same unrecognized entry, present before EITHER copy's handler is
    // constructed — so both copies independently fall back, and any
    // sharing observed below could only come from a genuine cross-copy
    // leak, never from timing.
    const bogusEntry = { v: 999, cache: 'not-a-cache' };
    (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL] =
      bogusEntry;
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    expect(realmCacheOf(handlerA)).not.toBe(realmCacheOf(handlerB));

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depz3 = 1;'));
    // The same declared content identity on both sides, so both loads
    // compute the same `chunk:` key: a hit would require the two fallbacks
    // to be one cache, and only genuine separation produces the second
    // request below.
    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-z3', location: 'shared/dep-z3.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-z3', location: 'shared/dep-z3.js', contentHash: HASH_X },
    ]);
    const unitRequests = (): number =>
      fetchSpy.mock.calls.filter(([input]) => isUnitRequest(String(input))).length;

    await buildSharedBlobUrls(handlerA, manifestA);
    expect(unitRequests()).toBe(1);
    await buildSharedBlobUrls(handlerB, manifestB);
    expect(unitRequests()).toBe(2); // copy B's own request — no cross-copy hit

    expect(
      (globalThis as Record<symbol, unknown>)[SHARED_DEP_TEXT_CACHE_SYMBOL]
    ).toBe(bogusEntry);
    expect(debugSpy).toHaveBeenCalled();

    debugSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('a rejected shared promise is evicted, and a later load can retry successfully', async () => {
    const copyA = await loadCopy();

    let unitCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(((
      input: string | URL | Request
    ) => {
      if (!isUnitRequest(String(input))) {
        return Promise.resolve(jsResponse('export default {};'));
      }
      unitCalls += 1;
      return unitCalls === 1
        ? Promise.reject(new TypeError('transient network failure'))
        : Promise.resolve(jsResponse('export const depw = 1;'));
    }) as unknown as typeof fetch);

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-w', location: 'shared/dep-w.js', contentHash: HASH_X },
    ]);
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });

    await expect(buildSharedBlobUrls(handlerA, manifestA)).rejects.toThrow();
    // Give the eviction-on-rejection a turn to run.
    await sleep(0);
    expect(realmCacheOf(handlerA).get(`chunk:${HASH_X}`)).toBeUndefined();

    const retried = await buildSharedBlobUrls(handlerA, manifestA);
    expect(retried.get('dep-w')).toMatch(/^blob:/);
    expect(unitCalls).toBe(2);
    await expect(realmCacheOf(handlerA).get(`chunk:${HASH_X}`)).resolves.toBe(
      'export const depw = 1;'
    );

    fetchSpy.mockRestore();
  });

  it('rejection of an OLDER promise cannot evict a NEWER promise registered under the same key — driving the PRODUCTION eviction-on-rejection callback, not a hand-rolled stand-in for it', async () => {
    const copyA = await loadCopy();
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const cache = realmCacheOf(handlerA);
    const key = `chunk:${HASH_X}`;

    let rejectOlder: ((reason: unknown) => void) | undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(((
      input: string | URL | Request
    ) => {
      if (!isUnitRequest(String(input))) {
        return Promise.resolve(jsResponse('export default {};'));
      }
      return new Promise<Response>((_resolve, reject) => {
        rejectOlder = reject;
      });
    }) as unknown as typeof fetch);

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-v', location: 'shared/dep-v.js', contentHash: HASH_X },
    ]);

    // Kicks off the OLDER fetch through the real production path, which
    // attaches the production eviction-on-rejection to the promise it
    // publishes under the key.
    const olderCall = buildSharedBlobUrls(handlerA, manifestA);
    const olderRejection = expect(olderCall).rejects.toThrow();
    await sleep(0);
    expect(cache.get(key)).toBeDefined(); // production published P_older
    expect(rejectOlder).toBeDefined();

    // A concurrent caller already replaced the mapping with a newer
    // generation before the older fetch's rejection is observed — the
    // situation a timeout release followed by a retry produces.
    const newer = Promise.resolve('export const depv = 2;');
    cache.set(key, newer);

    rejectOlder?.(new TypeError('older fetch failed'));
    await olderRejection;
    await sleep(0);

    expect(cache.get(key)).toBe(newer);

    fetchSpy.mockRestore();
  });

  it('an attempt that actually JOINS a replacement generation (P2) can later release exactly that generation on its own timeout', async () => {
    const copyA = await loadCopy();
    const key = `chunk:${HASH_X}`;

    let unitCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(((
      input: string | URL | Request
    ) => {
      if (isUnitRequest(String(input))) unitCalls += 1;
      // Every request hangs, so each generation of the unit is still
      // unsettled — and so eligible for identity-checked release — when its
      // own attempt's timeout fires.
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch);

    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-r', location: 'shared/dep-r.js', contentHash: HASH_X },
    ]);
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, {
      errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 1 }),
      timeout: 50,
    });
    const entryA = buildEntry(manifestA, 'mock.mfe.entry.v1~entry-a-p2-release.v1');
    handlerA.attachTypeSystem(registryTypeSystem);
    const cache = realmCacheOf(handlerA);

    // Attempt 1 publishes P1, times out at ~50ms and identity-releases P1.
    // Attempt 2 (the retry, after the ~1000ms backoff) publishes P2 under
    // the SAME key and, since P2 also hangs, times out on its OWN fresh
    // 50ms budget — the attempt that joined P2 is the one whose identity
    // check against P2 succeeds.
    await expect(handlerA.load(entryA, 'ext-a-p2-release')).rejects.toThrow(
      /timed out after 50ms/
    );

    expect(unitCalls).toBe(2); // P1's request, then P2's — two generations
    expect(cache.get(key)).toBeUndefined(); // P2's own attempt released P2

    fetchSpy.mockRestore();
  }, 5000);

  it(
    'staggered timeout across copies: A joins P1 and times out (identity-deletes P1); a retry publishes P2; B releases its recorded P1 late — P2 REMAINS mapped',
    async () => {
      const copyA = await loadCopy();
      vi.resetModules();
      const copyB = await loadCopy();
      const key = `chunk:${HASH_X}`;

      let unitCalls = 0;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(((
        input: string | URL | Request
      ) => {
        if (!isUnitRequest(String(input))) {
          // The entry module resolves at once for both copies — irrelevant
          // to this test, which only follows the unit's realm-cache entry.
          return Promise.resolve(jsResponse('export default {};'));
        }
        unitCalls += 1;
        // A's first request (generation P1) hangs forever; the retry's own
        // request (P2) resolves.
        return unitCalls === 1
          ? new Promise<Response>(() => {})
          : Promise.resolve(jsResponse('export const deps = 1;'));
      }) as unknown as typeof fetch);

      const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
        { name: 'dep-s', location: 'shared/dep-s.js', contentHash: HASH_X },
      ]);
      const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
        { name: 'dep-s', location: 'shared/dep-s.js', contentHash: HASH_X },
      ]);

      // A: short timeout and one retry, so its attempt abandons P1 and a
      // retry publishes P2 within this test's real-clock budget.
      const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, {
        errorsHandlingStrategy: new copyA.TransientRetryErrorsHandlingStrategy({ retries: 1 }),
        timeout: 50,
      });
      // B: one attempt whose budget fires AFTER A's retry published P2
      // (50ms timeout + 1000ms backoff + an instant retry request), so B's
      // release runs late, against a generation it never joined.
      const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, {
        errorsHandlingStrategy: new copyB.TransientRetryErrorsHandlingStrategy({ retries: 0 }),
        timeout: 1300,
      });

      const entryA = buildEntry(manifestA, 'mock.mfe.entry.v1~entry-a-staggered.v1');
      const entryB = buildEntry(manifestB, 'mock.mfe.entry.v1~entry-b-staggered.v1');
      handlerA.attachTypeSystem(registryTypeSystem);
      handlerB.attachTypeSystem(registryTypeSystem);

      blobModuleStub.current = {
        default: { mount: (): void => {}, unmount: (): void => {} },
      };

      const loadA = handlerA.load(entryA, 'ext-a-staggered');
      // Give A a moment to publish P1 in the realm cache before B joins it.
      await sleep(10);
      const loadB = handlerB.load(entryB, 'ext-b-staggered');

      const cache = realmCacheOf(handlerA);
      expect(cache).toBe(realmCacheOf(handlerB));

      // A's attempt times out, retries after the backoff, and its retry's
      // own request (P2) resolves: the retry issues its own request rather
      // than rejoining the abandoned P1.
      await expect(loadA).resolves.toBeDefined();
      const p2 = cache.get(key);
      expect(p2).toBeDefined();

      // B's attempt fires well after A's retry replaced the mapping with
      // P2. B recorded P1, the promise it joined, so its identity check
      // fails against P2 and cannot remove it.
      await expect(loadB).rejects.toThrow(/timed out after 1300ms/);
      expect(cache.get(key)).toBe(p2); // P2 REMAINS mapped
      expect(unitCalls).toBe(2); // B joined P1 and never issued its own

      fetchSpy.mockRestore();
    },
    5000
  );
});
