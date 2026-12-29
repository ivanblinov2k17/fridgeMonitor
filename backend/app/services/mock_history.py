"""Backfills mock devices with a long, realistic temperature history.

The mock poller adds one reading every few seconds, so a fresh demo database
only has a few minutes of charts. This module generates days of readings,
threshold excursions and sensor faults for mock devices (devices with
unit IS NULL). It is used both by the CLI script
(scripts/seed_mock_history.py) and on startup when MOCK_HISTORY_DAYS is set,
which makes demo deployments such as Render show a full week right away.

Only the standard library SQLite driver is used. Real sensors
(unit IS NOT NULL) are never touched.
"""

from __future__ import annotations

import math
import os
import random
import sqlite3
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable


BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = BACKEND_DIR / "data" / "fridge.db"
DEFAULT_DAYS = 7.0
DEFAULT_INTERVAL_SECONDS = 30
DEFAULT_SEED = 42
BATCH_SIZE = 10_000
SQLITE_TIMEOUT_SECONDS = 30.0

FAULT_KINDS = ("open_circuit", "no_link", "too_high", "short_circuit")

Logger = Callable[[str], None]


def database_path_from_url(url: str) -> Path:
    """Turns the backend's SQLite DATABASE_URL into a filesystem path."""

    url = url.strip()

    if not url.startswith("sqlite") or "///" not in url:
        raise ValueError(f"Unsupported SQLite URL: {url!r}")

    path = url.split("///", 1)[1].split("?", 1)[0]

    if not path or path == ":memory:":
        raise ValueError("In-memory SQLite databases cannot be seeded")

    result = Path(path)

    if not result.is_absolute():
        result = BACKEND_DIR / result

    return result


def resolve_database_path(
    explicit: str | Path | None = None,
    database_url: str | None = None,
) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()

    url = (database_url if database_url is not None else os.environ.get("DATABASE_URL", "")).strip()

    if url:
        try:
            return database_path_from_url(url).resolve()
        except ValueError:
            pass

    return DEFAULT_DB_PATH.resolve()


def db_time(moment: datetime) -> str:
    """Same naive-UTC text format SQLAlchemy writes for SQLite DateTime."""

    return moment.astimezone(timezone.utc).replace(tzinfo=None).strftime(
        "%Y-%m-%d %H:%M:%S.%f"
    )


def build_events(
    start: datetime,
    end: datetime,
    days: float,
    rng: random.Random,
) -> list[dict]:
    """Plans non-overlapping excursions and sensor faults for one device."""

    if days <= 0:
        return []

    # Roughly 2-4 alarms per device per week, scaled for other periods.
    target = max(0, round(days * rng.uniform(0.3, 0.55)))
    if target == 0:
        return []

    events: list[dict] = []
    cursor = start + timedelta(seconds=rng.uniform(20 * 60, 3 * 3600))

    for _ in range(target):
        duration = timedelta(seconds=rng.uniform(12 * 60, 150 * 60))
        if cursor + duration + timedelta(hours=1) >= end:
            break

        # Spread events out with a few hours to a day between them.
        max_gap = min(
            20 * 3600,
            max(60.0, (end - cursor - duration).total_seconds() / 2),
        )
        cursor += timedelta(seconds=rng.uniform(0, max_gap))
        event_start = cursor
        event_end = event_start + duration

        roll = rng.random()

        if roll < 0.25:
            kind = rng.choice(FAULT_KINDS)
            amplitude = None
        else:
            kind = "above_limit" if roll < 0.7 else "below_limit"
            amplitude = round(rng.uniform(3.0, 5.5), 1)

        events.append(
            {
                "kind": kind,
                "started_at": event_start,
                "ended_at": event_end,
                "amplitude": amplitude,
                "value": None,
                "peak": None,
            }
        )

        cursor = event_end + timedelta(seconds=rng.uniform(3 * 3600, 16 * 3600))

    return events


def shape_excursion(progress: float) -> float:
    """Starts already out of range and peaks in the middle of the alarm."""

    clamped = min(1.0, max(0.0, progress))
    return 0.55 + 0.45 * math.sin(math.pi * clamped)


