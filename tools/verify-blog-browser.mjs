// Run with Node 24+ and Playwright Chromium or set GUTTERS_CHROME_PATH to an installed Chromium browser.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createApp} from '../server/src/app.mjs';

const siteRoot = fileURLToPath(new URL('../site/', import.meta.url));
const slug = 'synthetic-check';
const title = 'Synthetic multimedia check';
const illustration = {
  type: 'image', url: 'https://wisdomscreen.pro/assets/photos/custom-screen-doors/coastal-breeze-approved.webp',
  alt: 'Synthetic approved illustration', caption: 'Synthetic image caption',
};
const video = {type: 'video', url: 'https://www.youtube.com/watch?v=Test_000-01', caption: 'Synthetic video caption'};
const embed = 'https://www.youtube-nocookie.com/embed/Test_000-01';

async function checkViewport(browser, origin, width) {
  const context = await browser.newContext({viewport: {width, height: 850}, serviceWorkers: 'block'});
  try {
    const external = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      external.push(url.href);
      if (url.href === embed) return route.fulfill({contentType: 'text/html', body: '<p>Local test player</p>'});
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

    await page.goto(origin + '/');
    const nav = page.getByRole('navigation', {name: 'Primary navigation'});
    const blog = nav.getByRole('link', {name: 'Blog', exact: true});
    if (!await blog.isVisible()) await page.getByRole('button', {name: /menu/i}).click();
    await blog.click();
    await page.getByRole('link', {name: title, exact: true}).click();
    await page.getByRole('heading', {name: title, exact: true}).waitFor();

    const image = page.getByRole('img', {name: illustration.alt});
    await image.scrollIntoViewIfNeeded();
    await image.evaluate(img => img.decode());
    assert.ok(await image.evaluate(img => img.naturalWidth > 0 && img.getBoundingClientRect().width <= innerWidth));
    await page.getByText(illustration.caption, {exact: true}).waitFor();
    await page.getByText(video.caption, {exact: true}).waitFor();
    assert.equal(await page.locator('iframe').count(), 0);
    assert.deepEqual(external, [], 'article must not initiate external requests before activation');
    assert.ok(await fits(), 'page overflows before activation');

    await page.getByRole('button', {name: /load video player/i}).click();
    await page.frameLocator('iframe').getByText('Local test player').waitFor();
    assert.deepEqual(external, [embed]);
    assert.ok(await fits(), 'page overflows with the player loaded');
    assert.equal(await page.getByRole('link', {name: /watch on youtube/i}).getAttribute('href'), video.url);
    await page.getByRole('link', {name: 'All posts', exact: true}).click();
    await page.getByRole('link', {name: title, exact: true}).waitFor();
    assert.deepEqual(errors, []);
    console.log(`Passed home, list, detail, image, and click-to-load player at ${width}px in Chromium ${browser.version()}.`);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({executablePath: process.env.GUTTERS_CHROME_PATH || undefined});
const ownerToken = randomBytes(32).toString('base64url');
let app, origin;
// Only read requests cross the browser's loopback listener. Owner fixtures use the app directly.
const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET') return res.writeHead(405).end();
  try {
    const response = await app.fetch(new Request(origin + req.url, {headers: req.headers}));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
});
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  app = createApp({dbPath: ':memory:', ownerToken, publicOrigin: origin, blogEnabled: true, siteRoot});
  async function owner(method, action, value) {
    const response = await app.fetch(new Request(origin + '/owner/api/blog/posts/' + slug + action, {
      method, body: JSON.stringify(value),
      headers: {Origin: origin, Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json'},
    }));
    assert.equal(response.status, 200);
    return response.json();
  }
  const post = {title, body: 'A synthetic article with a long word.\n\n' + 'longword'.repeat(22), media: [illustration, video]};
  const draft = await owner('PUT', '', {revision: 0, post});
  const publicPost = origin + '/blog/posts/' + slug;
  assert.equal((await fetch(publicPost)).status, 404);
  const published = await owner('POST', '/publish', {revision: draft.revision});
  for (const width of [320, 1280]) await checkViewport(browser, origin, width);
  await owner('POST', '/unpublish', {revision: published.revision});
  assert.equal((await fetch(publicPost)).status, 404);
  assert.deepEqual(await (await fetch(origin + '/blog/posts')).json(), {posts: []});
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  app?.close();
  await browser.close();
}
