import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

const site = new URL('../site/', import.meta.url);
const load = async name => new JSDOM(await readFile(new URL(name, site), 'utf8')).window.document;
const services = ['services.html', 'gutters.html', 'screens.html', 'screen-types.html', 'window-screens.html', 'aluminum-cage-painting.html', 'pool-cage-restoration.html', 'storm-shutter-repair.html'];

test('every public menu has one Services dropdown, one top-level Homeowner Tips item, and no separate Blog or Guides item', async () => {
  let count = 0;
  for (const name of (await readdir(site)).filter(file => file.endsWith('.html'))) {
    const doc = await load(name);
    const nav = doc.querySelector('#nav');
    if (!nav) continue;
    count += 1;
    const groups = nav.querySelectorAll('details.nav-services');
    assert.equal(groups.length, 1, name + ' has one Services group');
    const summary = groups[0].querySelector('summary');
    assert.match(summary.textContent, /Services/, name);
    assert.deepEqual([...groups[0].querySelectorAll('.nav-services-menu a')].map(a => a.getAttribute('href')), services, name + ' services list');
    const tips = [...nav.querySelectorAll('a.nav-tips')];
    assert.equal(tips.length, 1, name + ' has one Homeowner Tips item');
    assert.equal(tips[0].getAttribute('href'), 'guides.html');
    assert.equal(tips[0].textContent.trim(), 'Homeowner Tips');
    assert.equal(tips[0].closest('details'), null, name + ' keeps Homeowner Tips outside any group');
    assert.equal(nav.querySelector('a[href="blog.html"]'), null, name + ' menu has no separate Blog item');
    for (const label of ['Guides', 'Blog']) assert.ok(![...nav.querySelectorAll('a')].some(a => a.textContent.trim() === label), name + ' menu label ' + label);
    for (const href of ['index.html', 'projects.html', 'offers.html', 'review.html', 'service-area.html', 'why-john.html', 'estimate.html']) assert.ok(nav.querySelector(':scope > a[href="' + href + '"]'), name + ' top-level ' + href);
    assert.ok(nav.querySelector('.header-reach a[href^="tel:"]') && nav.querySelector('.header-reach a[href^="sms:"]'), name + ' call and text');
    for (const href of ['gutter-guy.html', 'review-card.html']) assert.equal(nav.querySelector('a[href="' + href + '"]'), null, name);
    const top = [...nav.children].map(node => node.matches('details') ? 'services' : node.getAttribute('href'));
    assert.ok(top.indexOf('services') < top.indexOf('guides.html'), name + ' order');
  }
  assert.ok(count >= 30, 'checked ' + count);
});

test('the current page is marked in the menu, including inside the Services group', async () => {
  assert.equal((await load('index.html')).querySelector('#nav > a[href="index.html"]').getAttribute('aria-current'), 'page');
  assert.equal((await load('guides.html')).querySelector('#nav a.nav-tips').getAttribute('aria-current'), 'page');
  assert.equal((await load('blog.html')).querySelector('#nav a.nav-tips').getAttribute('aria-current'), 'location');
  for (const name of ['gutters.html', 'screen-types.html', 'storm-shutter-repair.html', 'pool-cage-restoration.html']) {
    const doc = await load(name);
    assert.equal(doc.querySelector('#nav .nav-services-menu a[href="' + name + '"]').getAttribute('aria-current'), 'page', name);
    assert.ok(doc.querySelector('#nav details.nav-services.is-current'), name + ' highlights Services');
  }
});

test('every footer lists the services, Shutter repair, Homeowner Tips and the blog', async () => {
  let count = 0;
  for (const name of (await readdir(site)).filter(file => file.endsWith('.html'))) {
    const footer = (await load(name)).querySelector('footer.site-foot nav[aria-label="Footer"]');
    if (!footer) continue;
    count += 1;
    for (const href of [...services, 'about.html', 'why-john.html', 'service-area.html', 'review.html', 'guides.html', 'blog.html', 'contact.html']) assert.ok(footer.querySelector('a[href="' + href + '"]'), name + ' footer ' + href);
    assert.equal(footer.querySelector('a[href="guides.html"]').textContent.trim(), 'Homeowner Tips');
    for (const href of ['gutter-guy.html', 'review-card.html']) assert.equal(footer.querySelector('a[href="' + href + '"]'), null, name);
  }
  assert.ok(count >= 25, 'footers ' + count);
});

test('the guides hub links to the blog and the dropdown styles and script exist', async () => {
  const hub = await load('guides.html');
  assert.ok(hub.querySelector('#latest-blog a[href="blog.html"]'));
  assert.match(hub.querySelector('#latest-blog').textContent, /Latest from the blog/i);
  const blog = await load('blog.html');
  assert.ok(blog.querySelector('#blog-content'), 'blog page still has its post container');
  const css = await readFile(new URL('css/americana.css', site), 'utf8');
  assert.match(css, /details\.nav-services/);
  assert.match(css, /a\.nav-tips/);
  const js = await readFile(new URL('js/main.js', site), 'utf8');
  assert.match(js, /details\.nav-services/);
  assert.match(js, /Escape/);
});
