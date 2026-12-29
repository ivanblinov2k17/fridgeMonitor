#!/usr/bin/env python3
"""Consistent SQLite backups, run separately from the API process.

The script uses only the standard library, so it can run in a tiny
``python:3.12-alpine`` container next to the backend. The database is copied
through SQLite's online backup API in small chunks: the backend keeps
writing readings while a snapshot is taken, and the result is checked with
``PRAGMA integrity_check`` before it appears under its final name.

Environment:
    BACKUP_DB_PATH            SQLite file to copy. If unset, DATABASE_URL
                              is parsed (sqlite/sqlite+aiosqlite URLs only).
    BACKUP_DIR                Where backups are written (default ./backups).
    BACKUP_INTERVAL_SECONDS   Delay between backups (default 86400). 0 runs
                              one backup and exits; with --once the same is
                              done from cron.
    BACKUP_KEEP_COUNT         How many newest backups to keep (default 14).
                              0 disables pruning.
    BACKUP_COMPRESS           Gzip each backup (default true).

Run inside the project:
    python scripts/backup.py --once
    BACKUP_INTERVAL_SECONDS=3600 python scripts/backup.py
"""

from __future__ import annotations

import argparse
import gzip
import logging
import math
import os
import shutil
import signal
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Mapping


log = logging.getLogger("backup")

DEFAULT_DATABASE_URL = "sqlite+aiosqlite:///./data/fridge.db"
DEFAULT_BACKUP_DIR = "./backups"
DEFAULT_INTERVAL_SECONDS = 86400.0
DEFAULT_KEEP_COUNT = 14
RETRY_SECONDS = 60.0

BACKUP_PREFIX = "fridge-"
BACKUP_SUFFIX = ".db"
BACKUP_SUFFIX_GZ = ".db.gz"
BACKUP_SUFFIXES = (BACKUP_SUFFIX, BACKUP_SUFFIX_GZ)
BACKUP_COMPRESS_LEVEL = 9

# How many pages to copy per step before yielding the write lock to the
# polling process, and the pause between steps.
BACKUP_PAGES_PER_STEP = 256
BACKUP_SLEEP_SECONDS = 0.05
SQLITE_TIMEOUT_SECONDS = 30.0


def database_path_from_url(url: str) -> Path:
    """Turns the backend's SQLite DATABASE_URL into a filesystem path."""

    url = url.strip()

    if not url.startswith("sqlite"):
        raise ValueError(
            "BACKUP_DB_PATH is required for non-SQLite databases, "
            f"got DATABASE_URL={url!r}"
        )

    if "///" not in url:
        raise ValueError(f"Unsupported SQLite URL: {url!r}")

    path = url.split("///", 1)[1].split("?", 1)[0]

    if not path or path == ":memory:":
        raise ValueError(
            "In-memory SQLite databases cannot be backed up to a file"
        )

    return Path(path)


def parse_interval(value: str | int | float) -> float:
    """Reads BACKUP_INTERVAL_SECONDS; 0 means one backup then exit."""

    try:
        seconds = float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(
            "BACKUP_INTERVAL_SECONDS must be a number of seconds"
        ) from error

    if not math.isfinite(seconds) or seconds < 0:
        raise ValueError(
            "BACKUP_INTERVAL_SECONDS must be zero or a positive number"
        )

    return seconds


def parse_keep_count(value: str | int) -> int:
    """Reads BACKUP_KEEP_COUNT; 0 keeps every backup."""

    try:
        count = int(value)
    except (TypeError, ValueError) as error:
        raise ValueError("BACKUP_KEEP_COUNT must be an integer") from error

    if count < 0:
        raise ValueError("BACKUP_KEEP_COUNT must be zero or greater")

    return count


def parse_bool(value: str | bool | int) -> bool:
    """Reads true/false-style environment values."""

    if isinstance(value, bool):
        return value

    text = str(value).strip().lower()

    if text in {"1", "true", "yes", "on"}:
        return True

    if text in {"0", "false", "no", "off"}:
        return False

    raise ValueError("BACKUP_COMPRESS must be true or false")


