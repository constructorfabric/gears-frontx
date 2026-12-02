// @cpt-algo:cpt-frontx-algo-template-resolution-resolve-to-inventory:p1
//
// The archive fetch runs under the per-user mutation lock, so a connection that
// stalls would hang the CLI and make every other writer answer RESOURCE_BUSY. Two
// separate bounds apply: the wait for the response headers, and the gap between
// body chunks. A healthy download that keeps delivering bytes is never cut off,
// however long it takes in total. All time here is fake; nothing waits.
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGithubFetchFn } from '../github-fetch';
import { parseSourceSpec } from '../../spec-parser/parse';
import { resolveToInventory } from '../../resolver/resolve';
import { END_OF_ARCHIVE, paxBody, tarEntry } from '../../__tests__/support/crafted-tarball';

const URL_TYPED = 'https://api.github.com/repos/acme/my-template/tarball/v1.0.0';
const COMMIT = 'a7f7dabaf336bda98d2166848af15d9168b10bcf';
const ROOT = 'acme-my-template-a7f7dab';
const MANIFEST = JSON.stringify({ name: 'acme-widgets', version: '1.0.0', excludedSubtrees: [], description: 'Fixture.' });

const TARBALL = zlib.gzipSync(Buffer.concat([
  tarEntry('pax_global_header', paxBody([['comment', COMMIT]]), 'g'),
  tarEntry(`${ROOT}/`, '', '5'),
  tarEntry(`${ROOT}/frontx-template.json`, MANIFEST),
  tarEntry(`${ROOT}/src/index.ts`, 'export {};'),
  END_OF_ARCHIVE,
]));

/** A response whose body the test feeds by hand; `cancel` is observable and can be made to hang. */
function controlledBody(options: { hangOnCancel?: boolean } = {}) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn(() => (options.hangOnCancel ? new Promise<void>(() => undefined) : undefined));
  const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; }, cancel });
  return { response: new Response(body, { status: 200, statusText: 'OK' }), push: (chunk: Uint8Array) => controller.enqueue(chunk), end: () => controller.close(), cancel };
}

/** Like real fetch: pending until it is aborted, then rejects with an AbortError. */
function stalledHeaders() {
  let signal: AbortSignal | undefined | null;
  const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    signal = init?.signal;
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })));
  })) as unknown as typeof fetch;
  return { fetchImpl, signalOf: () => signal };
}

const settled = (promise: Promise<unknown>) => {
  const result: { error?: Error; value?: unknown; done: boolean } = { done: false };
  promise.then((value) => { result.value = value; result.done = true; }, (error: Error) => { result.error = error; result.done = true; });
  return result;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createGithubFetchFn time bounds', () => {
  it('refuses when no response headers arrive within 30 s, naming the URL, and aborts the request', async () => {
    const { fetchImpl, signalOf } = stalledHeaders();
    const outcome = settled(createGithubFetchFn({ fetchImpl })(URL_TYPED));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(outcome.done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(outcome.error?.message).toMatch(/no response.*30 s/s);
    expect(outcome.error?.message).toContain(URL_TYPED);
    expect(signalOf()?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refuses when the body stops for 30 s after some bytes, cancels the reader and leaves no timer', async () => {
    const body = controlledBody();
    const outcome = settled(createGithubFetchFn({ fetchImpl: vi.fn(async () => body.response) as unknown as typeof fetch })(URL_TYPED));
    await vi.advanceTimersByTimeAsync(0);
    body.push(TARBALL.subarray(0, 10));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(outcome.done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(outcome.error?.message).toMatch(/stopped sending.*30 s/s);
    expect(outcome.error?.message).toContain(URL_TYPED);
    expect(body.cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still refuses promptly when cancelling the stalled reader never settles', async () => {
    const body = controlledBody({ hangOnCancel: true });
    const outcome = settled(createGithubFetchFn({ fetchImpl: vi.fn(async () => body.response) as unknown as typeof fetch })(URL_TYPED));
    await vi.advanceTimersByTimeAsync(30_001);
    expect(outcome.error?.message).toMatch(/stopped sending/);
    expect(body.cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never cuts off a healthy download: six chunks 20 s apart (120 s in total) succeed and nothing stays armed', async () => {
    const body = controlledBody();
    const signals: Array<AbortSignal | undefined | null> = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => { signals.push(init?.signal); return body.response; }) as unknown as typeof fetch;
    const outcome = settled(createGithubFetchFn({ fetchImpl })(URL_TYPED));
    await vi.advanceTimersByTimeAsync(0);
    const size = Math.ceil(TARBALL.length / 6);
    for (let i = 0; i < 6; i += 1) {
      body.push(TARBALL.subarray(i * size, (i + 1) * size));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(outcome.done, `finished before the stream ended (chunk ${i})`).toBe(false);
    }
    body.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome.error).toBeUndefined();
    expect((outcome.value as { pinnedRef?: string }).pinnedRef).toBe(COMMIT);
    expect(signals[0]?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reaches the resolver as a fetch failure, with no inventory content, when the registry stalls', async () => {
    const { fetchImpl } = stalledHeaders();
    const parsed = parseSourceSpec('github:acme/my-template@v1.0.0');
    if (!parsed.ok) throw new Error('bad spec');
    const outcome = settled(resolveToInventory({ kind: 'remote', ref: parsed.value }, { fetchFn: createGithubFetchFn({ fetchImpl }) }));
    await vi.advanceTimersByTimeAsync(30_001);
    expect(outcome.value).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^Failed to fetch template from registry: .*no response/s) } });
  });
});
