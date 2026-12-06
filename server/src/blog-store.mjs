import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {fail} from './protocol.mjs';

// A wrong path must never turn a lead database into a blog database.
const APPLICATION_ID = 0x47424c47; // GBLG
const SCHEMA = `
  CREATE TABLE blog_drafts (
    slug TEXT PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision > 0),
    post TEXT NOT NULL CHECK (json_valid(post)),
    last_action TEXT NOT NULL CHECK (last_action IN ('save', 'publish', 'unpublish'))
  ) STRICT;
  CREATE TABLE published_posts (
    slug TEXT PRIMARY KEY REFERENCES blog_drafts(slug),
    source_revision INTEGER NOT NULL,
    post TEXT NOT NULL CHECK (json_valid(post)),
    published_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX blog_publication_order ON published_posts(published_at DESC, slug);
`;

export function openBlogStore(dbPath, {now = Date.now} = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(dbPath);
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL');
    transaction(() => {
      const {application_id: id} = db.prepare('PRAGMA application_id').get();
      const {user_version: version} = db.prepare('PRAGMA user_version').get();
      if (id === APPLICATION_ID && version === 1) return;
      if (id || version || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
        throw Error('Use a dedicated, supported blog database.');
      }
      db.exec(SCHEMA);
      db.exec(`PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=1`);
    });
  } catch (error) {
    db.close();
    throw error;
  }

  const ownerRow = db.prepare(`
    SELECT d.post, d.revision, d.last_action, p.source_revision AS publishedRevision,
           p.published_at AS publishedAt
    FROM blog_drafts d LEFT JOIN published_posts p USING (slug) WHERE d.slug = ?
  `);
  function draft(slug) {
    const row = ownerRow.get(slug);
    if (!row) throw fail(404, 'post_unavailable');
    return {slug, ...JSON.parse(row.post), revision: row.revision,
      publishedRevision: row.publishedRevision, publishedAt: row.publishedAt};
  }

  // Every change to either snapshot advances the same generation. Only the
  // last identical command can be retried, even after a process restart.
  function write(action, slug, expected, post) {
    if (!Number.isSafeInteger(expected) || expected < 0) throw fail(400, 'invalid_revision');
    return transaction(() => {
      const row = ownerRow.get(slug);
      if (row && row.revision === expected + 1 && row.last_action === action &&
          (action !== 'save' || row.post === post)) return draft(slug);
      if (!row && action !== 'save') throw fail(404, 'post_unavailable');
      if ((row?.revision ?? 0) !== expected) throw fail(409, 'revision_conflict');

      if (action === 'save') {
        db.prepare(`
          INSERT INTO blog_drafts (slug, revision, post, last_action) VALUES (?, 1, ?, 'save')
          ON CONFLICT(slug) DO UPDATE SET revision = revision + 1, post = excluded.post, last_action = 'save'
        `).run(slug, post);
      } else {
        if (action === 'publish') {
          if (row.last_action === 'publish') throw fail(409, 'already_published');
          db.prepare(`
            INSERT INTO published_posts (slug, source_revision, post, published_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET source_revision = excluded.source_revision,
              post = excluded.post, published_at = excluded.published_at
          `).run(slug, expected, row.post, new Date(now()).toISOString());
        } else {
          if (!row.publishedAt) throw fail(409, 'post_not_published');
          db.prepare('DELETE FROM published_posts WHERE slug = ?').run(slug);
        }
        db.prepare('UPDATE blog_drafts SET revision = revision + 1, last_action = ? WHERE slug = ?')
          .run(action, slug);
      }
      return draft(slug);
    });
  }

  function list(cursor = null) {
    let seek = '', params = [];
    if (cursor !== null) {
      const key = typeof cursor === 'string' && cursor.length <= 256 &&
        /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(cursor);
      if (!key) throw fail(400, 'invalid_cursor');
      seek = 'WHERE published_at < ? OR (published_at = ? AND slug > ?)';
      params = [key[1], key[1], key[2]];
    }
    const rows = db.prepare(`
      SELECT slug, json_extract(post, '$.title') AS title, published_at AS publishedAt
      FROM published_posts ${seek} ORDER BY published_at DESC, slug LIMIT 51
    `).all(...params);
    const posts = rows.slice(0, 50).map(row => ({...row}));
    if (rows.length <= 50) return {posts};
    const last = posts.at(-1);
    return {posts, nextCursor: last.publishedAt + '|' + last.slug};
  }
  function detail(slug) {
    const row = db.prepare('SELECT post, published_at AS publishedAt FROM published_posts WHERE slug = ?').get(slug);
    if (!row) throw fail(404, 'post_unavailable');
    return {slug, ...JSON.parse(row.post), publishedAt: row.publishedAt};
  }
  return {
    saveDraft: (slug, revision, post) => write('save', slug, revision, JSON.stringify(post)),
    publish: (slug, revision) => write('publish', slug, revision),
    unpublish: (slug, revision) => write('unpublish', slug, revision),
    draft, list, detail, close: () => db.close()
  };
}
