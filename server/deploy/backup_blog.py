"""Copy only the Gutters blog database to a new private backup or restore path."""
import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory


APPLICATION_ID = 0x47424C47  # GBLG, as in server/src/blog-store.mjs
COLUMNS = {
    'blog_drafts': ('slug', 'revision', 'post', 'last_action'),
    'published_posts': ('slug', 'source_revision', 'post', 'published_at'),
}


def open_readonly(path):
    return sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)


def blog_counts(db):
    if (db.execute('PRAGMA application_id').fetchone() != (APPLICATION_ID,) or
            db.execute('PRAGMA user_version').fetchone() != (1,)):
        raise ValueError('Expected a dedicated version 1 Gutters blog database.')
    objects = db.execute("SELECT name, type FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'")
    expected = {table: 'table' for table in COLUMNS}
    expected['blog_publication_order'] = 'index'
    if dict(objects) != expected:
        raise ValueError('Unexpected objects in Gutters blog database.')
    counts = {}
    for table, columns in COLUMNS.items():
        if tuple(row[1] for row in db.execute(f'PRAGMA table_xinfo({table})')) != columns:
            raise ValueError('Unexpected columns in Gutters blog database.')
        counts[table] = db.execute(f'SELECT count(*) FROM {table}').fetchone()[0]
    return counts


def require_fresh(path):
    for suffix in ('', '-journal', '-wal', '-shm'):
        if os.path.lexists(str(path) + suffix):
            raise FileExistsError('Use an unused destination without SQLite sidecar files.')


def copy_blog(source, destination):
    # Stage under the destination's private parent so an interrupted copy never
    # appears at the requested name. The hard link fails if another copy won.
    require_fresh(destination)
    with TemporaryDirectory(prefix='.blog-copy-', dir=destination.parent) as directory:
        staged = Path(directory) / 'blog.sqlite3'
        os.close(os.open(staged, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        with closing(open_readonly(source)) as original:
            original.execute('BEGIN')
            expected = blog_counts(original)
            with closing(sqlite3.connect(staged)) as target:
                original.backup(target, pages=256)
                target.execute('PRAGMA journal_mode=DELETE')
        with closing(open_readonly(staged)) as copied:
            if (blog_counts(copied) != expected or
                    copied.execute('PRAGMA integrity_check').fetchall() != [('ok',)] or
                    copied.execute('PRAGMA foreign_key_check').fetchone() is not None):
                raise ValueError('Blog backup verification failed.')
        require_fresh(destination)
        os.link(staged, destination)
        if os.name == 'posix':
            directory_fd = os.open(destination.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Current blog database or previously verified backup.')
    parser.add_argument('destination', type=Path, help='Fresh file in a private, existing directory.')
    args = parser.parse_args()
    try:
        copy_blog(args.source, args.destination)
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, f'Blog copy failed: {error}\n')
    print('Verified blog database copy created.')
