import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/app.mjs';
import {createHTTPServer} from '../src/server.mjs';

const script = fileURLToPath(new URL('../blog-owner.mjs', import.meta.url));
const token = randomBytes(32).toString('base64url');

function cli(origin, ...args) {
  return new Promise(resolve => execFile(process.execPath, [script, ...args], {
    windowsHide: true, timeout: 10000,
    env: {...process.env, GUTTERS_PUBLIC_ORIGIN: origin, GUTTERS_OWNER_TOKEN: token},
  }, (error, stdout, stderr) => resolve({code: error?.code ?? 0, stdout, stderr})));
}

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('owner CLI creates, reads, publishes and withdraws the acknowledged revision', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'blog-owner-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const file = join(folder, 'post.json'), slug = 'synthetic-cli-test';
  const post = {title: 'Synthetic title', body: 'Synthetic private draft', media: []};
  await writeFile(file, JSON.stringify(post));
  // Capture the ephemeral listener address before constructing the real app
  // with its matching origin policy.
  const transport = createServer();
  const origin = await listen(t, transport);
  const app = createApp({dbPath: ':memory:', ownerToken: token, publicOrigin: origin, blogEnabled: true});
  t.after(() => app.close());
  const http = createHTTPServer(app, {publicOrigin: origin});
  transport.on('request', http.listeners('request')[0]);
  const saved = await cli(origin, 'save', slug, '0', file);
  assert.equal(saved.code, 0, saved.stderr);
  assert.deepEqual(JSON.parse(saved.stdout), {slug, revision: 1, publishedRevision: null, publishedAt: null});
  const read = await cli(origin, 'get', slug);
  assert.equal(JSON.parse(read.stdout).body, post.body);
  const published = await cli(origin, 'publish', slug, '1');
  assert.equal(JSON.parse(published.stdout).publishedRevision, 1);
  const stale = await cli(origin, 'unpublish', slug, '1');
  assert.equal(stale.code, 1);
  assert.match(stale.stderr, /409/);
  const withdrawn = await cli(origin, 'unpublish', slug, '2');
  assert.equal(JSON.parse(withdrawn.stdout).publishedAt, null);
  assert.equal(withdrawn.stdout.includes(token), false);
});

test('owner CLI rejects an external origin and does not follow redirects', async t => {
  let requests = 0;
  const stub = createServer((req, res) => {
    requests++;
    res.writeHead(302, {Location: '/unexpected'}).end();
  });
  const origin = await listen(t, stub);
  const redirected = await cli(origin, 'get', 'synthetic');
  assert.equal(redirected.code, 1);
  assert.equal(requests, 1);
  const rejected = await cli('https://unrelated.invalid', 'get', 'synthetic');
  assert.equal(rejected.code, 1);
  assert.match(rejected.stderr, /configured API origin/);
  assert.equal(rejected.stderr.includes(token), false);
});
