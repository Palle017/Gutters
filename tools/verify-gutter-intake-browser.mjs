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
  async function previewSeamless(panel) {
    await panel.locator('#assistant-details summary').click();
    await panel.locator('#assistant-answer').selectOption('gutters');
    await panel.locator('#assistant-next').click();
    await panel.locator('input[name="assistant-answer"][value="one_story"]').check();
    await panel.locator('#assistant-next').click();
    await panel.locator('#assistant-answer').fill('55');
    await panel.locator('#assistant-next').click();
    await panel.locator('#assistant-answer').fill('2');
    await panel.locator('#assistant-next').click();
    await panel.locator('input[name="assistant-answer"][value="no"]').check();
    await panel.locator('#assistant-next').click();
    for (let i = 0; i < 3; i++) await panel.locator('#assistant-unknown').click();
  }
  const screenIds = [];
  for (const changedAfterPreview of [true, false]) {
    const panel = await context.newPage();
    const creates = [];
    panel.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/conversations') creates.push(request.postDataJSON());
    });
    await panel.goto(origin + '/estimate.html');
    await panel.locator('#phone').fill('239-555-0111');
    await panel.locator('#address').fill('200 Synthetic Test Lane');
    await panel.locator('#details').locator('xpath=ancestor::details[1]/summary').click();
    await panel.locator('#details').fill('Keep this handwritten note.');
    await panel.locator('#photos').setInputFiles({name: 'test.png', mimeType: 'image/png', buffer: photo});
    await panel.locator('#photo-list li').first().waitFor();
    const choose = name => panel.getByRole('radio', {name, exact: true}).check();
    if (changedAfterPreview) {
      await choose('Gutters');
      await panel.locator('#gutter-project summary').click();
      await panel.locator('#gutter-runs').fill('Front 30 ft');
    } else {
      await choose('Screens');
    }
    await previewSeamless(panel);
    if (changedAfterPreview) {
      assert.match(await panel.locator('#assistant-total').innerText(), /\$750\.00/);
      for (const style of ['sectional', 'custom']) {
        await panel.locator('#gutter-style').selectOption(style);
        assert.doesNotMatch(await panel.locator('#assistant-total').innerText(), /\$/);
      }
      await panel.locator('#gutter-style').selectOption('seamless');
      await choose('Screens');
      await choose('Gutters');
      assert.equal(await panel.locator('#gutter-runs').inputValue(), 'Front 30 ft');
      assert.match(await panel.locator('#assistant-total').innerText(), /\$750\.00/);
      await choose('Screens');
    }
    assert.match(await panel.locator('#assistant-category-note').innerText(), /set to Screens/);
    assert.equal(await panel.locator('#assistant-summary').inputValue(), '');
    assert.equal(await panel.locator('#gutterLength').inputValue(), '');
    assert.equal(await panel.locator('#details').inputValue(), 'Keep this handwritten note.');
    assert.equal(await panel.locator('#address').inputValue(), '200 Synthetic Test Lane');
    assert.equal(await panel.locator('#photo-list li').count(), 1);
    await panel.locator('#submit-request').click();
    await panel.locator('#request-success').waitFor();
    assert.equal(creates.length, 1);
    assert.equal(creates[0].intake.details, 'Job type: Screens\n\nAdditional customer notes:\nKeep this handwritten note.');
    assert.equal(creates[0].intake.gutterLength, undefined);
    screenIds.push(creates[0].conversationId);
    await panel.close();
  }

  const budget = await context.newPage();
  const budgetCreates = [];
  budget.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/conversations') budgetCreates.push(request.postDataJSON());
  });
  await budget.goto(origin + '/estimate.html');
  await budget.locator('#phone').fill('239-555-0112');
  await budget.getByRole('radio', {name: 'Gutters', exact: true}).check();
  await budget.locator('#gutter-project summary').click();
  await budget.locator('#gutter-runs').fill('55 ft');
  await budget.locator('#photos').setInputFiles({name: 'test.png', mimeType: 'image/png', buffer: photo});
  await budget.locator('#photo-list li').first().waitFor();
  const notes = budget.locator('#details');
  const noteToggle = notes.locator('xpath=ancestor::details[1]/summary');
  await noteToggle.click();
  await notes.fill('X'.repeat(4000));
  await noteToggle.click();
  await budget.locator('#submit-request').click();
  await budget.getByText(/Nothing was sent.*characters over the limit/).waitFor();
  assert.equal(budgetCreates.length, 0);
  assert.equal((await notes.inputValue()).length, 4000);
  assert.ok(await notes.evaluate(element => document.activeElement === element));
  assert.equal(await budget.locator('#gutter-runs').inputValue(), '55 ft');
  assert.equal(await budget.locator('#photo-list li').count(), 1);
  const excess = Number((await budget.locator('#request-status').innerText()).match(/(\d+) characters over/)[1]);
  await notes.fill('X'.repeat(4000 - excess));
  await budget.locator('#submit-request').click();
  await budget.locator('#request-success').waitFor();
  assert.equal(budgetCreates.length, 1);
  assert.equal(budgetCreates[0].intake.details.length, 4000);
  assert.match(budgetCreates[0].intake.details, /Approx\. straight sections: 55 ft/);
  assert.doesNotMatch(budgetCreates[0].intake.details, /Corners \/ turns|Downspouts|Section height/);

  // Optional in a disposable tree combining the owner queue branch with this PR.
  if (process.env.GUTTERS_VERIFY_OWNER_QUEUE === 'true') {
    const queue = await (await fetch(origin + '/owner/api/conversations', {headers: ownerHeaders})).json();
    const owner = await context.newPage();
    await owner.goto(origin + '/owner');
    await owner.locator('#owner-key').fill(ownerToken);
    await owner.getByRole('button', {name: 'Open inbox'}).click();
    await owner.locator('#list button').first().waitFor();
    for (const screenId of screenIds) {
      assert.equal(queue.conversations.find(item => item.id === screenId)?.category, 'Screens');
      assert.match(await owner.locator('#list button[data-id="' + screenId + '"]').innerText(), /Screens/);
    }
    assert.equal(queue.conversations.find(item => item.id === budgetCreates[0].conversationId)?.category, 'Gutters');
    await owner.locator('#filter-gutters').click();
    for (const screenId of screenIds) assert.equal(await owner.locator('#list button[data-id="' + screenId + '"]').count(), 0);
    assert.ok(await owner.locator('#list button[data-id="' + budgetCreates[0].conversationId + '"]').isVisible());
    await owner.close();
    console.log('PASS: exact synthetic requests are labeled Screens versus Gutters in the owner inbox; the Gutters filter excludes both mismatches.');
  }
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
  console.log('PASS: 390px mobile, keyboard-open optional details, no overflow, durable request and private photo, both guide mismatch orderings, exact details limit recovery, and catalog fallback. No live requests.');
} finally {
  try { if (browser) await browser.close(); await stopServer(); }
  finally { app?.close(); await rm(scratch, {recursive: true, force: true}); }
}
