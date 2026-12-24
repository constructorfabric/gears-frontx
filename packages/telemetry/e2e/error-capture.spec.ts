import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';

// Verifies cpt-frontx-telemetry-dod-interaction-error-events-kind-only in a real browser: an error
// thrown from a timer and a promise rejected with no handler become error events that carry the
// kind only. Also verifies the loop case of cpt-frontx-telemetry-dod-interaction-error-events-allowance:
// a connector whose request always rejects unhandled stops at 10 `unhandled_rejection` events.

const pageEntry = fileURLToPath(new URL('./error-capture.page.ts', import.meta.url));
const MESSAGE = 'card number 4111 1111 1111 1111';
const REASON = 'password hunter2';

let server: Server;
let baseUrl = '';

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [pageEntry],
    bundle: true,
    write: false,
    format: 'iife',
    define: { __GEARS_BUILD_KIND__: JSON.stringify('production') },
  });
  const bundle = result.outputFiles[0].text;
  server = createServer((req, res) => {
    if (req.url === '/fail') {
      // A failed request: the connection closes with no response, so the page's fetch rejects.
      req.socket.destroy();
    } else if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(bundle);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><html><body><script src="/bundle.js"></script></body></html>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('an uncaught error and an unhandled rejection are recorded by kind only', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(baseUrl);
  await page.waitForFunction(() => typeof window.__errorCapture !== 'undefined');

  const stack = await page.evaluate(
    ([message, reason]) => {
      const thrown = new Error(message);
      setTimeout(() => {
        throw thrown;
      }, 0);
      void Promise.reject(new Error(reason));
      return String(thrown.stack);
    },
    [MESSAGE, REASON],
  );

  const errorEvents = async () =>
    (await page.evaluate(() => window.__errorCapture.records())).filter((r) => r.name === 'frontx.error_occurred');
  await expect.poll(async () => (await errorEvents()).length, { timeout: 5000 }).toBe(2);

  const events = await errorEvents();
  expect(events.map((r) => r.data).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
    { error_kind: 'uncaught_error' },
    { error_kind: 'unhandled_rejection' },
  ]);
  for (const event of events) {
    expect(Object.keys(event.data as object)).toEqual(['error_kind']);
    const text = JSON.stringify(event);
    expect(text).not.toContain(MESSAGE);
    expect(text).not.toContain(REASON);
    for (const line of stack.split('\n').slice(1)) {
      if (line.trim()) expect(text).not.toContain(line.trim());
    }
  }
  // The listeners do not cancel the event: the browser still reports the error itself.
  expect(pageErrors.some((message) => message.includes(MESSAGE))).toBe(true);
});

test('the reporter calls reach the shell connector as package-defined records', async ({ page }) => {
  await page.goto(baseUrl);
  await page.waitForFunction(() => typeof window.__errorCapture !== 'undefined');
  await page.evaluate(() => window.__errorCapture.reporterCalls());
  const records = await page.evaluate(() => window.__errorCapture.records());
  const ours = records.filter((r) => String(r.name).startsWith('frontx.'));
  expect(ours).toMatchObject([
    { name: 'frontx.dialog_opened', data: { dialog_id: 'invoice_edit' }, context_mfe_namespace: 'billing', context_mfe_attribution: 'declared' },
    { name: 'frontx.error_occurred', data: { error_kind: 'invoice_load_failed' }, context_mfe_namespace: 'billing' },
  ]);
});

test('a connector whose request always rejects unhandled stops at 10 unhandled_rejection events', async ({ page }) => {
  await page.goto(`${baseUrl}?loop`);
  await page.waitForFunction(() => typeof window.__errorCapture !== 'undefined');
  const rejections = async () =>
    (await page.evaluate(() => window.__errorCapture.records())).filter(
      (r) => r.name === 'frontx.error_occurred' && (r.data as { error_kind?: string }).error_kind === 'unhandled_rejection',
    ).length;
  await expect.poll(rejections, { timeout: 5000 }).toBe(10);
  // Each recorded event sent one more failing request; give those time to reject and be dropped.
  await page.waitForTimeout(1000);
  expect(await rejections()).toBe(10);
});
