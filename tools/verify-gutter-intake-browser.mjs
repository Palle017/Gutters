import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import net from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createApp} from '../server/src/app.mjs';
import {createHTTPServer} from '../server/src/server.mjs';

// Private, isolated synthetic fixture. Never targets the live site or sends email.
const host = '127.0.0.1';
const reservation = net.createServer().listen(0, host);
await once(reservation, 'listening');
const {port} = reservation.address();
await new Promise(resolve => reservation.close(resolve));
const origin = 'http://' + host + ':' + port;
const scratch = await mkdtemp(path.join(tmpdir(), 'gutters-intake-mobile-'));
const ownerToken = randomBytes(32).toString('base64url');
const options = {dbPath: path.join(scratch, 'gutters.sqlite3'), ownerToken, publicOrigin: origin,
  siteRoot: fileURLToPath(new URL('../site/', import.meta.url))};
const ownerHeaders = {Authorization: 'Bearer ' + ownerToken};
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nv1kAAAAASUVORK5CYII=', 'base64');
let app, server, browser;
async function stopServer() {
  if (!server?.listening) return;
  await new Promise(resolve => {server.close(resolve); server.closeAllConnections();});
}
try {
  app = createApp(options);
  server = createHTTPServer(app, {publicOrigin: origin}).listen(port, host);
  await once(server, 'listening');
  browser = await chromium.launch({channel: process.env.GUTTERS_BROWSER_CHANNEL ?? 'chrome', headless: true});
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const blocked = [], errors = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) { blocked.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const sent = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/conversations') sent.push(request.postDataJSON());
  });
  await page.goto(origin + '/estimate.html');
  assert.ok(await page.locator('#gutter-project').isHidden());
  await page.getByRole('radio', {name: 'Gutters', exact: true}).check();
  const optional = page.locator('#gutter-project');
  const toggle = optional.locator('summary');
  assert.ok(await toggle.isVisible());
  assert.equal(await optional.getAttribute('open'), null);
  await toggle.focus(); await toggle.press('Enter');
  assert.equal(await optional.getAttribute('open'), '');
  assert.equal(await optional.locator('#gutter-style option').count(), 4);
  await page.locator('#gutter-style').selectOption('seamless');
  await page.locator('#gutter-runs').fill('front 30 ft, back 25 ft');
  await page.locator('#gutter-turns').fill('0');
  await page.locator('#gutter-downspouts').fill('2');
  await page.locator('#gutter-height').selectOption('mixed');
  await page.locator('#address').fill('100 Synthetic Project Lane');
  await page.locator('#phone').fill('239-555-0100');
  await page.locator('#photos').setInputFiles({name: 'test.png', mimeType: 'image/png', buffer: photo});
  await page.locator('#photo-list li').first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', {name: /send to john/i}).click();
  await page.getByRole('heading', {name: 'Got it, John will reach out.'}).waitFor();
  assert.equal(sent.length, 1);
  assert.match(sent[0].intake.details, /Corners \/ turns: 0\nDownspouts: 2\nSection height: Mixed heights/);
  assert.equal(sent[0].intake.address, '100 Synthetic Project Lane');
  const id = sent[0].conversationId;
  const before = await (await fetch(origin + '/owner/api/conversations', {headers: ownerHeaders})).json();
  assert.deepEqual(before.conversations.map(item => item.id), [id]);
  assert.equal((await fetch(origin + '/owner/api/conversations/' + id)).status, 401);
  assert.match(await page.locator('#success-details').innerText(), /1 photo/);

  // Catalog failure must leave the request path usable without any guide answer.
  const fallback = await context.newPage();
  await fallback.route('**/pricing-catalog.json', route => route.abort());
  await fallback.goto(origin + '/estimate.html');
  await fallback.getByText(/estimate assistant is unavailable/).waitFor();
  assert.ok(await fallback.getByRole('button', {name: /send to john/i}).isEnabled());
  assert.ok(await fallback.locator('.reach-bar a[href^="tel:"]').isVisible());
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  await browser.close(); browser = null;
  await stopServer();
  app.close(); app = createApp(options);
  const response = await app.fetch(new Request(origin + '/owner/api/conversations/' + id, {headers: ownerHeaders}));
  assert.equal(response.status, 200);
  const view = await response.json();
  assert.ok(view.messages.some(item => item.body.includes('Approx. straight sections: front 30 ft, back 25 ft')));
  assert.equal(view.photos.length, 1);
  console.log('PASS: 390px mobile, keyboard-open optional details, no overflow, one durable request and private photo after reopen, and catalog fallback. No live requests.');
} finally {
  try { if (browser) await browser.close(); await stopServer(); }
  finally { app?.close(); await rm(scratch, {recursive: true, force: true}); }
}
