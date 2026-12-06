import path from 'node:path';
import {lstatSync} from 'node:fs';
import {isBlogSlug, validateBlogPost} from './blog-content.mjs';
import {openBlogStore} from './blog-store.mjs';
import {exactKeys, fail} from './protocol.mjs';

// Open lazily so an unavailable blog database cannot prevent lead intake.
export function createBlogApi({dbPath, now, body, result}) {
  const memory = dbPath === ':memory:';
  const filename = memory ? dbPath : path.join(path.dirname(path.resolve(dbPath)), 'blog.sqlite3');
  let store;
  function database() {
    if (!store) {
      const file = memory ? null : lstatSync(filename, {throwIfNoEntry: false});
      if ((!memory && filename === path.resolve(dbPath)) || (file && (!file.isFile() || file.nlink > 1))) {
        throw fail(503, 'blog_storage_unavailable');
      }
      store = openBlogStore(filename, {now});
    }
    return store;
  }

  function publicRead(request, url) {
    if (request.method !== 'GET') throw fail(405, 'method_not_allowed');
    if (url.pathname === '/blog/posts') {
      if ([...url.searchParams.keys()].some(key => key !== 'cursor') || url.searchParams.getAll('cursor').length > 1) {
        throw fail(400, 'invalid_query');
      }
      return result(request, 200, database().list(url.searchParams.get('cursor')));
    }
    const slug = url.pathname.slice('/blog/posts/'.length);
    if (!isBlogSlug(slug) || url.search) throw fail(404, 'route_unavailable');
    return result(request, 200, database().detail(slug));
  }

  // The caller has already applied the existing owner bearer, origin and rate checks.
  async function owner(request, url) {
    const route = /^\/owner\/api\/blog\/posts\/([^/]+)(?:\/(publish|unpublish))?$/.exec(url.pathname);
    if (!route || !isBlogSlug(route[1]) || url.search) throw fail(404, 'route_unavailable');
    const [, slug, action] = route;
    if (!action && request.method === 'GET') return result(request, 200, database().draft(slug));
    if (request.method !== (action ? 'POST' : 'PUT')) throw fail(405, 'method_not_allowed');
    const input = await body(request);
    exactKeys(input, action ? ['revision'] : ['revision', 'post']);
    if (!Number.isSafeInteger(input.revision) || input.revision < (action ? 1 : 0)) throw fail(400, 'invalid_revision');
    const receipt = action
      ? database()[action](slug, input.revision)
      : database().saveDraft(slug, input.revision, validateBlogPost(input.post));
    return result(request, 200, receipt);
  }

  return {publicRead, owner, close() { store?.close(); }};
}
