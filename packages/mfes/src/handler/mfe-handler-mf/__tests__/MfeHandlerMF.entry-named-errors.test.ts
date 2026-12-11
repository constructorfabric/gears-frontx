/**
 * A request failure is raised under the entry of the load that surfaces it
 * (`cpt-frontx-algo-mfe-loading-attempt-timeout` `inst-lto-raise-typed-failure`):
 * the class, `url` and `status` of the request failure are kept, `entryTypeId`
 * is the entry's id, `cause` is the request's own error, and the message names
 * the entry and the file. File requests are shared between loads, so the
 * request layer cannot know one entry; the load names it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubbedDynamicModuleOps, stubSuccessfulImport } from './helpers/blob-module-stub';

const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('../mf-dynamic-module-ops', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mf-dynamic-module-ops')>();
  return { ...actual, DynamicModuleOps: stubbedDynamicModuleOps(actual.DynamicModuleOps, blobModuleStub) };
});

import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { ErrorsHandlingStrategy } from '../../errors-handling/ErrorsHandlingStrategy';
import { LazyLoaderRegistry } from '../../../lazy-loader/LazyLoaderRegistry';
import {
  HttpStatusLoadError,
  InvalidResponseLoadError,
  MfeLoadError,
  NetworkLoadError,
} from '../../../errors';
import type { MfeEntryMF } from '../../../types/mfe-entry-mf';
import { newHandler } from './helpers/registered-manifest';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  ENTRY_ID,
  listOf,
  PUBLIC_PATH,
  unitOf,
} from './helpers/manifest-builder';
import { jsResponse } from './helpers/fetch-router';
import { resetRealmSharedDepTextCache } from './helpers/realm-cache';

const url = (relative: string): string => `${PUBLIC_PATH}${relative}`;
const ENTRY_URL = url('assets/lifecycle.js');
const OWN_URL = url('assets/a.js');
const REACT = unitOf('shared/react/index.abc.js', 'export const r = 1;\n', ['react']);
const KIT = unitOf('shared/kit/index.def.js', 'export const k = 1;\n', ['kit']);
const UNIT_URL = url(REACT.location);
const ENTRY_TEXT =
  'import { r } from "react";\n' +
  "export const l = () => __frontx_lazy('./x.js');\n" +
  'export default { mount() { return r; }, unmount() {} };\n';

type Outcome = 'ok' | 'network' | '404' | 'html' | 'lt';

const bodies: Record<string, string> = {
  [ENTRY_URL]: ENTRY_TEXT,
  [UNIT_URL]: 'export const r = 1;\n',
  [url(KIT.location)]: 'export const k = 1;\n',
  [OWN_URL]: 'export const a = 1;\n',
  [url('assets/x.js')]: 'export const x = 1;\n',
};

/** A fetch answering each URL from a script of outcomes, the last one repeating. */
function scriptedFetch(script: Record<string, Outcome[]>): { count(u: string): number; total(): number } {
  const issued: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(((input: string | URL | Request) => {
    const target = String(input);
    issued.push(target);
    const steps = script[target] ?? ['ok'];
    const step = steps[Math.min(issued.filter((u) => u === target).length - 1, steps.length - 1)]!;
    if (step === 'network') return Promise.reject(new TypeError('connection refused'));
    if (step === '404') return Promise.resolve(jsResponse('missing', false));
    if (step === 'html') {
      return Promise.resolve(new Response('<html></html>', { headers: { 'content-type': 'text/html' } }));
    }
    if (step === 'lt') return Promise.resolve(new Response('<html>', { headers: { 'content-type': 'text/plain' } }));
    return Promise.resolve(jsResponse(bodies[target] ?? 'export {};\n'));
  }) as typeof fetch);
  return { count: (u) => issued.filter((i) => i === u).length, total: () => issued.length };
}

beforeEach(() => {
  resetRealmSharedDepTextCache();
  stubSuccessfulImport(blobModuleStub);
});
afterEach(() => {
  resetRealmSharedDepTextCache();
  blobModuleStub.current = undefined;
  vi.restoreAllMocks();
});