def _timestamp(now: datetime | None) -> str:
    moment = now or datetime.now(timezone.utc)

    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)

    return moment.astimezone(timezone.utc).strftime("%Y%m%d-%H%M%S")


def _target_path(
    backup_dir: Path,
    now: datetime | None,
    compress: bool,
) -> Path:
    stem = f"{BACKUP_PREFIX}{_timestamp(now)}"
    suffix = BACKUP_SUFFIX_GZ if compress else BACKUP_SUFFIX

    target = backup_dir / f"{stem}{suffix}"
    counter = 1

    while target.exists():
        target = backup_dir / f"{stem}-{counter}{suffix}"
        counter += 1

    return target


def _compress_file(source: Path, target: Path) -> None:
    with source.open("rb") as source_file:
        with gzip.open(
            target,
            "wb",
            compresslevel=BACKUP_COMPRESS_LEVEL,
        ) as target_file:
            shutil.copyfileobj(source_file, target_file, length=1024 * 1024)


def create_backup(
    source: Path | str,
    backup_dir: Path | str,
    now: datetime | None = None,
    compress: bool = True,
) -> Path:
    """Writes a verified snapshot of the SQLite database and returns its path.

    The copy is written to a temporary file, checked with integrity_check,
    optionally gzip-compressed, and atomically renamed. A failed/killed run
    never leaves a file that looks like a valid backup.
    """

    source = Path(source)
    backup_dir = Path(backup_dir)

    if not source.is_file():
        raise FileNotFoundError(f"Database file not found: {source}")

    backup_dir.mkdir(parents=True, exist_ok=True)

    target = _target_path(backup_dir, now, compress)
    sqlite_tmp = backup_dir / f".{target.name}.sqlite.tmp"
    output_tmp = (
        backup_dir / f".{target.name}.tmp" if compress else sqlite_tmp
    )

    for temporary in (sqlite_tmp, output_tmp):
        if temporary.exists():
            temporary.unlink()

    source_conn = sqlite3.connect(str(source), timeout=SQLITE_TIMEOUT_SECONDS)

    try:
        source_conn.execute(
            f"PRAGMA busy_timeout = {int(SQLITE_TIMEOUT_SECONDS * 1000)}"
        )

        target_conn = sqlite3.connect(str(sqlite_tmp))

        try:
            source_conn.backup(
                target_conn,
                pages=BACKUP_PAGES_PER_STEP,
                sleep=BACKUP_SLEEP_SECONDS,
            )

            result = target_conn.execute("PRAGMA integrity_check").fetchall()

            if result != [("ok",)]:
                raise RuntimeError(
                    f"Backup integrity_check failed: {result!r}"
                )

            target_conn.commit()
        finally:
            target_conn.close()

        if compress:
            _compress_file(sqlite_tmp, output_tmp)

        os.replace(output_tmp, target)
    except Exception:
        for temporary in {sqlite_tmp, output_tmp}:
            temporary.unlink(missing_ok=True)
        raise
    finally:
        source_conn.close()
        for temporary in {sqlite_tmp, output_tmp}:
            temporary.unlink(missing_ok=True)

    return target


def prune_backups(
    backup_dir: Path | str,
    keep_count: int,
) -> list[Path]:
    """Removes all but the newest keep_count backup files.

    keep_count <= 0 keeps everything. Only files created by this script
    (fridge-*.db and fridge-*.db.gz) are touched; temporary files are
    ignored.
    """

    if keep_count <= 0:
        return []

    backup_dir = Path(backup_dir)

    if not backup_dir.is_dir():
        return []

    candidates = {
        path
        for suffix in BACKUP_SUFFIXES
        for path in backup_dir.glob(f"{BACKUP_PREFIX}*{suffix}")
        if path.is_file()
    }

    files = sorted(
        candidates,
        key=lambda path: (path.stat().st_mtime_ns, path.name),
        reverse=True,
    )

    removed = []

    for path in files[keep_count:]:
        path.unlink(missing_ok=True)
        removed.append(path)

    return removed


