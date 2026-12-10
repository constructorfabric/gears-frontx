/**
 * Regression tests for #770: the URL plugins see must equal the URL the
 * transport actually sends (REST via axios, SSE via EventSource).
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios, { Axios, AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestProtocol } from '../protocols/RestProtocol';
import { SseProtocol } from '../protocols/SseProtocol';
import { apiRegistry } from '../apiRegistry';
import type { ApiPluginErrorContext, RestPluginHooks, SseConnectContext, SsePluginHooks } from '../types';

const APP_ORIGIN = 'https://app.example';

interface SentRequest {
  url: string;
  authorization: string | undefined;
}

/**
 * Build a RestProtocol whose axios transport is stubbed at the adapter level.
 * Each adapter call records the URL axios resolves for the request and the
 * Authorization header it carries. `statuses` lists per-call response codes
 * (default 200); a 401 rejects like a real axios adapter would.
 */
function makeRest(baseURL: string, statuses: number[] = []) {
  const protocol = new RestProtocol();
  protocol.initialize({ baseURL });
  const client = (protocol as unknown as { client: import('axios').AxiosInstance }).client;
  const sent: SentRequest[] = [];
  client.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const status = statuses[sent.length] ?? 200;
    const auth = config.headers?.get?.('Authorization');
    sent.push({
      url: client.getUri(config),
      authorization: auth == null ? undefined : String(auth),
    });
    const response = { data: {}, status, statusText: String(status), headers: {}, config };
    if (status >= 400) {
      throw new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, response);
    }
    return response;
  };
  return { protocol, sent };
}

function originCheckingAuthPlugin(seen: string[]): RestPluginHooks {
  return {
    onRequest: async (ctx) => {
      seen.push(ctx.url);
      const sameOrigin = new URL(ctx.url, APP_ORIGIN).origin === APP_ORIGIN;
      return sameOrigin ? { ...ctx, headers: { ...ctx.headers, Authorization: 'Bearer t' } } : ctx;
    },
    destroy: () => {},
  };
}

const FOREIGN: Array<[string, string]> = [
  ['//evil.example/x', '//evil.example/x'],
  ['https://evil.example/x', 'https://evil.example/x'],
];