const noRetry = () => new TransientRetryErrorsHandlingStrategy({ retries: 0 });
const manifest = () =>
  buildManifest({
    units: [REACT, KIT],
    lists: {
      './lifecycle': listOf([REACT], { ownChunks: ['assets/a.js'], lazy: { kit: listOf([KIT]), 'assets/x.js': listOf([]) } }),
    },
  });

let ids = 0;
const nextId = (): string => `ext-named-${String(++ids)}`;

const outcomeOf = <T>(p: Promise<T>): Promise<unknown> => p.then((v) => v, (e: unknown) => e);

/** The failure of `load` or `fetch` of the manifest's entry. */
const failureOf = (how: 'load' | 'fetch', strategy: ErrorsHandlingStrategy = noRetry()): Promise<unknown> => {
  const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy });
  const entry = buildEntry(manifest());
  return outcomeOf<unknown>(how === 'load' ? handler.load(entry, nextId()) : handler.fetch(entry, nextId()));
};

type LoadErrorClass = abstract new (...args: never[]) => MfeLoadError;

/** The error names the entry and the file, keeps the request failure as its cause. */
function expectNamed(error: unknown, klass: LoadErrorClass, file: string, entryId = ENTRY_ID): void {
  expect(error).toBeInstanceOf(klass);
  const named = error as MfeLoadError & { url: string };
  expect(named.entryTypeId).toBe(entryId);
  expect(named.url).toBe(file);
  expect(named.message.startsWith(`Failed to load MFE '${entryId}': `)).toBe(true);
  expect(named.message).toContain(file);
  // No second prefix nested in the text.
  expect(named.message.split('Failed to load MFE')).toHaveLength(2);
  const cause = named.cause as (MfeLoadError & { url: string }) | undefined;
  expect(cause).toBeInstanceOf(klass);
  expect(cause!.url).toBe(file);
  expect(cause!.entryTypeId).toBe(file);
}

const files = [
  ['the entry module', ENTRY_URL],
  ['a shared unit', UNIT_URL],
  ['an own chunk', OWN_URL],
] as const;

describe.each(['load', 'fetch'] as const)('%s: a request failure names the entry', (how) => {
  describe.each(files)('on %s', (_name, file) => {
    it('a 404 raises HttpStatusLoadError with the entry id, the file URL, the status and the request error as cause', async () => {
      scriptedFetch({ [file]: ['404'] });
      const error = await failureOf(how);
      expectNamed(error, HttpStatusLoadError, file);
      expect((error as HttpStatusLoadError).status).toBe(404);
      expect((error as Error).message).toContain(`HTTP 404 fetching chunk source: ${file}`);
    });

    it('a network failure raises NetworkLoadError likewise, the original failure kept down the cause chain', async () => {
      scriptedFetch({ [file]: ['network'] });
      const error = await failureOf(how);
      expectNamed(error, NetworkLoadError, file);
      expect(((error as NetworkLoadError).cause as NetworkLoadError).cause).toBeInstanceOf(TypeError);
    });

    it('an HTML answer raises InvalidResponseLoadError likewise', async () => {
      scriptedFetch({ [file]: ['html'] });
      expectNamed(await failureOf(how), InvalidResponseLoadError, file);
    });

    it('a body starting with "<" raises InvalidResponseLoadError likewise', async () => {
      scriptedFetch({ [file]: ['lt'] });
      expectNamed(await failureOf(how), InvalidResponseLoadError, file);
    });
  });
});

describe('the example message', () => {
  it('reads as one prefix naming the entry followed by what failed with the URL', async () => {
    scriptedFetch({ [ENTRY_URL]: ['404'] });
    const error = (await failureOf('load')) as Error;
    expect(error.message).toBe(`Failed to load MFE '${ENTRY_ID}': HTTP 404 fetching chunk source: ${ENTRY_URL}`);
  });
});

