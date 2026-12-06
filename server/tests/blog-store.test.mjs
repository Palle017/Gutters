import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backup, DatabaseSync} from 'node:sqlite';
import {openBlogStore} from '../src/blog-store.mjs';

const slug = 'synthetic-field-note';
const sample = {title: 'Synthetic first draft', body: 'Test body.', media: []};
const updated = {...sample, title: 'Synthetic correction'};
const timestamp = '2026-01-02T03:04:05.000Z';

function tempDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), 'gutters-blog-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return join(dir, 'blog.sqlite3');
}

test('pending edits stay private through retries, withdrawal and re-publication', () => {
  const store = openBlogStore(':memory:', {now: () => Date.parse(timestamp)});
  try {
    const saved = store.saveDraft(slug, 0, sample);
    assert.equal(saved.revision, 1);
    assert.deepEqual(store.saveDraft(slug, 0, sample), saved);
    assert.throws(() => store.saveDraft(slug, 0, updated), {status: 409});
    assert.deepEqual(store.list(), {posts: []});
    assert.throws(() => store.detail(slug), {status: 404});
    const published = store.publish(slug, 1);
    assert.equal(published.publishedRevision, 1);
    assert.deepEqual(store.publish(slug, 1), published);
    assert.equal(published.revision, 2);
    assert.deepEqual(store.list(), {posts: [{slug, title: sample.title, publishedAt: timestamp}]});

    const next = store.saveDraft(slug, 2, updated);
    assert.equal(next.revision, 3);
    assert.equal(next.publishedRevision, 1);
    assert.deepEqual(store.detail(slug), {slug, ...sample, publishedAt: timestamp});
    assert.throws(() => store.publish(slug, 1), {status: 409});
    const hidden = store.unpublish(slug, 3);
    assert.equal(hidden.revision, 4);
    assert.equal(hidden.publishedAt, null);
    assert.deepEqual(store.unpublish(slug, 3), hidden);
    assert.throws(() => store.publish(slug, 3), {status: 409});
    assert.deepEqual(store.list(), {posts: []});
    assert.throws(() => store.detail(slug), {status: 404});

    assert.equal(store.publish(slug, 4).publishedRevision, 4);
    assert.equal(store.detail(slug).title, updated.title);
    assert.throws(() => store.unpublish(slug, 3), {status: 409});
  } finally {
    store.close();
  }
});

test('independent clients cannot overwrite newer work; retries and snapshots survive restart and backup', async t => {
  const path = tempDatabase(t);
  const first = openBlogStore(path);
  const second = openBlogStore(path);
  try {
    assert.throws(() => first.saveDraft(slug, -1, sample), {status: 400});
    first.saveDraft(slug, 0, sample);
    second.publish(slug, 1);
    assert.throws(() => first.saveDraft(slug, 1, updated), {status: 409});
    first.saveDraft(slug, 2, updated);

    const source = new DatabaseSync(path, {readOnly: true});
    try {
      await backup(source, path + '.backup');
    } finally {
      source.close();
    }
  } finally {
    first.close();
    second.close();
  }

  for (const filename of [path, path + '.backup']) {
    const store = openBlogStore(filename);
    try {
      const ownerCopy = store.draft(slug);
      assert.equal(ownerCopy.title, updated.title);
      assert.equal(ownerCopy.revision, 3);
      assert.equal(store.detail(slug).title, sample.title);
      assert.deepEqual(store.saveDraft(slug, 2, updated), ownerCopy);
    } finally {
      store.close();
    }
  }
});

test('refuses an unrelated SQLite file without writing to it', t => {
  const path = tempDatabase(t);
  const db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE synthetic_leads (id INTEGER)');
    assert.throws(() => openBlogStore(path), /dedicated/);
    assert.equal(db.prepare('PRAGMA application_id').get().application_id, 0);
    assert.deepEqual(db.prepare('SELECT name FROM sqlite_schema').all().map(row => row.name), ['synthetic_leads']);
  } finally {
    db.close();
  }
});

test('a bounded public feed pages through timestamp ties without including drafts', () => {
  const store = openBlogStore(':memory:', {now: () => Date.parse(timestamp)});
  try {
    for (let index = 0; index < 52; index++) {
      const key = 'test-' + String(index).padStart(2, '0');
      store.saveDraft(key, 0, sample);
      if (index !== 25) store.publish(key, 1);
    }
    const first = store.list();
    assert.equal(first.posts.length, 50);
    const next = store.list(first.nextCursor);
    assert.equal(next.nextCursor, undefined);
    const keys = [...first.posts, ...next.posts].map(item => item.slug);
    assert.equal(keys.length, 51);
    assert.equal(new Set(keys).size, 51);
    assert.equal(keys.includes('test-25'), false);
    assert.deepEqual(keys, [...keys].sort());
    assert.throws(() => store.list('invalid'), {status: 400});
  } finally {
    store.close();
  }
});
