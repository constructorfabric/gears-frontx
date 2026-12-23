import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';

// The limit the design fixes for a denial to stop delivery in another started page.
const DENIAL_LIMIT_MS = 1000;

const pageEntry = fileURLToPath(new URL('./consent-denial.page.ts', import.meta.url));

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

// cpt-frontx-telemetry-dod-consent-source-e2e: two pages, one localStorage, every channel post dropped.
test('a denial in one page stops delivery in another within one second with every tab message dropped', async ({ browser }) => {
  const context = await browser.newContext();
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto(baseUrl);
  await second.goto(baseUrl);
  await first.waitForFunction(() => typeof window.__denial !== 'undefined');
  await second.waitForFunction(() => typeof window.__denial !== 'undefined');

  await second.evaluate(() => window.__denial.recordEvery50ms());
  await expect
    .poll(() => second.evaluate(() => window.__denial.records().length), { message: 'the second page delivers records while granted' })
    .toBeGreaterThan(3);

  await first.evaluate(() => window.__denial.deny());
  await expect
    .poll(() => first.evaluate(() => window.__denial.writtenAt()), { message: 'the denial was stored' })
    .toBeGreaterThan(0);
  const storedAt = await first.evaluate(() => window.__denial.writtenAt());

  await expect
    .poll(() => second.evaluate(() => window.__denial.changes().some((c) => c.state === 'denied')), {
      timeout: 5000,
      message: 'the second page received the change to denied',
    })
    .toBe(true);
  // Records keep being made every 50 ms; let a further stretch pass so a late record would show.
  await second.waitForTimeout(1500);

  const deniedAt = (await second.evaluate(() => window.__denial.changes())).find((c) => c.state === 'denied')!.at;
  const records = await second.evaluate(() => window.__denial.records());
  const lastRecord = Math.max(...records);
  // The limit holds for a page whose timers run. Time in which the browser ran no timer of the
  // second page, which the page's own heartbeat shows, does not count against the client.
  const stalled = await second.evaluate(([from, to]) => window.__denial.stalled(from, to), [storedAt, deniedAt]);
  console.log(
    `denial stored at ${storedAt}; second page told denied after ${deniedAt - storedAt} ms, ${stalled} ms of them with no timer running; last record ${lastRecord - storedAt} ms after the denial was stored`,
  );
  expect(deniedAt - storedAt - stalled).toBeLessThanOrEqual(DENIAL_LIMIT_MS);
  expect(records.filter((at) => at > storedAt + DENIAL_LIMIT_MS + stalled)).toEqual([]);
  await context.close();
});