describe('lazy imports name the entry', () => {
  const SHARED_ARGUMENT = 'rel:shared/react/index.abc.js\nkit';

  it.each([
    ['a shared unit', SHARED_ARGUMENT, url(KIT.location)],
    ['an own chunk', './x.js', url('assets/x.js')],
  ] as const)('a lazy import made after the load, failing on %s, names the entry', async (_n, argument, file) => {
    const register = vi.spyOn(LazyLoaderRegistry.prototype, 'register');
    scriptedFetch({ [file]: ['404'] });
    await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: noRetry() }).load(buildEntry(manifest()), nextId());
    const resolve = register.mock.calls.map((c) => c[0]).at(argument === SHARED_ARGUMENT ? 0 : -1)!;
    const error = await outcomeOf(resolve(argument));
    expectNamed(error, HttpStatusLoadError, file);
  });

  it('a lazy import made by the entry module\'s evaluation, failing in the attempt, names the entry', async () => {
    const register = vi.spyOn(LazyLoaderRegistry.prototype, 'register');
    scriptedFetch({ [url('assets/x.js')]: ['network'] });
    let inModule: unknown;
    blobModuleStub.current = {
      then(resolveModule: (value: unknown) => void, reject: (reason: unknown) => void): void {
        const resolver = register.mock.calls.at(-1)![0] as (a: string) => Promise<string>;
        resolver('./x.js').then(
          () => resolveModule({ default: { mount: (): void => {}, unmount: (): void => {} } }),
          (e: unknown) => {
            inModule = e;
            reject(e);
          },
        );
      },
    };
    const error = await outcomeOf(
      newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: noRetry() }).load(buildEntry(manifest()), nextId()),
    );
    // The module's own code sees the named error, and so does the load's caller.
    expectNamed(inModule, NetworkLoadError, url('assets/x.js'));
    expectNamed(error, NetworkLoadError, url('assets/x.js'));
  });
});

describe('two entries sharing one failing request', () => {
  it('each load gets its own error naming its own entry; the shared rejection is not mutated', async () => {
    const m = manifest();
    m.lists['./other'] = m.lists['./lifecycle']!;
    const other: MfeEntryMF = { ...buildEntry(m, './lifecycle'), id: 'mock.mfe.entry.v1~test.other.v1' };
    const first = buildEntry(m, './lifecycle');
    buildEntry(m, './other', { entryId: other.id });
    const net = scriptedFetch({ [ENTRY_URL]: ['404'] });
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: noRetry() });
    const [a, b] = await Promise.all([
      outcomeOf(handler.fetch(first, nextId())),
      outcomeOf(handler.fetch({ ...other }, nextId())),
    ]);
    // One request served both.
    expect(net.count(ENTRY_URL)).toBe(1);
    expectNamed(a, HttpStatusLoadError, ENTRY_URL, ENTRY_ID);
    expectNamed(b, HttpStatusLoadError, ENTRY_URL, other.id);
    expect(a).not.toBe(b);
    expect((a as MfeLoadError).cause).toBe((b as MfeLoadError).cause);
    expect(((a as MfeLoadError).cause as MfeLoadError).entryTypeId).toBe(ENTRY_URL);
  });
});

describe('the strategy sees the named error and acts as before', () => {
  it('repeats a network failure the same number of times and wraps the final error once', async () => {
    const net = scriptedFetch({ [ENTRY_URL]: ['network'] });
    const seen: unknown[] = [];
    class Recording extends TransientRetryErrorsHandlingStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        return super.execute(async () => {
          try {
            return await operation();
          } catch (error) {
            seen.push(error);
            throw error;
          }
        });
      }
    }
    const error = await failureOf('load', new Recording({ retries: 2, initialDelayMs: 1 }));
    expect(net.count(ENTRY_URL)).toBe(3);
    expect(seen).toHaveLength(3);
    for (const s of seen) expectNamed(s, NetworkLoadError, ENTRY_URL);
    expectNamed(error, NetworkLoadError, ENTRY_URL);
    // The cause is the request's error, not an earlier named one.
    expect(((error as NetworkLoadError).cause as NetworkLoadError).cause).toBeInstanceOf(TypeError);
  });

  it('fails a 404 at once', async () => {
    const net = scriptedFetch({ [ENTRY_URL]: ['404'] });
    const error = await failureOf('load', new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 }));
    expectNamed(error, HttpStatusLoadError, ENTRY_URL);
    expect(net.count(ENTRY_URL)).toBe(1);
  });
});
