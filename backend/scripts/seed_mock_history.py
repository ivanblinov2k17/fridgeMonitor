#!/usr/bin/env python3
"""Fills the database with a week (or any period) of realistic mock history.

The backend's mock poller adds one reading every few seconds, so a fresh
demo database only has a few minutes of charts. This script backfills the
mock devices (devices with unit IS NULL, created by POLLER=mock) with
readings, threshold excursions and sensor faults so long periods, exports
and the alarm log can be tried with a lot of data.

Only standard library SQLite is used, so it can run next to the live
backend. Real sensors (unit IS NOT NULL) are never touched. By default
existing history of mock devices is replaced, which makes re-running the
script produce the same clean timeline; pass --keep to append instead.

Examples (run from the backend directory):
    .venv\\Scripts\\python.exe scripts/seed_mock_history.py
    .venv\\Scripts\\python.exe scripts/seed_mock_history.py --days 7 --interval 5
    .venv\\Scripts\\python.exe scripts/seed_mock_history.py --days 2 --keep
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.mock_history import (  # noqa: E402
    DEFAULT_DAYS,
    DEFAULT_INTERVAL_SECONDS,
    DEFAULT_SEED,
    seed_mock_history,
)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Backfill mock devices with a long realistic temperature history"
    )
    parser.add_argument(
        "--db",
        default=None,
        help="SQLite database path (default: from DATABASE_URL or backend/data/fridge.db)",
    )
    parser.add_argument(
        "--days",
        type=float,
        default=DEFAULT_DAYS,
        help=f"Days of history to generate (default {DEFAULT_DAYS:g})",
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=DEFAULT_INTERVAL_SECONDS,
        help=(
            "Seconds between readings (default "
            f"{DEFAULT_INTERVAL_SECONDS}; use 5 for poller-like density)"
        ),
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=DEFAULT_SEED,
        help=f"Random seed (default {DEFAULT_SEED})",
    )
    parser.add_argument(
        "--no-events",
        action="store_true",
        help="Do not generate historical alarms and sensor faults",
    )
    parser.add_argument(
        "--keep",
        action="store_true",
        help="Append to existing mock history instead of replacing it",
    )
    args = parser.parse_args(argv)

    if args.days <= 0:
        parser.error("--days must be positive")

    if args.interval < 1:
        parser.error("--interval must be at least 1 second")

    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    try:
        seed_mock_history(
            db_path=Path(args.db) if args.db else None,
            days=args.days,
            interval=args.interval,
            seed=args.seed,
            with_events=not args.no_events,
            reset=not args.keep,
        )
    except (FileNotFoundError, ValueError, OSError) as error:
        print(f"Error: {error}")
        return 1

    print("Reload the dashboard and open a device to see the history.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
