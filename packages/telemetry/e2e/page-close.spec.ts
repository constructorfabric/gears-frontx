import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';

type Post = { arrival: number; seq: number; phase: string; records: string[] };

const pageEntry = fileURLToPath(new URL('./page.ts', import.meta.url));
const N = 5;
const M = 5;

let server: Server;
let baseUrl = '';
let bundle = '';
const posts: Post[] = [];

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [pageEntry],
    bundle: true,
    write: false,
    format: 'iife',
    minify: true,
    define: { __GEARS_BUILD_KIND__: JSON.stringify('development') },
  });
  bundle = result.outputFiles[0].text;
  server = createServer();
  server.on('request', (req, res) => {
    if (req.method === 'POST' && req.url === '/collect') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Omit<Post, 'arrival'>;
        posts.push({ arrival: posts.length, ...body });
        res.statusCode = 204;
        res.end();
      });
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

test('records handed over when the page became hidden reach the server', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.clock.install();
  await page.goto(baseUrl);
  await page.waitForFunction(() => typeof window.__e2e !== 'undefined');
  // The page's timers stand still from here, so the reporter's own hand-over delay cannot
  // deliver the "before" records; only the page becoming hidden can.
  await page.clock.pauseAt(Date.now() + 60_000);

  await page.evaluate((n) => {
    for (let i = 0; i < n; i += 1) window.__e2e.record(i, 'before');
  }, N);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  const arrivedBefore = () =>
    posts.flatMap((p) => p.records).filter((r) => r.startsWith('before:')).length;
  // The hide step alone hands the "before" records over; wait for one to reach the server
  // while the page is still open, before the "after" records and the close.
  await expect
    .poll(arrivedBefore, { timeout: 5000, message: 'a "before" record reached the server after the hide step' })
    .toBeGreaterThanOrEqual(1);
  await page.evaluate((m) => {
    for (let i = 0; i < m; i += 1) window.__e2e.record(i, 'after');
  }, M);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => posts.length, { timeout: 5000 }).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await context.close();

  const arrived = (step: string) => posts.flatMap((p) => p.records).filter((r) => r.startsWith(`${step}:`));
  const before = arrived('before').length;
  const after = arrived('after').length;
  const firstPagehide = posts.find((p) => p.phase === 'pagehide');
  const firstAfter = posts.find((p) => p.records.some((r) => r.startsWith('after:')));
  let order = 'no record handed over on pagehide arrived';
  if (firstAfter) {
    order = !firstPagehide
      ? 'no flush was posted on pagehide'
      : firstAfter.arrival > firstPagehide.arrival
        ? 'after the shell page-hide flush'
        : 'in or before the shell page-hide flush post';
  }
  const report = {
    recordedBeforeHide: N,
    arrivedFromHide: before,
    recordedAfterHide: M,
    arrivedFromPagehide: after,
    order,
    posts: posts.map((p) => `#${p.arrival} seq=${p.seq} phase=${p.phase} [${p.records.join(',')}]`),
  };
  test.info().annotations.push({ type: 'pagehide', description: JSON.stringify(report) });
  console.log(`PAGE-CLOSE REPORT ${JSON.stringify(report, null, 2)}`);

  expect(before).toBeGreaterThanOrEqual(1);
});
