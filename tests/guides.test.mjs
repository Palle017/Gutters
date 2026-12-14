import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

const site = new URL('../site/', import.meta.url);
const guides = {
  'guide-choose-the-right-screen.html': ['screen-types.html', 'window-screens.html', 'guide-pool-cage-restoration-what-to-expect.html'],
  'guide-pool-cage-restoration-what-to-expect.html': ['pool-cage-restoration.html', 'aluminum-cage-painting.html', 'guide-stainless-steel-screws.html', 'guide-choose-the-right-screen.html'],
  'guide-stainless-steel-screws.html': ['pool-cage-restoration.html', 'window-screens.html'],
  'guide-window-screens-repair-or-replace.html': ['window-screens.html', 'guide-stainless-steel-screws.html', 'guide-choose-the-right-screen.html'],
  'guide-storm-shutter-care.html': ['storm-shutter-repair.html']
};
const load = async name => new JSDOM(await readFile(new URL(name, site), 'utf8')).window.document;
const unconfirmed = /\$\s?\d|warrant|guarantee|industry.leading|microbial|mildew.proof|discount|free door|door kit|veteran|senior|credit card|8\s?(am)?\s?[–-]\s?6|foundation|grading|30,?000|40.?(ft|feet|foot)|licen[cs]e number/i;

test('the guides hub lists every guide and the gutter advice page', async () => {
  const doc = await load('guides.html');
  const main = doc.querySelector('main');
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.querySelector('link[rel="canonical"]').href, 'https://wisdomscreen.pro/guides.html');
  for (const name of [...Object.keys(guides), 'gutter-advice.html']) assert.ok(main.querySelector('a[href="' + name + '"]'), name);
  assert.ok(main.querySelector('a[href="estimate.html"]'));
  assert.doesNotMatch(main.textContent, unconfirmed);
});

test('each guide has metadata, matching service links and only confirmed claims', async () => {
  for (const [name, links] of Object.entries(guides)) {
    const doc = await load(name);
    const main = doc.querySelector('main');
    const url = 'https://wisdomscreen.pro/' + name;
    assert.equal(doc.querySelectorAll('h1').length, 1, name);
    assert.equal(doc.querySelector('link[rel="canonical"]').href, url);
    assert.equal(doc.querySelector('meta[property="og:url"]').content, url);
    assert.ok(doc.title.length > 20 && doc.title.endsWith('Everything Screen and Gutters'), name + ' title');
    assert.ok(doc.querySelector('meta[name="description"]').content.length > 60, name + ' description');
    assert.ok(main.querySelector('a[href="guides.html"], .eyebrow'), name);
    assert.ok(doc.querySelector('#nav a[href="guides.html"]'), name + ' nav');
    assert.ok(doc.querySelector('a[href="tel:+12393553686"]'));
    assert.ok(doc.querySelector('a[href="estimate.html"]'));
    for (const href of links) assert.ok(main.querySelector('a[href="' + href + '"]'), name + ' links ' + href);
    assert.ok(main.querySelector('a[href="guides.html"]'), name + ' links back to the hub');
    assert.doesNotMatch(main.textContent, unconfirmed, name);
  }
});

test('the guides keep to what John said', async () => {
  const text = async name => (await load(name)).querySelector('main').textContent.replace(/\s+/g, ' ');
  const restoration = await load('guide-pool-cage-restoration-what-to-expect.html');
  const steps = [...restoration.querySelectorAll('.process-steps li strong')].map(node => node.textContent);
  assert.deepEqual(steps, ['Take out all the screen', 'Clear bushes near the cage', 'Replace all screws', 'Pressure wash', 'Protect the surrounding areas', 'Paint with Tough Trim aluminum paint', 'Re-screen the following day']);
  assert.match(await text('guide-choose-the-right-screen.html'), /standard screen when budget matters/i);
  assert.match(await text('guide-choose-the-right-screen.html'), /no-see-um screen.*smaller bugs/i);
  assert.match(await text('guide-choose-the-right-screen.html'), /Ultra Screen.*mildew resistance built into it/i);
  assert.match(await text('guide-stainless-steel-screws.html'), /old standard metal screws.*410 stainless steel screws.*help prevent rusting/i);
  assert.match(await text('guide-window-screens-repair-or-replace.html'), /open the windows when you want without mosquitoes and bugs/i);
  assert.match(await text('guide-storm-shutter-care.html'), /cloth roll-down shutters and roll-down security shutters/i);
  assert.match(await text('guide-storm-shutter-care.html'), /June 1 through November 30/);
});

test('hub is in every shared nav and footer, the homepage, the service pages and the sitemap', async () => {
  let navs = 0;
  for (const name of (await readdir(site)).filter(file => file.endsWith('.html'))) {
    const doc = await load(name);
    const nav = doc.querySelector('#nav');
    if (!nav || ['customer.html'].includes(name)) continue;
    navs += 1;
    assert.ok(nav.querySelector('a[href="guides.html"]'), name + ' nav');
    const footer = doc.querySelector('footer.site-foot nav[aria-label="Footer"]');
    if (footer) assert.ok(footer.querySelector('a[href="guides.html"]'), name + ' footer');
  }
  assert.ok(navs >= 20);
  const home = await load('index.html');
  assert.ok(home.querySelector('#guides a[href="guides.html"]'));
  assert.equal(home.querySelector('#nav a[href="gutter-guy.html"]'), null);
  for (const [service, guide] of [['screen-types.html', 'guide-choose-the-right-screen.html'], ['window-screens.html', 'guide-window-screens-repair-or-replace.html'], ['pool-cage-restoration.html', 'guide-pool-cage-restoration-what-to-expect.html'], ['aluminum-cage-painting.html', 'guide-stainless-steel-screws.html'], ['storm-shutter-repair.html', 'guide-storm-shutter-care.html']]) {
    assert.ok((await load(service)).querySelector('main a[href="' + guide + '"]'), service);
  }
  const sitemap = await readFile(new URL('sitemap.xml', site), 'utf8');
  for (const name of ['guides.html', ...Object.keys(guides)]) assert.ok(sitemap.includes('https://wisdomscreen.pro/' + name), name);
});
