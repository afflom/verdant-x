/**
 * Runs the in-app join self-test (src/verdant/selfTest) in a headless browser against the built app.
 * The test itself lives in the Verdant runtime; this only serves dist/, presses the button, and reads
 * the verdict. Any request leaving the page for a host other than the routing router fails the run.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const ROUTER = JSON.parse(readFileSync(new URL('../../model/transport-routes.json', import.meta.url), 'utf8')).routes.find((r) => r.kind === 'delegated-routing' && r.operations.includes('ipns:write')).url;

const DIST = fileURLToPath(new URL('../../dist-test', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]).replace(/^\/verdant-x/, '');
  try {
    const file = !extname(path) || path.endsWith('/') ? 'index.html' : path;
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(join(DIST, file)));
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const ctx = await browser.newContext();
const outside = [];
await ctx.route('**/*', (route) => {
  const url = route.request().url();
  if (url.startsWith(`http://localhost:${port}/`)) return route.continue();
  if (url.startsWith(ROUTER + '/routing/v1/ipns/')) {
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'not found' });
  }
  outside.push(url);
  return route.abort();
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let ok = false;
try {
  await page.goto(`http://localhost:${port}/verdant-x/`);
  await page.click('#verdant-self-test-run');
  await page.waitForFunction(
    () => /SELF-TEST (PASSED|FAILED)/.test(document.getElementById('verdant-self-test-verdict')?.textContent ?? ''),
    null,
    { timeout: 120000 },
  );
  const lines = await page.$$eval('[data-verdict] li', (els) => els.map((e) => e.textContent));
  const verdict = await page.textContent('#verdant-self-test-verdict');
  for (const l of lines) console.log(l);
  console.log(verdict);
  ok = verdict === 'SELF-TEST PASSED';
} catch (err) {
  console.error(err);
} finally {
  await browser.close();
  server.close();
}
if (outside.length) { console.error('requests left the page:', outside.slice(0, 3).join(' ')); ok = false; }
if (errors.length) { console.error('page errors:', errors.slice(0, 3).join(' | ')); ok = false; }
process.exit(ok ? 0 : 1);
