/**
 * The typed failures a load raises on every path
 * (`cpt-frontx-algo-mfe-loading-attempt-timeout` `inst-lto-raise-typed-failure`,
 * `cpt-frontx-algo-mfe-loading-manifest-discovery` `inst-md-provide-fail`,
 * `inst-md-provide-timeout`, `cpt-frontx-flow-mfe-isolation-load`
 * `inst-import-evaluation-error`, `inst-if-bad-lifecycle`): the class of the
 * failure, the preserved message text and the cause kept where one exists.
 */
import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const evaluation = vi.hoisted(() => ({
  mode: 'ok' as 'ok' | 'reject' | 'bad-lifecycle',
  engineError: undefined as unknown,
}));
vi.mock('../mf-dynamic-module-ops', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mf-dynamic-module-ops')>();
  return {
    ...actual,
    DynamicModuleOps: class extends actual.DynamicModuleOps {
      static override async importBlobModule(): Promise<unknown> {
        if (evaluation.mode === 'reject') throw evaluation.engineError;
        if (evaluation.mode === 'bad-lifecycle') return { default: { mount: 1 } };
        return { default: { mount: (): void => {}, unmount: (): void => {} } };
      }
    },
  };
});

import {
  EvaluationLoadError,
  HttpStatusLoadError,
  InvalidResponseLoadError,
  LoadTimeoutError,
  ManifestDataLoadError,
  ManifestProvisionLoadError,
  NetworkLoadError,
} from '../../../errors';
import { MfeHandlerMF } from '../MfeHandlerMF';
import type { MfManifest } from '../../../manifest/mf-manifest';
import { createFakeTypeSystem, MANIFEST_TYPE_ID, newHandler } from './helpers/registered-manifest';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  PUBLIC_PATH,
} from './helpers/manifest-builder';
import { createFetchRouter } from './helpers/fetch-router';
import { resetRealmSharedDepTextCache } from './helpers/realm-cache';

const ENTRY_URL = `${PUBLIC_PATH}assets/lifecycle.js`;
const OK_BODY = 'export default {};';

beforeEach(() => {
  resetRealmSharedDepTextCache();
  evaluation.mode = 'ok';
});
afterEach(() => {
  resetRealmSharedDepTextCache();
  vi.restoreAllMocks();
});

const load = (id: string) =>
  newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) })
    .load(buildEntry(buildManifest()), id)
    .catch((e: unknown) => e);

describe('typed request failures', () => {
  it('raises HttpStatusLoadError carrying url and status for a non-success answer', async () => {
    const router = createFetchRouter({ [ENTRY_URL]: { body: 'missing', notFound: true } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(router as typeof fetch);
    const error = await load('ext-http');
    expect(error).toBeInstanceOf(HttpStatusLoadError);
    expect((error as HttpStatusLoadError).status).toBe(404);
    expect((error as HttpStatusLoadError).url).toBe(ENTRY_URL);
    expect((error as Error).message).toContain(`HTTP 404 fetching chunk source: ${ENTRY_URL}`);
  });

  it('raises NetworkLoadError keeping the failure as cause', async () => {
    const underlying = new TypeError('connection refused');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(underlying);
    const error = await load('ext-net');
    expect(error).toBeInstanceOf(NetworkLoadError);
    // The load names the entry; the request's own error is the cause and holds the failure.
    expect(((error as NetworkLoadError).cause as NetworkLoadError).cause).toBe(underlying);
    expect((error as NetworkLoadError).url).toBe(ENTRY_URL);
    expect((error as Error).message).toContain('Network error fetching chunk source');
  });

  it.each([
    ['a text/html content type', new Response('x', { headers: { 'content-type': 'text/html' } }), 'Server returned HTML'],
    ['a body starting with "<"', new Response('<html>', { headers: { 'content-type': 'text/plain' } }), 'starts with "<"'],
  ])('raises InvalidResponseLoadError for %s', async (_label, response, text) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    const error = await load(`ext-html-${text}`);
    expect(error).toBeInstanceOf(InvalidResponseLoadError);
    expect((error as InvalidResponseLoadError).url).toBe(ENTRY_URL);
    expect((error as Error).message).toContain(text);
  });

  it('raises LoadTimeoutError carrying the budget when an attempt does not settle', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }), timeout: 30 });
    const error = await handler.load(buildEntry(buildManifest()), 'ext-timeout').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LoadTimeoutError);
    expect((error as LoadTimeoutError).budgetMs).toBe(30);
    expect((error as Error).message).toContain('timed out after 30ms');
  });
});