describe('plugin url matches transport url (#770)', () => {
  beforeEach(() => {
    apiRegistry.reset();
  });

  afterEach(() => {
    apiRegistry.reset();
    vi.unstubAllGlobals();
  });

  describe('REST', () => {
    it.each(FOREIGN)('AC1: plugin url equals transport url for %s', async (path, expected) => {
      const { protocol, sent } = makeRest('/api');
      const seen: string[] = [];
      protocol.plugins.add({
        onRequest: async (ctx) => { seen.push(ctx.url); return ctx; },
        destroy: () => {},
      });

      await protocol.get(path);

      expect(sent).toHaveLength(1);
      expect(seen).toEqual([sent[0].url]);
      expect(seen[0]).toBe(expected);
    });

    it.each(FOREIGN)('AC2: origin-checking auth plugin attaches no token for %s', async (path) => {
      const { protocol, sent } = makeRest('/api');
      protocol.plugins.add(originCheckingAuthPlugin([]));

      await protocol.get(path);

      expect(sent[0].authorization).toBeUndefined();
    });

    it('AC2: origin-checking auth plugin attaches the token for a same-origin path', async () => {
      const { protocol, sent } = makeRest('/api');
      protocol.plugins.add(originCheckingAuthPlugin([]));

      await protocol.get('/users');

      expect(sent[0].authorization).toBe('Bearer t');
    });

    it.each(FOREIGN)('AC3: on 401 retry plugin url equals transport url and carries no token for %s', async (path, expected) => {
      const { protocol, sent } = makeRest('/api', [401, 200]);
      const seen: string[] = [];
      protocol.plugins.add(originCheckingAuthPlugin(seen));
      protocol.plugins.add({
        onError: async (ctx: ApiPluginErrorContext) => (ctx.retryCount === 0 ? ctx.retry() : ctx.error),
        destroy: () => {},
      });

      await protocol.get(path);

      expect(sent).toHaveLength(2);
      expect(seen).toHaveLength(2);
      expect(seen[1]).toBe(sent[1].url);
      expect(seen[1]).toBe(expected);
      expect(sent[1].authorization).toBeUndefined();
    });

    it('AC5: query string containing a scheme is not mangled', async () => {
      const { protocol, sent } = makeRest('/api');
      const seen: string[] = [];
      protocol.plugins.add({
        onRequest: async (ctx) => { seen.push(ctx.url); return ctx; },
        destroy: () => {},
      });

      await protocol.get('/x?next=https://y');

      expect(seen).toEqual(['/api/x?next=https://y']);
      expect(sent[0].url).toBe('/api/x?next=https://y');
    });

    it.each([
      ['/api', '/users', '/api/users'],
      ['/api', 'users', '/api/users'],
      ['/api/', '/users', '/api/users'],
    ])('AC6: baseURL %s with path %s reaches plugins as %s', async (baseURL, path, expected) => {
      const { protocol, sent } = makeRest(baseURL);
      const seen: string[] = [];
      protocol.plugins.add({
        onRequest: async (ctx) => { seen.push(ctx.url); return ctx; },
        destroy: () => {},
      });

      await protocol.get(path);

      expect(seen).toEqual([expected]);
      expect(sent[0].url).toBe(expected);
    });

    it('F-001: a malformed URL surfaces through the onError chain, not before plugins', async () => {
      const { protocol } = makeRest('/api');
      const client = (protocol as unknown as { client: import('axios').AxiosInstance }).client;
      client.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        throw new AxiosError('Invalid URL', 'ERR_INVALID_URL', config);
      };
      const getUri = vi.spyOn(client, 'getUri').mockImplementation(() => {
        throw new AxiosError('Invalid URL', 'ERR_INVALID_URL');
      });
      const requested: string[] = [];
      const errors: unknown[] = [];
      protocol.plugins.add({
        onRequest: async (ctx) => { requested.push(ctx.url); return ctx; },
        onError: async (ctx: ApiPluginErrorContext) => { errors.push(ctx.error); return ctx.error; },
        destroy: () => {},
      });

      try {
        await expect(protocol.get('http:x')).rejects.toBeDefined();
      } finally {
        getUri.mockRestore();
      }

      expect(requested).toEqual(['http:x']);
      expect(errors).toHaveLength(1);
    });
  });

  describe('REST with the real axios http adapter', () => {
    interface Hit { url: string | undefined; authorization: string | undefined }
    const hits1: Hit[] = [];
    const hits2: Hit[] = [];
    let server1: http.Server;
    let server2: http.Server;
    let port1: number;
    let port2: number;

    const listen = (hits: Hit[]) => {
      const server = http.createServer((req, res) => {
        hits.push({ url: req.url, authorization: req.headers.authorization });
        res.setHeader('content-type', 'application/json');
        res.end('{}');
      });
      return new Promise<http.Server>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server));
      });
    };
    const close = (server: http.Server) => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });

    beforeAll(async () => {
      server1 = await listen(hits1);
      server2 = await listen(hits2);
      port1 = (server1.address() as AddressInfo).port;
      port2 = (server2.address() as AddressInfo).port;
    });

    afterAll(async () => {
      await close(server1);
      await close(server2);
    });

    beforeEach(() => {
      hits1.length = 0;
      hits2.length = 0;
    });

    it.each(['/users', 'users', '/x?next=https://y'])('plugin url path+query equals the received req.url for %s', async (path) => {
      const protocol = new RestProtocol();
      protocol.initialize({ baseURL: `http://127.0.0.1:${port1}/api` });
      (protocol as unknown as { client: import('axios').AxiosInstance }).client.defaults.proxy = false;
      const seen: string[] = [];
      protocol.plugins.add({
        onRequest: async (ctx) => { seen.push(ctx.url); return ctx; },
        destroy: () => {},
      });

      await protocol.get(path);

      expect(seen).toHaveLength(1);
      expect(hits1).toHaveLength(1);
      const u = new URL(seen[0]);
      expect(u.pathname + u.search).toBe(hits1[0].url);
    });

    // The node http adapter has no page origin to complete a protocol-relative URL
    // (a browser would), so for `//` the request must fail without reaching the
    // first (token-bearing) server; the absolute form is delivered to the foreign server.
    it.each([
      ['protocol-relative', (p: number) => `//127.0.0.1:${p}/x`, false],
      ['absolute', (p: number) => `http://127.0.0.1:${p}/x`, true],
    ] as const)('%s foreign-origin path never reaches the first server with a token', async (_name, makePath, delivered) => {
      const protocol = new RestProtocol();
      protocol.initialize({ baseURL: `http://127.0.0.1:${port1}/api` });
      (protocol as unknown as { client: import('axios').AxiosInstance }).client.defaults.proxy = false;
      const seen: string[] = [];
      const origin1 = `http://127.0.0.1:${port1}`;
      protocol.plugins.add({
        onRequest: async (ctx) => {
          seen.push(ctx.url);
          const sameOrigin = new URL(ctx.url, origin1).origin === origin1;
          return sameOrigin ? { ...ctx, headers: { ...ctx.headers, Authorization: 'Bearer t' } } : ctx;
        },
        destroy: () => {},
      });

      const call = protocol.get(makePath(port2));
      if (delivered) {
        await call;
        expect(hits2).toHaveLength(1);
        expect(hits2[0].authorization).toBeUndefined();
      } else {
        await expect(call).rejects.toBeDefined();
        expect(hits2).toHaveLength(0);
      }

      expect(hits1).toHaveLength(0);
      expect(new URL(seen[0], origin1).origin).toBe(`http://127.0.0.1:${port2}`);
    });
  });

  describe('SSE', () => {
    function stubEventSource(created: string[]) {
      class StubEventSource {
        onmessage: unknown = null;
        onerror: unknown = null;
        constructor(url: string) { created.push(url); }
        addEventListener() {}
        close() {}
      }
      vi.stubGlobal('EventSource', StubEventSource);
    }

    describe('with global axios defaults set', () => {
      const saved = { params: axios.defaults.params, baseURL: axios.defaults.baseURL };
      beforeEach(() => {
        axios.defaults.params = { k: 1 };
        axios.defaults.baseURL = 'https://other.example';
      });
      afterEach(() => {
        axios.defaults.params = saved.params;
        axios.defaults.baseURL = saved.baseURL;
      });

      it('F-002: ignores global defaults when a baseURL is configured', async () => {
        const created: string[] = [];
        stubEventSource(created);
        const protocol = new SseProtocol();
        protocol.initialize({ baseURL: '/api' });
        const seen: string[] = [];
        protocol.plugins.add({
          onConnect: async (ctx: SseConnectContext) => { seen.push(ctx.url); return ctx; },
          destroy: () => {},
        });

        const id = await protocol.connect('/s', () => {});
        protocol.disconnect(id);

        expect(created).toEqual(['/api/s']);
        expect(seen).toEqual(['/api/s']);
      });

      it('F-002: ignores the global baseURL when none is configured', async () => {
        const created: string[] = [];
        stubEventSource(created);
        const protocol = new SseProtocol();
        protocol.initialize({ baseURL: '' });

        const id = await protocol.connect('/s', () => {});
        protocol.disconnect(id);

        expect(created).toEqual(['/s']);
      });
    });

    it.each([
      ['/stream', '/api/stream'],
      ['//evil.example/s', '//evil.example/s'],
      ['https://evil.example/s', 'https://evil.example/s'],
    ])('AC4: plugin url equals EventSource url for %s', async (path, expected) => {
      const created: string[] = [];
      class StubEventSource {
        onmessage: unknown = null;
        onerror: unknown = null;
        constructor(url: string) { created.push(url); }
        addEventListener() {}
        close() {}
      }
      vi.stubGlobal('EventSource', StubEventSource);

      const protocol = new SseProtocol();
      protocol.initialize({ baseURL: '/api' });
      const seen: string[] = [];
      const plugin: SsePluginHooks = {
        onConnect: async (ctx: SseConnectContext) => { seen.push(ctx.url); return ctx; },
        destroy: () => {},
      };
      protocol.plugins.add(plugin);

      const id = await protocol.connect(path, () => {});
      protocol.disconnect(id);

      expect(created).toHaveLength(1);
      expect(seen).toEqual([created[0]]);
      expect(seen[0]).toBe(expected);
    });

    it('G-001: a URL axios cannot resolve rejects connect before plugins or EventSource', async () => {
      const created: string[] = [];
      stubEventSource(created);
      const getUri = vi.spyOn(Axios.prototype, 'getUri').mockImplementationOnce(() => {
        throw new AxiosError('Invalid URL', 'ERR_INVALID_URL');
      });
      const protocol = new SseProtocol();
      protocol.initialize({ baseURL: '/api' });
      const onConnect = vi.fn(async (ctx: SseConnectContext) => ctx);
      protocol.plugins.add({ onConnect, destroy: () => {} });

      try {
        await expect(protocol.connect('http:evil.com/x', () => {})).rejects.toBeDefined();
      } finally {
        getUri.mockRestore();
      }

      expect(created).toHaveLength(0);
      expect(onConnect).not.toHaveBeenCalled();
    });
  });
});