def generate_device_data(
    device_id: int,
    start: datetime,
    end: datetime,
    interval: int,
    days: float,
    rng: random.Random,
    with_events: bool,
) -> tuple[list[tuple[int, float, str]], list[dict]]:
    """Builds measurement rows and event rows for one mock device."""

    events = build_events(start, end, days, rng) if with_events else []
    events.sort(key=lambda item: item["started_at"])

    base = 3.4 + (device_id % 5) * 0.35 + rng.uniform(-0.35, 0.45)
    daily_phase = rng.uniform(0, 2 * math.pi)
    cycle_period = rng.uniform(40 * 60, 75 * 60)
    cycle_phase = rng.uniform(0, 2 * math.pi)
    noise = 0.0

    total_steps = int((end - start).total_seconds() // interval) + 1
    rows: list[tuple[int, float, str]] = []
    event_index = 0

    for step in range(total_steps):
        moment = start + timedelta(seconds=step * interval)
        elapsed = (moment - start).total_seconds()

        while (
            event_index < len(events)
            and moment >= events[event_index]["ended_at"]
        ):
            event_index += 1

        active = (
            events[event_index]
            if event_index < len(events)
            and events[event_index]["started_at"] <= moment
            < events[event_index]["ended_at"]
            else None
        )

        # A faulty sensor writes no readings: the chart gets a gap and the
        # event log explains it.
        if active is not None and active["amplitude"] is None:
            continue

        noise = max(-1.4, min(1.4, noise * 0.93 + rng.gauss(0, 0.055)))

        temperature = (
            base
            + 0.75 * math.sin(2 * math.pi * elapsed / 86400 + daily_phase)
            + 0.28 * math.sin(2 * math.pi * elapsed / cycle_period + cycle_phase)
            + noise
        )

        if active is not None and active["amplitude"] is not None:
            duration = (active["ended_at"] - active["started_at"]).total_seconds()
            progress = (moment - active["started_at"]).total_seconds() / duration
            shift = active["amplitude"] * shape_excursion(progress)

            if active["kind"] == "above_limit":
                temperature += shift
            else:
                temperature -= shift

        temperature = round(temperature, 1)
        rows.append((device_id, temperature, db_time(moment)))

        if active is not None and active["amplitude"] is not None:
            if active["value"] is None:
                active["value"] = temperature

            if active["peak"] is None:
                active["peak"] = temperature
            elif active["kind"] == "above_limit":
                active["peak"] = max(active["peak"], temperature)
            else:
                active["peak"] = min(active["peak"], temperature)

    event_rows = [
        (
            device_id,
            event["kind"],
            db_time(event["started_at"]),
            db_time(event["ended_at"]),
            event["value"],
            event["peak"],
        )
        for event in events
    ]

    return rows, event_rows


def clear_mock_history(connection: sqlite3.Connection, device_ids: list[int]) -> None:
    """Removes generated data for mock devices only, keeping real sensors."""

    placeholders = ",".join("?" for _ in device_ids)

    connection.execute(
        f"DELETE FROM notifications WHERE event_id IN "
        f"(SELECT id FROM events WHERE device_id IN ({placeholders}))",
        device_ids,
    )
    connection.execute(
        f"DELETE FROM events WHERE device_id IN ({placeholders})",
        device_ids,
    )
    connection.execute(
        f"DELETE FROM measurement_rollup WHERE device_id IN ({placeholders})",
        device_ids,
    )
    connection.execute(
        f"DELETE FROM measurements WHERE device_id IN ({placeholders})",
        device_ids,
    )
    connection.commit()


def _open(db_path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(str(db_path), timeout=SQLITE_TIMEOUT_SECONDS)
    connection.execute(
        f"PRAGMA busy_timeout = {int(SQLITE_TIMEOUT_SECONDS * 1000)}"
    )
    return connection


def seed_mock_history(
    *,
    db_path: Path | None = None,
    database_url: str | None = None,
    days: float = DEFAULT_DAYS,
    interval: int = DEFAULT_INTERVAL_SECONDS,
    seed: int = DEFAULT_SEED,
    with_events: bool = True,
    reset: bool = True,
    logger: Logger = print,
) -> dict:
    """Backfills mock devices with history; returns a summary dict."""

    if days <= 0:
        raise ValueError("days must be positive")

    if interval < 1:
        raise ValueError("interval must be at least 1 second")

    path = db_path or resolve_database_path(database_url=database_url)

    if not Path(path).is_file():
        raise FileNotFoundError(
            f"Database not found: {path}. Start the backend once in "
            "POLLER=mock mode to create it."
        )

    connection = _open(Path(path))

    try:
        devices = connection.execute(
            "SELECT id, name FROM devices "
            "WHERE unit IS NULL ORDER BY id"
        ).fetchall()

        if not devices:
            raise ValueError(
                "No mock devices found (devices with unit IS NULL). "
                "Run the backend with POLLER=mock so it seeds them first."
            )

        device_ids = [device_id for device_id, _ in devices]

        if reset:
            clear_mock_history(connection, device_ids)

        now = datetime.now(timezone.utc).replace(microsecond=0)
        # Stay a few seconds behind the live poller and align to the grid.
        anchor = int(now.timestamp()) - 5
        anchor -= anchor % interval
        end = datetime.fromtimestamp(anchor, timezone.utc)
        start = end - timedelta(days=days)

        rng = random.Random(seed)
        started = time.perf_counter()
        total_readings = 0
        total_events = 0

        logger(
            f"Seeding {len(devices)} mock device(s): "
            f"{days:g} day(s), every {interval} s, seed {seed}"
        )
        logger(f"Database: {path}")
        logger(f"Period: {db_time(start)} .. {db_time(end)} UTC")

        insert_sql = (
            "INSERT INTO measurements (device_id, temperature, created_at) "
            "VALUES (?, ?, ?)"
        )

        for index, (device_id, device_name) in enumerate(devices, start=1):
            rows, event_rows = generate_device_data(
                device_id=device_id,
                start=start,
                end=end,
                interval=interval,
                days=days,
                rng=rng,
                with_events=with_events,
            )

            for offset in range(0, len(rows), BATCH_SIZE):
                connection.executemany(
                    insert_sql, rows[offset : offset + BATCH_SIZE]
                )
                connection.commit()

            if event_rows:
                connection.executemany(
                    "INSERT INTO events "
                    "(device_id, kind, started_at, ended_at, value, peak) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    event_rows,
                )
                connection.commit()

            total_readings += len(rows)
            total_events += len(event_rows)

            logger(
                f"[{index}/{len(devices)}] {device_name}: "
                f"{len(rows)} readings, {len(event_rows)} events"
            )

        size_mb = Path(path).stat().st_size / (1024 * 1024)
        elapsed = time.perf_counter() - started

        logger(
            f"Done in {elapsed:.1f} s: {total_readings} readings, "
            f"{total_events} events, database {size_mb:.1f} MB"
        )

        return {
            "devices": len(devices),
            "readings": total_readings,
            "events": total_events,
            "seconds": elapsed,
            "db_path": str(path),
            "size_mb": size_mb,
        }
    finally:
        connection.close()


def ensure_mock_history(
    *,
    db_path: Path | None = None,
    database_url: str | None = None,
    days: float,
    interval: int,
    seed: int = DEFAULT_SEED,
    with_events: bool = True,
    logger: Logger = print,
) -> bool:
    """Seeds startup demo history only when mock devices have none yet.

    Returns True when seeding ran. On Render the SQLite file lives on the
    ephemeral container disk, so after every deploy the freshly seeded
    devices have no readings and get a full period of history immediately;
    a database that already has mock readings is left alone.
    """

    if days <= 0:
        return False

    path = db_path or resolve_database_path(database_url=database_url)

    if not Path(path).is_file():
        return False

    connection = _open(Path(path))

    try:
        devices = connection.execute(
            "SELECT id FROM devices WHERE unit IS NULL ORDER BY id"
        ).fetchall()

        if not devices:
            return False

        ids = [row[0] for row in devices]
        placeholders = ",".join("?" for _ in ids)

        existing = connection.execute(
            f"SELECT COUNT(*) FROM measurements "
            f"WHERE device_id IN ({placeholders})",
            ids,
        ).fetchone()[0]
    finally:
        connection.close()

    if existing:
        logger(
            f"Mock devices already have {existing} readings; "
            "skipping startup history seeding"
        )
        return False

    logger(
        f"No mock history yet; seeding {days:g} day(s) for the demo"
    )
    seed_mock_history(
        db_path=Path(path),
        days=days,
        interval=interval,
        seed=seed,
        with_events=with_events,
        reset=False,
        logger=logger,
    )
    return True
