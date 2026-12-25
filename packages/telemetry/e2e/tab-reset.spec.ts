import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';

// The limit the design fixes for a reset to reach another open tab whose page is running.
const RESET_LIMIT_MS = 1000;

const pageEntry = fileURLToPath(new URL('./tab-reset.page.ts', import.meta.url));

let server: Server;
let baseUrl = '';

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [pageEntry],
    bundle: true,
    write: false,
    format: 'iife',
    minify: true,
    define: { __GEARS_BUILD_KIND__: JSON.stringify('production') },
  });
  const bundle = result.outputFiles[0].text;
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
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

// cpt-frontx-telemetry-dod-tab-sync-received-reset: end-to-end sentence, two pages, every post dropped.
test('a reset in one tab reaches another open tab with every channel post dropped, within the limit and replaces its identifiers', async ({ browser }) => {
  const context = await browser.newContext();
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto(baseUrl);
  await second.goto(baseUrl);
  await first.waitForFunction(() => typeof window.__tabs !== 'undefined');
  await second.waitForFunction(() => typeof window.__tabs !== 'undefined');

  const before = await second.evaluate(() => window.__tabs.ids());
  expect(before.device).toBeTruthy();
  expect(before.session).toBeTruthy();
  const seen = await second.evaluate(() => window.__tabs.applied().length);

  const writtenBefore = await first.evaluate(() => window.__tabs.writtenAt());
  await first.evaluate(() => window.__tabs.reset());
  // The consent write stores the reset and the shared clock's time; every channel post is dropped.
  await expect
    .poll(() => first.evaluate(() => window.__tabs.writtenAt()), { message: 'the reset was written' })
    .toBeGreaterThan(writtenBefore);
  const resetAt = await first.evaluate(() => window.__tabs.writtenAt());

  await expect
    .poll(() => second.evaluate(() => window.__tabs.applied().length), {
      timeout: 5000,
      message: 'the reset reached the second tab',
    })
    .toBeGreaterThan(seen);
  const appliedAt = await second.evaluate(() => {
    const all = window.__tabs.applied();
    return all[all.length - 1];
  });
  // The limit holds for a page whose timers run. Time in which the browser ran no timer of the
  // second page, which the page's own heartbeat shows, does not count against the client.
  const stalled = await second.evaluate(([from, to]) => window.__tabs.stalled(from, to), [resetAt, appliedAt]);
  const took = appliedAt - resetAt;
  console.log(`reset reached the second tab after ${took} ms, ${stalled} ms of them with no timer running`);
  expect(took - stalled).toBeLessThanOrEqual(RESET_LIMIT_MS);

  const after = await second.evaluate(() => window.__tabs.ids());
  expect(after.device).not.toBe(before.device);
  expect(after.session).not.toBe(before.session);
  await context.close();
});
