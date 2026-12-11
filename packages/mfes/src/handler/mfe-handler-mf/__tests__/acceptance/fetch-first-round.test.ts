/**
 * Acceptance: `MfeHandlerMF.fetch` downloads exactly the first round of a
 * load and nothing else (`cpt-frontx-algo-mfe-loading-fetch-ext`,
 * `inst-fe-first-round`, `inst-fe-no-lazy-targets`,
 * `inst-fe-stop-before-rewrite`, `inst-fe-run-through-execute`,
 * `inst-fe-fail-action`, `inst-fe-preload-hints`, `inst-fe-return`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubbedDynamicModuleOps, stubSuccessfulImport } from '../helpers/blob-module-stub';

const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));
const evaluations = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../mf-dynamic-module-ops', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../mf-dynamic-module-ops')>();
  const Stubbed = stubbedDynamicModuleOps(actual.DynamicModuleOps, blobModuleStub);
  return {
    ...actual,
    DynamicModuleOps: class extends Stubbed {
      static override async importBlobModule(blobUrl: string): Promise<unknown> {
        evaluations.count += 1;
        return super.importBlobModule(blobUrl);
      }
    },
  };
});

import { TransientRetryErrorsHandlingStrategy } from '../../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { ErrorsHandlingStrategy } from '../../../errors-handling/ErrorsHandlingStrategy';
import { HttpStatusLoadError, LoadTimeoutError } from '../../../../errors';
import { MfeHandlerMF } from '../../MfeHandlerMF';
import { newHandler } from '../helpers/registered-manifest';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  listOf,
  PUBLIC_PATH,
  unitOf,
} from '../helpers/manifest-builder';
import { createFetchRouter } from '../helpers/fetch-router';
import { resetRealmSharedDepTextCache } from '../helpers/realm-cache';

const ITEM_TEXT = 'export const r = 1;\n';
const ENTRY_TEXT =
  'import "./a.js";\nimport { r } from "react";\n' +
  'export const lazy = () => import("./lazy.js");\n' +
  'export default { mount() { return r; }, unmount() {} };\n';
const ITEM_URL = `${PUBLIC_PATH}shared/react/index.abc.js`;
const ENTRY_URL = `${PUBLIC_PATH}assets/lifecycle.js`;
const OWN_URL = `${PUBLIC_PATH}assets/a.js`;
const LAZY_URL = `${PUBLIC_PATH}assets/lazy.js`;
const LAZY_ITEM_URL = `${PUBLIC_PATH}shared/lazy/index.def.js`;
const REACT = unitOf('shared/react/index.abc.js', ITEM_TEXT, ['react']);
const LAZY_UNIT = unitOf('shared/lazy/index.def.js', 'export const z = 3;\n', ['lazy-dep']);

const routes = () => ({
  [ENTRY_URL]: { body: ENTRY_TEXT },
  [ITEM_URL]: { body: ITEM_TEXT },
  [OWN_URL]: { body: 'export const a = 2;\n' },
  [LAZY_URL]: { body: 'export const l = 4;\n' },
  [LAZY_ITEM_URL]: { body: 'export const z = 3;\n' },
});

const manifest = (css?: string[]) => {
  const m = buildManifest({
    units: [REACT, LAZY_UNIT],
    lists: {
      './lifecycle': listOf([REACT], {
        ownChunks: ['assets/a.js'],
        lazy: { 'assets/lazy.js': listOf([LAZY_UNIT], { ownChunks: ['assets/lazy.js'] }) },
      }),
    },
  });
  return buildEntry(m, './lifecycle', css === undefined ? {} : { css });
};

const strategy = (retries = 0) =>
  new TransientRetryErrorsHandlingStrategy({ retries, initialDelayMs: 1 });

let createObjectUrl: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetRealmSharedDepTextCache();
  stubSuccessfulImport(blobModuleStub);
  evaluations.count = 0;
  createObjectUrl = vi.spyOn(URL, 'createObjectURL');
});
afterEach(() => {
  resetRealmSharedDepTextCache();
  blobModuleStub.current = undefined;
  document.head.querySelectorAll('link').forEach((l) => l.remove());
  vi.restoreAllMocks();
});

const spyFetch = (r = createFetchRouter(routes())) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(r as typeof fetch);
  return r;
};
const hasLoadCacheEntry = (extensionId: string): boolean =>
  (MfeHandlerMF as unknown as { loadCache: Map<string, unknown> }).loadCache.has(extensionId);

describe('acceptance: fetch downloads the first round of a load', () => {
  it('requests exactly the entry module, the missing units and the own chunks a load requests, and no lazy target', async () => {
    const loadRouter = spyFetch();
    const loadEntry = manifest();
    const loading = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy() }).load(loadEntry, 'ext-load');
    await loading.catch(() => undefined);
    const loadRequests = [...loadRouter.calls].filter((u) => u !== LAZY_URL && u !== LAZY_ITEM_URL);
    vi.restoreAllMocks();
    resetRealmSharedDepTextCache();
    createObjectUrl = vi.spyOn(URL, 'createObjectURL');
    const router = spyFetch();
    await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy() }).fetch(manifest(), 'ext-fetch');
    expect([...router.calls].sort()).toEqual([ENTRY_URL, ITEM_URL, OWN_URL].sort());
    expect([...router.calls].sort()).toEqual([...loadRequests].sort());
    expect(router.calls).not.toContain(LAZY_URL);
    expect(router.calls).not.toContain(LAZY_ITEM_URL);
  });

  it('mints no blob URL, evaluates nothing and adds nothing to the load cache', async () => {
    spyFetch();
    await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy() }).fetch(manifest(), 'ext-pure');
    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(evaluations.count).toBe(0);
    expect(hasLoadCacheEntry('ext-pure')).toBe(false);
  });

  it('is followed by a load that requests none of the fetched texts again', async () => {
    const router = spyFetch();
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy() });
    const entry = manifest();
    await handler.fetch(entry, 'ext-reuse');
    const afterFetch = router.calls.length;
    await handler.load(entry, 'ext-reuse');
    const later = router.calls.slice(afterFetch);
    for (const url of [ENTRY_URL, ITEM_URL, OWN_URL]) {
      expect(router.calls.filter((u) => u === url)).toHaveLength(1);
    }
    expect(later).not.toContain(ENTRY_URL);
    expect(later).not.toContain(ITEM_URL);
    expect(later).not.toContain(OWN_URL);
  });

  it('is a no-op success after a completed load', async () => {
    const router = spyFetch();
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy() });
    const entry = manifest();
    await handler.load(entry, 'ext-done');
    const before = router.calls.length;
    await expect(handler.fetch(entry, 'ext-done')).resolves.toBeUndefined();
    expect(router.calls.length).toBe(before);
  });

  it('adds the stylesheet preload hints a load adds, outside the strategy', async () => {
    spyFetch();
    const inside: string[] = [];
    class Spy extends TransientRetryErrorsHandlingStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        inside.push(String(document.head.querySelectorAll('link[rel="preload"]').length));
        return super.execute(operation);
      }
    }
    await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new Spy({ retries: 0 }) }).fetch(
      manifest(['assets/app.css']),
      'ext-hints'
    );
    const links = document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="style"]');
    expect(Array.from(links).map((l) => l.getAttribute('href'))).toEqual([`${PUBLIC_PATH}assets/app.css`]);
    expect(inside[0]).toBe('0');
  });

  it('runs through the strategy and repeats a transient failure', async () => {
    let first = true;
    let ownRequests = 0;
    const router = createFetchRouter(routes());
    vi.spyOn(globalThis, 'fetch').mockImplementation(((input: string) => {
      if (String(input) === OWN_URL) ownRequests += 1;
      if (first && String(input) === OWN_URL) {
        first = false;
        return Promise.reject(new TypeError('connection reset'));
      }
      return router(input);
    }) as typeof fetch);
    const executed = vi.fn();
    class Counting extends TransientRetryErrorsHandlingStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        executed();
        return super.execute(operation);
      }
    }
    await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new Counting({ retries: 2, initialDelayMs: 1 }) }).fetch(
      manifest(),
      'ext-retry'
    );
    expect(executed).toHaveBeenCalledTimes(1);
    expect(ownRequests).toBe(2);
  });

  it('fails at once with HttpStatusLoadError for a 404, with no repeat', async () => {
    const router = createFetchRouter({ ...routes(), [OWN_URL]: { body: 'x', notFound: true } });
    spyFetch(router);
    const error = await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy(2) })
      .fetch(manifest(), 'ext-404')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpStatusLoadError);
    expect((error as HttpStatusLoadError).status).toBe(404);
    expect(router.calls.filter((u) => u === OWN_URL)).toHaveLength(1);
    expect(hasLoadCacheEntry('ext-404')).toBe(false);
  });

  it('fails with LoadTimeoutError at the budget when a request never settles, and releases it for a later load', async () => {
    let hang = true;
    let ownRequests = 0;
    const router = createFetchRouter(routes());
    vi.spyOn(globalThis, 'fetch').mockImplementation(((input: string) => {
      if (String(input) === OWN_URL) ownRequests += 1;
      if (hang && String(input) === OWN_URL) return new Promise<Response>(() => {});
      return router(input);
    }) as typeof fetch);
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy(), timeout: 30 });
    const entry = manifest();
    const error = await handler.fetch(entry, 'ext-hang').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LoadTimeoutError);
    expect((error as LoadTimeoutError).budgetMs).toBe(30);
    hang = false;
    await handler.load(entry, 'ext-hang');
    expect(ownRequests).toBe(2);
  });

  it('requests each file once when a load starts while a fetch of the same entry is still in flight', async () => {
    const router = spyFetch(createFetchRouter(Object.fromEntries(
      Object.entries(routes()).map(([url, route]) => [url, { ...route, delayMs: 30 }]),
    )));
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy() });
    const entry = manifest();
    const fetching = handler.fetch(entry, 'ext-overlap-load');
    const loading = handler.load(entry, 'ext-overlap-load');
    await expect(Promise.all([fetching, loading])).resolves.toBeDefined();
    for (const url of [ENTRY_URL, ITEM_URL, OWN_URL]) {
      expect(router.calls.filter((c) => c === url)).toHaveLength(1);
    }
  });

  it('rejects a call made while a previous call of the same operation is running', async () => {
    spyFetch();
    class Overlap extends ErrorsHandlingStrategy {
      async execute<T>(operation: () => Promise<T>): Promise<T> {
        const first = operation();
        const second = operation().catch((e: unknown) => e);
        const rejected = await second;
        await first;
        throw rejected;
      }
      async executeOptional(operation: () => Promise<void>): Promise<void> {
        await operation();
      }
    }
    const error = await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new Overlap() })
      .fetch(manifest(), 'ext-overlap')
      .catch((e: unknown) => e);
    expect((error as Error).message).toContain('called again while a previous call is still running');
  });
});
