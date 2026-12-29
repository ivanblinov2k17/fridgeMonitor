import gzip
import os
import shutil
import sqlite3
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from scripts import backup


class BackupPathTests(unittest.TestCase):

    def test_database_path_from_url(self):
        self.assertEqual(
            backup.database_path_from_url("sqlite+aiosqlite:///./data/fridge.db"),
            Path("./data/fridge.db"),
        )
        self.assertEqual(
            backup.database_path_from_url("sqlite:////srv/fridge.db?mode=ro"),
            Path("/srv/fridge.db"),
        )

    def test_database_path_rejects_non_file_urls(self):
        for url in ("postgresql://localhost/db", "sqlite:///:memory:", "sqlite://"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                backup.database_path_from_url(url)

    def test_interval_and_keep_count_parsing(self):
        self.assertEqual(backup.parse_interval("86400"), 86400.0)
        self.assertEqual(backup.parse_interval("0"), 0.0)
        self.assertEqual(backup.parse_interval("0.5"), 0.5)
        self.assertEqual(backup.parse_keep_count("14"), 14)
        self.assertEqual(backup.parse_keep_count("0"), 0)
        self.assertTrue(backup.parse_bool("true"))
        self.assertTrue(backup.parse_bool("1"))
        self.assertFalse(backup.parse_bool("false"))
        self.assertFalse(backup.parse_bool("0"))

        for bad in ("-1", "abc", "nan", "inf"):
            with self.subTest(interval=bad), self.assertRaises(ValueError):
                backup.parse_interval(bad)

        for bad in ("-1", "abc"):
            with self.subTest(keep=bad), self.assertRaises(ValueError):
                backup.parse_keep_count(bad)

        with self.assertRaises(ValueError):
            backup.parse_bool("maybe")

    def test_config_from_env(self):
        config = backup._config_from_env(
            {
                "BACKUP_DB_PATH": "/tmp/fridge.db",
                "BACKUP_DIR": "/tmp/backups",
                "BACKUP_INTERVAL_SECONDS": "3600",
                "BACKUP_KEEP_COUNT": "7",
                "BACKUP_COMPRESS": "false",
            }
        )

        self.assertEqual(config["source"], Path("/tmp/fridge.db"))
        self.assertEqual(config["backup_dir"], Path("/tmp/backups"))
        self.assertEqual(config["interval"], 3600.0)
        self.assertEqual(config["keep_count"], 7)
        self.assertFalse(config["compress"])

        from_url = backup._config_from_env(
            {"DATABASE_URL": "sqlite+aiosqlite:///./data/fridge.db"}
        )

        self.assertEqual(from_url["source"], Path("./data/fridge.db"))
        self.assertEqual(from_url["interval"], backup.DEFAULT_INTERVAL_SECONDS)
        self.assertEqual(from_url["keep_count"], backup.DEFAULT_KEEP_COUNT)
        self.assertTrue(from_url["compress"])

    def test_config_from_env_reports_bad_values(self):
        with self.assertRaises(ValueError):
            backup._config_from_env({"BACKUP_INTERVAL_SECONDS": "never"})

        with self.assertRaises(ValueError):
            backup._config_from_env({"BACKUP_COMPRESS": "maybe"})

        with self.assertRaises(ValueError):
            backup._config_from_env({"DATABASE_URL": "postgresql://localhost/db"})


class BackupFileTests(unittest.TestCase):

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(
            dir=Path(__file__).resolve().parent
        )
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.source = self.root / "fridge.db"
        self.backup_dir = self.root / "backups"

    def make_source(self):
        conn = sqlite3.connect(self.source)
        conn.execute("CREATE TABLE devices (id INTEGER PRIMARY KEY, name TEXT)")
        conn.execute("CREATE TABLE measurements (id INTEGER PRIMARY KEY, value REAL)")
        conn.execute("INSERT INTO devices (name) VALUES ('ХК №1')")
        conn.execute("INSERT INTO measurements (value) VALUES (4.5)")
        conn.commit()
        conn.close()

    def test_create_backup_is_gzipped_and_contains_valid_sqlite(self):
        self.make_source()
        moment = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)

        target = backup.create_backup(self.source, self.backup_dir, now=moment)

        self.assertEqual(target, self.backup_dir / "fridge-20260101-120000.db.gz")
        self.assertTrue(target.is_file())
        self.assertEqual(list(self.backup_dir.glob(".*")), [])
        self.assertEqual(target.read_bytes()[:2], b"\x1f\x8b")

        unpacked = self.root / "restored.db"
        with gzip.open(target, "rb") as archive:
            with unpacked.open("wb") as restored:
                shutil.copyfileobj(archive, restored)

        conn = sqlite3.connect(unpacked)
        try:
            self.assertEqual(
                conn.execute("SELECT name FROM devices").fetchall(),
                [("ХК №1",)],
            )
            self.assertEqual(
                conn.execute("SELECT value FROM measurements").fetchall(),
                [(4.5,)],
            )
            self.assertEqual(
                conn.execute("PRAGMA integrity_check").fetchall(),
                [("ok",)],
            )
        finally:
            conn.close()

    def test_compression_can_be_disabled(self):
        self.make_source()
        moment = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)

        target = backup.create_backup(
            self.source,
            self.backup_dir,
            now=moment,
            compress=False,
        )

        self.assertEqual(target, self.backup_dir / "fridge-20260101-120000.db")
        self.assertNotEqual(target.read_bytes()[:2], b"\x1f\x8b")

        conn = sqlite3.connect(target)
        try:
            self.assertEqual(
                conn.execute("SELECT name FROM devices").fetchall(),
                [("ХК №1",)],
            )
        finally:
            conn.close()

    def test_same_second_creates_unique_name(self):
        self.make_source()
        moment = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)

        first = backup.create_backup(self.source, self.backup_dir, now=moment)
        second = backup.create_backup(self.source, self.backup_dir, now=moment)

        self.assertNotEqual(first, second)
        self.assertEqual(second.name, "fridge-20260101-120000-1.db.gz")

    def test_missing_source_fails_without_leaving_files(self):
        with self.assertRaises(FileNotFoundError):
            backup.create_backup(self.source, self.backup_dir)

        self.assertFalse(self.backup_dir.exists() and any(self.backup_dir.iterdir()))

    def test_broken_source_fails_without_leaving_partial_backup(self):
        self.source.write_bytes(b"not a sqlite database")

        with self.assertRaises(sqlite3.DatabaseError):
            backup.create_backup(
                self.source,
                self.backup_dir,
                now=datetime(2026, 1, 1, tzinfo=timezone.utc),
            )

        self.assertEqual(list(self.backup_dir.glob("*")), [])

    def test_prune_keeps_newest_count_and_ignores_other_files(self):
        self.backup_dir.mkdir()
        base_time = 1_700_000_000

        for index, stamp in enumerate(
            ["20260101-120000", "20260102-120000", "20260103-120000"]
        ):
            name = (
                f"fridge-{stamp}.db.gz"
                if stamp == "20260102-120000"
                else f"fridge-{stamp}.db"
            )
            path = self.backup_dir / name
            path.write_bytes(b"x")
            os.utime(path, (base_time + index, base_time + index))

        other = self.backup_dir / "notes.txt"
        other.write_text("keep me")

        removed = backup.prune_backups(self.backup_dir, keep_count=2)

        self.assertEqual(
            [path.name for path in removed],
            ["fridge-20260101-120000.db"],
        )
        self.assertTrue(other.exists())
        self.assertEqual(
            sorted(path.name for path in self.backup_dir.iterdir()),
            [
                "fridge-20260102-120000.db.gz",
                "fridge-20260103-120000.db",
                "notes.txt",
            ],
        )

    def test_prune_zero_keeps_all(self):
        self.backup_dir.mkdir()
        for suffix in [".db", ".db.gz"]:
            (self.backup_dir / f"fridge-20260101-120000{suffix}").write_bytes(b"x")

        self.assertEqual(backup.prune_backups(self.backup_dir, keep_count=0), [])
        self.assertEqual(len(list(self.backup_dir.glob("fridge-*"))), 2)

    def test_run_once_creates_and_prunes(self):
        self.make_source()
        old = self.backup_dir / "fridge-20200101-000000.db"
        self.backup_dir.mkdir()
        old.write_bytes(b"old")
        os.utime(old, (1_600_000_000, 1_600_000_000))

        target, removed = backup.run_once(self.source, self.backup_dir, keep_count=1)

        self.assertTrue(target.is_file())
        self.assertEqual(target.suffix, ".gz")
        self.assertEqual([path.name for path in removed], [old.name])
        self.assertFalse(old.exists())

    def test_run_forever_zero_interval_is_one_shot(self):
        self.make_source()

        backup.run_forever(
            self.source,
            self.backup_dir,
            interval=0,
            keep_count=2,
            wait_for_database=False,
        )

        self.assertEqual(len(list(self.backup_dir.glob("fridge-*"))), 1)

    def test_run_forever_stops_before_backup_when_event_is_set(self):
        self.make_source()
        stop_event = threading.Event()
        stop_event.set()

        backup.run_forever(
            self.source,
            self.backup_dir,
            interval=3600,
            keep_count=2,
            stop_event=stop_event,
            wait_for_database=False,
        )

        self.assertFalse(self.backup_dir.exists())

    def test_main_once_uses_environment(self):
        self.make_source()

        with patch.dict(
            os.environ,
            {
                "BACKUP_DB_PATH": str(self.source),
                "BACKUP_DIR": str(self.backup_dir),
                "BACKUP_KEEP_COUNT": "3",
            },
            clear=False,
        ):
            self.assertEqual(backup.main(["--once"]), 0)

        self.assertEqual(len(list(self.backup_dir.glob("fridge-*.db.gz"))), 1)

    def test_main_bad_env_returns_nonzero(self):
        with patch.dict(
            os.environ,
            {"DATABASE_URL": "sqlite+aiosqlite:///:memory:"},
            clear=True,
        ):
            self.assertEqual(backup.main(["--once"]), 2)


if __name__ == "__main__":
    unittest.main()
