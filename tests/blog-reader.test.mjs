import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {JSDOM} from 'jsdom';

const site = new URL('../site/', import.meta.url);
const [html, script] = await Promise.all([
  readFile(new URL('blog.html', site), 'utf8'),
  readFile(new URL('js/blog.js', site), 'utf8'),
]);
const website = 'https://wisdomscreen.pro';
const api = 'https://serv2-linux.tail68bd87.ts.net:8443';
const summary = {slug: 'synthetic-post', title: 'Synthetic post', publishedAt: '2026-01-10T12:00:00.000Z'};
const photo = '/assets/photos/custom-screen-doors/coastal-breeze-approved.webp';
const video = 'https://www.youtube.com/watch?v=Test_000-01';

function render(t, query, response, origin = website) {
  const dom = new JSDOM(html, {url: origin + '/blog.html' + query, runScripts: 'outside-only'});
  const {window} = dom;
  t.after(() => window.close());
  const requests = [];
  window.AbortSignal = AbortSignal;
  window.fetch = async (input, options = {}) => {
    requests.push({url: new URL(input, origin).href, options});
    return response;
  };
  window.eval(script);
  return {doc: window.document, requests};
}

async function eventually(check) {
  for (let i = 0; i < 100; i++) {
    const result = check();
    if (result) return result;
    await wait(5);
  }
  assert.fail('Reader did not reach the expected state');
}

test('public list links to the article and carries the opaque pagination cursor', async t => {
  const nextCursor = summary.publishedAt + '|' + summary.slug;
  const {doc, requests} = render(t, '', Response.json({posts: [summary], nextCursor}));
  const article = await eventually(() => [...doc.links].find(a => a.textContent === summary.title));
  assert.equal(article.href, website + '/blog.html?post=' + summary.slug);
  const older = [...doc.links].find(a => a.textContent.includes('Older posts'));
  assert.equal(new URL(older.href).searchParams.get('cursor'), nextCursor);
  const {requests: nextRequests, doc: emptyPage} = render(t, new URL(older.href).search, Response.json({posts: []}));
  await eventually(() => /No posts have been published/i.test(emptyPage.body.textContent));
  assert.equal(new URL(nextRequests[0].url).searchParams.get('cursor'), nextCursor);
  assert.equal(requests[0].url, api + '/blog/posts');
  assert.equal(requests[0].options.credentials, 'omit');
});

test('article renders text, accessible approved images, and a trusted video action', async t => {
  const detail = {...summary, body: 'Synthetic first paragraph.\n\nSynthetic second paragraph.', media: [
    {type: 'image', url: website + photo, alt: 'Synthetic illustration', caption: 'Synthetic image caption'},
    {type: 'video', url: video, caption: 'Synthetic video caption'},
  ]};
  const {doc, requests} = render(t, '?post=' + summary.slug, Response.json(detail), 'http://127.0.0.1:12345');
  await eventually(() => doc.querySelector('h1').textContent === summary.title);
  assert.match(doc.querySelector('#blog-content').textContent, /Synthetic second paragraph/);
  const image = doc.querySelector('#blog-content img');
  assert.equal(new URL(image.src).pathname, photo);
  assert.equal(image.alt, detail.media[0].alt);
  assert.ok(image.closest('figure').textContent.includes(detail.media[0].caption));
  assert.match(doc.querySelector('#blog-content').textContent, /Synthetic video caption/);
  assert.ok([...doc.links].some(a => a.href === video));
  assert.equal(doc.querySelector('iframe'), null, 'no external player loads automatically');
  const loadPlayer = [...doc.querySelectorAll('button')].find(button => /load video player/i.test(
    button.getAttribute('aria-label') || button.textContent,
  ));
  assert.ok(loadPlayer);
  loadPlayer.click();
  const frame = doc.querySelector('#blog-content iframe');
  assert.equal(frame.src, 'https://www.youtube-nocookie.com/embed/Test_000-01');
  assert.ok(frame.title);
  assert.ok(frame.hasAttribute('sandbox'));
  assert.equal(requests[0].url, 'http://127.0.0.1:12345/blog/posts/' + summary.slug);
  assert.equal(requests[0].options.credentials, 'omit');
});

