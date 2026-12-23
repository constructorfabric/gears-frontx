import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test, type Browser } from '@playwright/test';

// The limit the design fixes for a consent change to reach another open tab whose page is running,
// with room for the consent write before it and a slow machine after it.
const LATE_ENOUGH_MS = 3000;
const DRAFT_SIZE = 1_000_000;

const pageEntry = fileURLToPath(new URL('./consent-change.page.ts', import.meta.url));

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

async function twoTabs(browser: Browser) {
  const context = await browser.newContext();
  const first = await context.newPage();
  const second = await context.newPage();
  for (const page of [first, second]) {
    await page.goto(baseUrl);
    await page.waitForFunction(() => typeof window.__consent !== 'undefined');
  }
  return { context, first, second };
}

test('a denial made right after a large storage write reaches another open tab', async ({ browser }) => {
  const { context, first, second } = await twoTabs(browser);
  await first.evaluate(() => {
    window.__consent.answer('granted');
    window.__consent.identify('u1');
  });
  await expect.poll(() => second.evaluate(() => window.__consent.states().at(-1))).toBe('granted');

  await second.evaluate((size) => window.__consent.answer('denied', size), DRAFT_SIZE);
  await first.waitForTimeout(LATE_ENOUGH_MS);

  // Read before the tab records anything, since a record can make the tab check the answer itself.
  expect(await first.evaluate(() => window.__consent.states().at(-1))).toBe('denied');
  await first.evaluate(() => window.__consent.log('after_denial'));
  expect((await first.evaluate(() => window.__consent.received())).map((record) => record.name)).not.toContain(
    'after_denial',
  );
  expect(await first.evaluate(() => window.__consent.storedKeys())).toEqual([]);
  await context.close();
});

test('a grant made right after a large storage write reaches another open tab', async ({ browser }) => {
  const { context, first, second } = await twoTabs(browser);
  await first.evaluate(() => window.__consent.log('held'));

  await second.evaluate((size) => window.__consent.answer('granted', size), DRAFT_SIZE);
  await first.waitForTimeout(LATE_ENOUGH_MS);

  expect(await first.evaluate(() => window.__consent.states())).toEqual(['unknown', 'granted']);
  const names = (await first.evaluate(() => window.__consent.received())).map((record) => record.name);
  expect(names.filter((name) => name === 'held')).toHaveLength(1);
  await context.close();
});