describe('typed evaluation failures', () => {
  const okFetch = () => {
    const router = createFetchRouter({ [ENTRY_URL]: { body: OK_BODY } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(router as typeof fetch);
  };

  it('wraps an engine evaluation failure as EvaluationLoadError with the engine error as cause', async () => {
    okFetch();
    evaluation.mode = 'reject';
    evaluation.engineError = new SyntaxError('Unexpected token');
    const error = await load('ext-eval');
    expect(error).toBeInstanceOf(EvaluationLoadError);
    expect((error as EvaluationLoadError).cause).toBe(evaluation.engineError);
    expect((error as Error).message).toContain('Unexpected token');
  });

  it('hands an evaluation failure to the strategy as EvaluationLoadError with the engine error as cause, and the default does not repeat it', async () => {
    okFetch();
    evaluation.mode = 'reject';
    evaluation.engineError = new SyntaxError('Unexpected token');
    const seen: unknown[] = [];
    class RecordingStrategy extends TransientRetryErrorsHandlingStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        try {
          return await super.execute(operation);
        } catch (error) {
          seen.push(error);
          throw error;
        }
      }
    }
    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new RecordingStrategy({ retries: 2, initialDelayMs: 1 }),
    });
    const error = await handler.load(buildEntry(buildManifest()), 'ext-eval-strategy').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EvaluationLoadError);
    expect(seen).toEqual([error]);
    expect((seen[0] as EvaluationLoadError).cause).toBe(evaluation.engineError);
    // Not repeated: the entry chunk was requested once.
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });

  it('raises EvaluationLoadError for a module without a usable mount/unmount', async () => {
    okFetch();
    evaluation.mode = 'bad-lifecycle';
    const error = await load('ext-lifecycle');
    expect(error).toBeInstanceOf(EvaluationLoadError);
    expect((error as Error).message).toContain('must implement MfeEntryLifecycle interface (mount/unmount)');
  });
});

describe('typed manifest failures', () => {
  const ENTRY_ID = buildEntry(buildManifest()).id;
  const providing = (provide: (id: string) => Promise<MfManifest>, timeout?: number) => {
    const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }),
      provideManifest: provide,
      ...(timeout === undefined ? {} : { timeout }),
    });
    handler.attachTypeSystem(createFakeTypeSystem(new Map()));
    return handler;
  };

  it('raises ManifestProvisionLoadError keeping the provider failure as cause', async () => {
    const underlying = new Error('registry down');
    const error = await providing(() => Promise.reject(underlying))
      .load(buildEntry(buildManifest()), 'ext-provide-fail')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManifestProvisionLoadError);
    expect((error as ManifestProvisionLoadError).cause).toBe(underlying);
    expect((error as Error).message).toContain(`provideManifest for entry ${ENTRY_ID} failed: registry down`);
  });

  it('raises ManifestProvisionLoadError when the provider does not settle in the timeout', async () => {
    const error = await providing(() => new Promise<MfManifest>(() => {}), 20)
      .load(buildEntry(buildManifest()), 'ext-provide-timeout')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManifestProvisionLoadError);
    expect((error as Error).message).toContain('no manifest within 20ms');
  });

  it('raises ManifestDataLoadError when no manifest serves the entry and there is no provider', async () => {
    const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    handler.attachTypeSystem(createFakeTypeSystem(new Map()));
    const error = await handler.load(buildEntry(buildManifest()), 'ext-no-manifest').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManifestDataLoadError);
    expect((error as Error).message).toContain(`no manifest registered for entry ${ENTRY_ID}`);
  });
});
