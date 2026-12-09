import {readFile, stat} from 'node:fs/promises';
import {isBlogSlug, validateBlogPost} from './src/blog-content.mjs';
import {CAPABILITY} from './src/protocol.mjs';
import service from './deploy/public-service.json' with {type: 'json'};

class CommandError extends Error {}
const usage = 'Usage: node server/blog-owner.mjs get SLUG | save SLUG REVISION FILE.json | publish SLUG REVISION | unpublish SLUG REVISION';

async function run() {
  const args = process.argv.slice(2);
  const [action, slug, version, file] = args;
  const count = {get: 2, save: 4, publish: 3, unpublish: 3};
  if (!Object.hasOwn(count, action) || args.length !== count[action] || !isBlogSlug(slug)) {
    throw new CommandError(usage);
  }
  const origin = process.env.GUTTERS_PUBLIC_ORIGIN;
  const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin)?.[1];
  if (origin !== service.apiOrigin && !(port && Number(port) <= 65535)) {
    throw new CommandError('Set GUTTERS_PUBLIC_ORIGIN to the configured API origin or http://127.0.0.1:PORT.');
  }
  const token = process.env.GUTTERS_OWNER_TOKEN;
  if (!token || !CAPABILITY.test(token)) throw new CommandError('Set a valid GUTTERS_OWNER_TOKEN in the environment.');

  const headers = {Authorization: 'Bearer ' + token, Origin: origin};
  let endpoint = origin + '/owner/api/blog/posts/' + slug;
  let method = 'GET', body;
  if (action !== 'get') {
    const revision = Number(version);
    if (!/^(0|[1-9][0-9]*)$/.test(version) || !Number.isSafeInteger(revision) || (action !== 'save' && revision === 0)) {
      throw new CommandError('Supply the current integer revision. Use 0 when creating a draft.');
    }
    const payload = {revision};
    if (action === 'save') {
      method = 'PUT';
      try {
        const info = await stat(file);
        if (!info.isFile() || info.size > 24000) throw Error();
        payload.post = validateBlogPost(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
      } catch {
        throw new CommandError('Supply a valid UTF-8 blog post JSON file up to 24,000 bytes.');
      }
    } else {
      endpoint += '/' + action;
      method = 'POST';
    }
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(payload);
  }

  const response = await fetch(endpoint, {method, headers, body, redirect: 'error', signal: AbortSignal.timeout(15000)});
  if (!response.ok) {
    const hint = response.status === 409 ? ' Read the current draft before retrying.' : '';
    throw new CommandError('Blog API returned HTTP ' + response.status + '.' + hint);
  }
  const receipt = await response.json();
  if (receipt.slug !== slug || !Number.isSafeInteger(receipt.revision) || receipt.revision < 1) {
    throw new CommandError('Expected a saved blog revision. Read the current draft before retrying.');
  }
  const {revision, publishedRevision, publishedAt} = receipt;
  const output = {slug, revision, publishedRevision, publishedAt};
  if (action === 'get') Object.assign(output, validateBlogPost({title: receipt.title, body: receipt.body, media: receipt.media}));
  console.log(JSON.stringify(output, null, 2));
}

try {
  await run();
} catch (error) {
  console.error(error instanceof CommandError ? error.message : 'Could not confirm the blog response. Read the current draft before retrying.');
  process.exitCode = 1;
}
