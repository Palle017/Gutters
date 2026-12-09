from contextlib import closing
import os
from pathlib import Path
import sqlite3
import stat
import tempfile
import unittest

from backup_blog import copy_blog


class BlogBackupTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.source = self.folder / 'blog.sqlite3'
        self.backup = self.folder / 'blog-backup.sqlite3'
        self.db = sqlite3.connect(self.source)
        self.addCleanup(self.db.close)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA wal_autocheckpoint=0;
            PRAGMA application_id=0x47424C47;
            PRAGMA user_version=1;
            CREATE TABLE blog_drafts(slug TEXT PRIMARY KEY, revision INTEGER, post TEXT, last_action TEXT);
            CREATE TABLE published_posts(slug TEXT PRIMARY KEY REFERENCES blog_drafts(slug),
                source_revision INTEGER, post TEXT, published_at TEXT);
            CREATE INDEX blog_publication_order ON published_posts(published_at DESC, slug);
            INSERT INTO blog_drafts VALUES ('example', 2, '{"title":"Synthetic private revision"}', 'save');
            INSERT INTO published_posts VALUES ('example', 1, '{"title":"Synthetic published revision"}',
                '2026-01-01T00:00:00.000Z');
        """)

    def test_online_wal_snapshot_and_offline_restore(self):
        self.assertGreater(Path(str(self.source) + '-wal').stat().st_size, 0)
        self.db.execute("INSERT INTO blog_drafts VALUES ('uncommitted', 1, '{}', 'save')")
        copy_blog(self.source, self.backup)
        self.db.rollback()
        self.db.execute("UPDATE blog_drafts SET revision=3")
        self.db.commit()
        restored = self.folder / 'offline-restore.sqlite3'
        copy_blog(self.backup, restored)
        with closing(sqlite3.connect(restored)) as db:
            self.assertEqual(db.execute('SELECT slug, revision, post FROM blog_drafts').fetchall(),
                             [('example', 2, '{"title":"Synthetic private revision"}')])
            self.assertEqual(db.execute('SELECT source_revision, post FROM published_posts').fetchall(),
                             [(1, '{"title":"Synthetic published revision"}')])
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
        if os.name == 'posix':
            self.assertEqual(stat.S_IMODE(self.backup.stat().st_mode), 0o600)

    def test_wrong_database_and_extra_table_are_rejected(self):
        lead = self.folder / 'lead.sqlite3'
        with closing(sqlite3.connect(lead)) as db:
            db.execute('CREATE TABLE conversations(id INTEGER PRIMARY KEY)')
        before = lead.read_bytes()
        with self.assertRaises(ValueError):
            copy_blog(lead, self.backup)
        self.assertEqual(lead.read_bytes(), before)
        self.db.execute('CREATE TABLE unrelated(id INTEGER PRIMARY KEY)')
        self.db.commit()
        with self.assertRaises(ValueError):
            copy_blog(self.source, self.backup)
        self.assertFalse(self.backup.exists())

    def test_refuses_existing_file_or_sqlite_sidecar(self):
        for suffix in ('', '-shm', '-wal', '-journal'):
            with self.subTest(suffix=suffix):
                occupied = Path(str(self.backup) + suffix)
                occupied.write_bytes(b'keep this file')
                with self.assertRaises(FileExistsError):
                    copy_blog(self.source, self.backup)
                self.assertEqual(occupied.read_bytes(), b'keep this file')
                occupied.unlink()

    def test_rejects_broken_publication_reference(self):
        self.db.execute("DELETE FROM blog_drafts WHERE slug = 'example'")
        self.db.commit()
        with self.assertRaisesRegex(ValueError, 'verification failed'):
            copy_blog(self.source, self.backup)
        self.assertFalse(self.backup.exists())