test('unavailable posts, invalid slugs and a failed list do not expose response text', async t => {
  for (const [query, response, message] of [
    ['?post=synthetic-draft', new Response('synthetic internal detail', {status: 404}), /post is unavailable/i],
    ['', new Response('synthetic internal detail', {status: 503}), /could not be loaded/i],
    ['?post=Uppercase', Response.json({posts: []}), /unavailable|invalid/i],
  ]) {
    const {doc, requests} = render(t, query, response);
    await eventually(() => message.test(doc.querySelector('#blog-status').textContent));
    assert.doesNotMatch(doc.body.textContent, /synthetic internal detail/);
    if (query.includes('Uppercase')) assert.equal(requests.length, 0);
  }
});

test('an unapproved media URL in an inconsistent API response cannot create an external resource', async t => {
  const detail = {...summary, body: 'Synthetic body', media: [
    {type: 'image', url: 'https://media.example.invalid/photo.jpeg', alt: 'Synthetic image', caption: 'Synthetic caption'},
    {type: 'video', url: 'https://media.example.invalid/movie', caption: 'Synthetic movie'},
  ]};
  const {doc, requests} = render(t, '?post=' + summary.slug, Response.json(detail));
  await eventually(() => doc.querySelector('h1').textContent === summary.title ||
    /could not be loaded|unavailable/i.test(doc.querySelector('#blog-status').textContent));
  assert.equal(requests.length, 1);
  assert.equal(doc.querySelector('[src*="media.example.invalid"], [href*="media.example.invalid"]'), null);
});

test('plain and campaign-tagged article links load the same article without forwarding tags', async t => {
  for (const query of [
    '?post=synthetic-post',
    '?post=synthetic-post&utm_source=newsletter&utm_medium=email',
    '?post=synthetic-post&gclid=sample-click',
    '?utm_campaign=spring&post=synthetic-post&gclid=sample-click',
  ]) {
    const detail = {...summary, body: 'Synthetic article.', media: []};
    const {doc, requests} = render(t, query, Response.json(detail));
    await eventually(() => doc.querySelector('h1').textContent === summary.title);
    assert.deepEqual(requests.map(request => request.url), [api + '/blog/posts/' + summary.slug]);
    assert.equal(doc.querySelector('link[rel="canonical"]').href, website + '/blog.html?post=' + summary.slug);
  }
});

test('the list, pagination request, and retry link omit campaign fields', async t => {
  const {doc, requests} = render(t, '?utm_source=newsletter&gclid=sample', Response.json({posts: []}));
  await eventually(() => doc.querySelector('#blog-status').textContent.includes('No posts'));
  assert.equal(doc.querySelector('#all-posts').hidden, true);
  assert.equal(requests[0].url, api + '/blog/posts');

  const query = '?cursor=' + encodeURIComponent(summary.publishedAt + '|' + summary.slug);
  const failed = render(t, query + '&utm_content=sample', new Response('', {status: 503}));
  const retry = await eventually(() => [...failed.doc.links].find(a => a.textContent === 'Try again'));
  assert.equal(failed.requests[0].url, api + '/blog/posts' + query);
  assert.equal(retry.href, website + '/blog.html' + query);
});

test('campaign fields preserve strict route validation', async t => {
  for (const route of [
    'post=synthetic-post&post=synthetic-post', 'cursor=one&cursor=two',
    'post=synthetic-post&cursor=one', 'post=Uppercase', 'post=bad%2Fslug',
    'post=%73ynthetic-post', 'post=synthetic-post&unknown=1', 'post=synthetic-post&utm_unknown=one',
    'utm_campaign=one&?post=synthetic-post',
  ]) {
    const {doc, requests} = render(t, '?' + route + '&utm_source=sample', Response.json({posts: []}));
    await eventually(() => doc.querySelector('#blog-status').textContent === 'This blog link is unavailable.');
    assert.equal(requests.length, 0, route);
  }
});
