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
 * Cases drive `buildSharedDepBlobUrls` directly via reflection (it is
 * `private`), following this package's existing pattern of reflecting into
 * private handler methods for tests that don't need a full `load()` — it
 * reaches the realm cache through the manifest's fetch list and mints real
 * blob URLs (via the real, unstubbed `URL.createObjectURL`) without
 * importing one, which jsdom does not support.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MfManifest } from '../../src/manifest/mf-manifest';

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
  return { MfeHandlerMF: handlerModule.MfeHandlerMF };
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
  chunkPath: string;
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
      location: unit.chunkPath,
      contentHash: unit.contentHash,
      answers: [unit.name],
      imports: [],
    })),
    lists: {
      './lifecycle': { units: units.map((unit) => unit.contentHash), ownChunks: [] },
    },
  } as unknown as MfManifest;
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

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });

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
      { name: 'dep-x', chunkPath: 'shared/dep-x.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-x', chunkPath: 'shared/dep-x.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });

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
      { name: 'dep-x', chunkPath: 'shared/dep-x.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-x', chunkPath: 'shared/dep-x.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });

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
      { name: 'dep-x', chunkPath: 'shared/dep-x.js', contentHash: HASH_X },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-x', chunkPath: 'shared/dep-x.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });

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
      { name: 'dep-z', chunkPath: 'shared/dep-z.js', contentHash: HASH_X },
    ]);
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });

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
    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    expect(realmCacheOf(handlerA)).toBe(preOccupied);
    expect(realmCacheOf(handlerB)).toBe(preOccupied);
    expect(realmCacheOf(handlerA)).toBe(realmCacheOf(handlerB));

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsResponse('export const depu = 1;'));
    const HASH_U = 'u'.repeat(64);
    const manifestA = buildManifest(MANIFEST_ID_A, 'http://localhost:4101/mfe-a/', [
      { name: 'dep-u', chunkPath: 'shared/dep-u.js', contentHash: HASH_U },
    ]);
    const manifestB = buildManifest(MANIFEST_ID_B, 'http://localhost:4102/mfe-b/', [
      { name: 'dep-u', chunkPath: 'shared/dep-u-b.js', contentHash: 'v'.repeat(64) },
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

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    const handlerB = new copyB.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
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
      { name: 'dep-t', chunkPath: 'shared/dep-t.js', contentHash: HASH_X },
    ]);

    const handlerA = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    await buildSharedBlobUrls(handlerA, manifestA);
    const unitRequests = (): number =>
      fetchSpy.mock.calls.filter(([input]) => isUnitRequest(String(input))).length;
    expect(unitRequests()).toBe(1);

    // A second, independently constructed handler — no reference to
    // `handlerA` is passed or reused here — still hits.
    const handlerLater = new copyA.MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { retries: 0 });
    expect(realmCacheOf(handlerLater)).toBe(realmCacheOf(handlerA));
    await buildSharedBlobUrls(handlerLater, manifestA);
    expect(unitRequests()).toBe(1);

    fetchSpy.mockRestore();
  });
});