def run_once(
    source: Path | str,
    backup_dir: Path | str,
    keep_count: int,
    compress: bool = True,
) -> tuple[Path, list[Path]]:
    """Creates one backup, prunes old ones, and logs the result."""

    backup = create_backup(source, backup_dir, compress=compress)
    removed = prune_backups(backup_dir, keep_count)

    log.info("Backup saved: %s", backup)

    if removed:
        log.info("Removed %s old backup(s)", len(removed))

    return backup, removed


def _wait_for_database(
    source: Path,
    stop_event: threading.Event,
    timeout: float = 60.0,
    poll: float = 2.0,
) -> bool:
    """Waits briefly for the backend to create the database after start."""

    if source.is_file():
        return True

    log.warning("Waiting for database %s", source)
    deadline = time.monotonic() + timeout

    while time.monotonic() < deadline and not stop_event.is_set():
        if stop_event.wait(poll):
            return source.is_file()

        if source.is_file():
            log.info("Database is ready: %s", source)
            return True

    return source.is_file()


def run_forever(
    source: Path | str,
    backup_dir: Path | str,
    interval: float,
    keep_count: int,
    stop_event: threading.Event | None = None,
    wait_for_database: bool = True,
    compress: bool = True,
) -> None:
    """Backup loop for the separate container/service."""

    source = Path(source)
    stop_event = stop_event or threading.Event()

    if wait_for_database and interval > 0:
        _wait_for_database(source, stop_event)

    while not stop_event.is_set():

        try:
            run_once(source, backup_dir, keep_count, compress=compress)
        except Exception:
            log.exception("Backup failed")

            if interval <= 0:
                raise

            # Do not wait a whole day after a transient failure/startup.
            delay = min(interval, RETRY_SECONDS)
        else:
            if interval <= 0:
                return

            delay = interval

        if stop_event.wait(delay):
            return


def _config_from_env(environ: Mapping[str, str]) -> dict:
    explicit_path = environ.get("BACKUP_DB_PATH", "").strip()

    if explicit_path:
        source = Path(explicit_path)
    else:
        source = database_path_from_url(
            environ.get("DATABASE_URL", DEFAULT_DATABASE_URL)
        )

    return {
        "source": source,
        "backup_dir": Path(environ.get("BACKUP_DIR", DEFAULT_BACKUP_DIR)),
        "interval": parse_interval(
            environ.get("BACKUP_INTERVAL_SECONDS", str(DEFAULT_INTERVAL_SECONDS))
        ),
        "keep_count": parse_keep_count(
            environ.get("BACKUP_KEEP_COUNT", str(DEFAULT_KEEP_COUNT))
        ),
        "compress": parse_bool(environ.get("BACKUP_COMPRESS", "true")),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Consistent SQLite backups")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Create one backup and exit (for cron / manual runs)",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    try:
        config = _config_from_env(os.environ)
    except ValueError as error:
        log.error("%s", error)
        return 2

    line = (
        "Backup: %s -> %s, every %s s, keep %s"
        % (
            config["source"],
            config["backup_dir"],
            config["interval"],
            config["keep_count"] or "all",
        )
    )
    log.info("%s", line)

    try:
        if args.once:
            run_once(
                config["source"],
                config["backup_dir"],
                config["keep_count"],
                compress=config["compress"],
            )
            return 0

        stop_event = threading.Event()

        def stop(signum, frame):
            log.info("Stopping backup script")
            stop_event.set()

        for signal_name in ("SIGTERM", "SIGINT"):
            if hasattr(signal, signal_name):
                signal.signal(getattr(signal, signal_name), stop)

        run_forever(
            config["source"],
            config["backup_dir"],
            config["interval"],
            config["keep_count"],
            stop_event=stop_event,
            compress=config["compress"],
        )
    except Exception:
        log.exception("Backup script failed")
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
