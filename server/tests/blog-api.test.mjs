import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../src/app.mjs';

const apiOrigin = 'https://api.example.invalid';
const website = 'https://website.example.invalid';
const ownerPost = '/owner/api/blog/posts/synthetic-update';
const publicPost = '/blog/posts/synthetic-update';
const article = {title: 'Synthetic update', body: 'Synthetic article text.', media: []};
const token = () => randomBytes(32).toString('base64url');

function setup(t, options = {blogEnabled: true}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gutters-blog-api-'));
  const ownerToken = token();
  const {leadFilename = 'gutters.sqlite3', ...appOptions} = options;
  const config = {
    dbPath: path.join(dir, leadFilename),
    ownerToken, publicOrigin: apiOrigin, allowedOrigins: [website],
    now: () => Date.UTC(2026, 11, 6), ...appOptions,
  };
  let app = createApp(config);
  t.after(() => {
    app.close();
    rmSync(dir, {recursive: true, force: true});
  });
  async function request(route, {method = 'GET', origin = website, auth, json, mediaType} = {}) {
    const headers = new Headers();
    if (origin) headers.set('Origin', origin);
    if (auth) headers.set('Authorization', 'Bearer ' + auth);
    if (json !== undefined) headers.set('Content-Type', mediaType || 'application/json');
    const response = await app.fetch(new Request(apiOrigin + route, {
      method, headers, body: json === undefined ? undefined : JSON.stringify(json),
    }));
    return {status: response.status, headers: response.headers, data: await response.json()};
  }
  function owner(route, options) {
    return request(route, {auth: ownerToken, origin: apiOrigin, ...options});
  }
  return {
    request, owner, ownerToken,
    save: (revision, post = article) => owner(ownerPost, {method: 'PUT', json: {revision, post}}),
    change: (action, revision) => owner(ownerPost + '/' + action, {method: 'POST', json: {revision}}),
    reopen: () => { app.close(); app = createApp(config); },
  };
}

test('public readers see only an explicitly published snapshot across restarts and edits', async t => {
  const x = setup(t);
  const saved = await x.save(0);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.publishedAt, null);
  x.reopen();
  assert.deepEqual((await x.save(0)).data, saved.data);
  assert.deepEqual((await x.owner(ownerPost)).data, saved.data);
  const missing = await x.request('/blog/posts/missing-article');
  const hidden = await x.request(publicPost);
  assert.equal(hidden.status, 404);
  assert.deepEqual(hidden.data, missing.data);
  assert.deepEqual((await x.request('/blog/posts')).data.posts, []);

  const first = await x.change('publish', saved.data.revision);
  assert.equal(first.status, 200);
  x.reopen();
  assert.deepEqual((await x.change('publish', saved.data.revision)).data, first.data);
  const summary = {slug: 'synthetic-update', title: article.title, publishedAt: first.data.publishedAt};
  const listing = await x.request('/blog/posts');
  assert.equal(listing.status, 200);
  assert.equal(listing.headers.get('Access-Control-Allow-Origin'), website);
  assert.deepEqual(listing.data.posts, [summary]);
  const published = await x.request(publicPost);
  assert.equal(published.status, 200);
  assert.deepEqual(published.data, {...summary, body: article.body, media: []});

  const edited = await x.save(first.data.revision, {...article, title: 'Pending edit', body: 'Draft only.'});
  assert.equal(edited.status, 200);
  assert.deepEqual((await x.request(publicPost)).data, published.data);
  assert.deepEqual((await x.request('/blog/posts')).data.posts, [summary]);
  assert.equal((await x.change('publish', first.data.revision)).status, 409);
  const replacement = await x.change('publish', edited.data.revision);
  assert.equal(replacement.status, 200);
  assert.equal((await x.request(publicPost)).data.body, 'Draft only.');

  const withdrawn = await x.change('unpublish', replacement.data.revision);
  assert.equal(withdrawn.status, 200);
  assert.equal((await x.change('publish', edited.data.revision)).status, 409);
  x.reopen();
  assert.equal((await x.request(publicPost)).status, 404);
  assert.deepEqual((await x.request('/blog/posts')).data.posts, []);
  assert.equal((await x.owner(ownerPost)).data.body, 'Draft only.');
});

test('only same-origin authenticated owner requests can save, publish or withdraw', async t => {
  const x = setup(t);
  const saved = await x.save(0);
  assert.equal(saved.status, 200);
  const guest = token();
  for (const [route, method, json] of [
    [ownerPost, 'GET', undefined],
    [ownerPost, 'PUT', {revision: saved.data.revision, post: article}],
    [ownerPost + '/publish', 'POST', {revision: saved.data.revision}],
    [ownerPost + '/unpublish', 'POST', {revision: saved.data.revision}],
  ]) {
    for (const auth of [undefined, guest]) {
      assert.equal((await x.request(route, {method, json, origin: apiOrigin, auth})).status, 401);
    }
    assert.equal((await x.request(route, {method, json, origin: website, auth: x.ownerToken})).status, 403);
    if (method !== 'GET') {
      assert.equal((await x.request(route, {method, json, origin: null, auth: x.ownerToken})).status, 403);
    }
  }
  assert.equal((await x.owner(ownerPost)).headers.get('Cache-Control'), 'no-store');
  assert.equal((await x.request('/blog/posts', {origin: 'https://other.example.invalid'})).headers.has('Access-Control-Allow-Origin'), false);
  assert.equal((await x.request(publicPost, {method: 'PUT', json: {revision: 0, post: article}})).status, 405);
  assert.deepEqual((await x.request('/blog/posts')).data.posts, []);
});

test('rejects unsupported media, upload bodies and oversized requests before saving', async t => {
  const x = setup(t);
  const invalidMedia = {type: 'image', url: 'https://unapproved.example.invalid/fixture.png', alt: 'Fixture', caption: 'Fixture'};
  assert.equal((await x.save(0, {...article, media: [invalidMedia]})).status, 400);
  assert.equal((await x.save(0, {...article, body: 'a'.repeat(25000)})).status, 413);
  const result = await x.owner(ownerPost, {method: 'PUT', mediaType: 'application/octet-stream', json: 'synthetic file bytes'});
  assert.equal(result.status, 415);
  assert.equal((await x.owner(ownerPost)).status, 404);
});

test('blog is disabled by default and existing health continues to respond', async t => {
  const x = setup(t, {});
  assert.equal((await x.request('/blog/posts')).status, 404);
  assert.equal((await x.save(0)).status, 404);
  assert.equal((await x.request('/healthz')).data.service, 'gutters-messaging');
});

test('a conflicting database filename fails closed for blog and leaves intake available', async t => {
  const x = setup(t, {blogEnabled: true, leadFilename: 'blog.sqlite3'});
  assert.equal((await x.request('/blog/posts')).status, 503);
  assert.equal((await x.save(0)).status, 503);
  const lead = {
    schemaVersion: 2, conversationId: randomUUID(), operationId: randomUUID(), accessToken: token(),
    intake: {phone: '2395550104'}, answers: [{field: 'phone', state: 'provided', answer: '2395550104'}],
  };
  assert.equal((await x.request('/conversations', {method: 'POST', json: lead})).status, 201);
  assert.equal((await x.owner('/owner/api/metrics')).data.windows.last7Days.totals.newRequests, 1);
});

test('synthetic lead receipt, private conversation and counts stay independent of publication', async t => {
  const x = setup(t);
  const intake = {name: 'Synthetic private intake', phone: '2395550104'};
  const lead = {
    schemaVersion: 2, conversationId: randomUUID(), operationId: randomUUID(), accessToken: token(), intake,
    answers: Object.entries(intake).map(([field, answer]) => ({field, state: 'provided', answer})),
  };
  const submitted = await x.request('/conversations', {method: 'POST', json: lead});
  assert.equal(submitted.status, 201);
  const metrics = await x.owner('/owner/api/metrics');
  assert.equal(metrics.status, 200);
  assert.equal(metrics.data.windows.last7Days.totals.newRequests, 1);
  const draft = await x.save(0);
  assert.equal((await x.request(ownerPost, {auth: lead.accessToken, origin: apiOrigin})).status, 401);
  assert.equal((await x.change('publish', draft.data.revision)).status, 200);
  x.reopen();

  assert.deepEqual((await x.owner('/owner/api/metrics')).data, metrics.data);
  const replay = await x.request('/conversations', {method: 'POST', json: lead});
  assert.equal(replay.status, 201);
  assert.deepEqual(replay.data.receipt, submitted.data.receipt);
  const conversation = await x.request('/conversations/' + lead.conversationId, {auth: lead.accessToken});
  assert.equal(conversation.status, 200);
  assert.equal(conversation.data.conversation.repair.name, intake.name);
  const publicData = JSON.stringify([(await x.request('/blog/posts')).data, (await x.request(publicPost)).data]);
  for (const privateValue of [...Object.values(intake), lead.accessToken, lead.conversationId, x.ownerToken]) {
    assert.equal(publicData.includes(privateValue), false);
  }
});
