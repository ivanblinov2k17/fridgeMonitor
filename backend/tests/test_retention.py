import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.measurement import Measurement
from app.models.rollup import MeasurementRollup
from app.services import retention
from tests.base import DatabaseTestCase


T0 = datetime(2026, 1, 1, 10, 0, 0, tzinfo=timezone.utc)


def naive(value):
    return value.replace(tzinfo=None) if value.tzinfo else value


class RetentionTests(DatabaseTestCase):

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.device = Device(
            name="ХК №1",
            address=101,
            location="Зал",
            min_temp=2.0,
            max_temp=6.0,
        )
        await self.save(self.device)

    async def add_measurement(self, at, temperature):
        await self.save(
            Measurement(
                device_id=self.device.id,
                temperature=temperature,
                created_at=at,
            )
        )

    async def test_roll_up_waits_for_bucket_to_finish(self):
        await self.add_measurement(T0 + timedelta(seconds=10), 2.0)
        await self.add_measurement(T0 + timedelta(seconds=20), 4.0)
        await self.add_measurement(T0 + timedelta(seconds=70), 10.0)

        # 10:01:00 is inside the still-open 10:00..10:05 bucket.
        with patch.object(settings, "ROLLUP_BUCKET_SECONDS", 300):
            written = await retention.roll_up(T0 + timedelta(seconds=60))

        self.assertEqual(written, 0)

        async with AsyncSessionLocal() as db:
            rows = (await db.execute(select(MeasurementRollup))).scalars().all()
        self.assertEqual(rows, [])

    async def test_roll_up_summarises_only_finished_buckets_and_is_idempotent(self):
        await self.add_measurement(T0 + timedelta(seconds=10), 2.0)
        await self.add_measurement(T0 + timedelta(seconds=20), 4.0)
        await self.add_measurement(T0 + timedelta(minutes=5, seconds=10), 10.0)

        # 10:05:30 ends the first bucket but leaves the 10:05 bucket open.
        with patch.object(settings, "ROLLUP_BUCKET_SECONDS", 300):
            first = await retention.roll_up(T0 + timedelta(minutes=5, seconds=30))
            second = await retention.roll_up(T0 + timedelta(minutes=5, seconds=30))
            third = await retention.roll_up(T0 + timedelta(minutes=10, seconds=10))

        self.assertEqual((first, second, third), (1, 0, 1))

        async with AsyncSessionLocal() as db:
            rows = (
                await db.execute(
                    select(MeasurementRollup).order_by(MeasurementRollup.bucket_start)
                )
            ).scalars().all()

        self.assertEqual(len(rows), 2)

        self.assertEqual(naive(rows[0].bucket_start), naive(T0))
        self.assertEqual(rows[0].min_temp, 2.0)
        self.assertEqual(rows[0].avg_temp, 3.0)
        self.assertEqual(rows[0].max_temp, 4.0)
        self.assertEqual(rows[0].count, 2)

        self.assertEqual(
            naive(rows[1].bucket_start), naive(T0 + timedelta(minutes=5))
        )
        self.assertEqual(rows[1].avg_temp, 10.0)
        self.assertEqual(rows[1].count, 1)

    async def test_prune_raw_needs_a_summary_first(self):
        old = T0 - timedelta(days=30)
        await self.add_measurement(old, 3.0)

        with (
            patch.object(settings, "RAW_RETENTION_DAYS", 1),
            patch.object(settings, "ROLLUP_BUCKET_SECONDS", 300),
        ):
            removed = await retention.prune_raw(T0)

        self.assertEqual(removed, 0)

        async with AsyncSessionLocal() as db:
            rows = (await db.execute(select(Measurement))).scalars().all()
        self.assertEqual(len(rows), 1)

    async def test_prune_raw_removes_last_summarised_bucket_after_window(self):
        # Polling stopped after 10:02. That bucket is summarised at 10:10,
        # then never again; once it is old enough its raw rows must still go.
        await self.add_measurement(T0 + timedelta(minutes=1), 3.0)

        with (
            patch.object(settings, "RAW_RETENTION_DAYS", 1),
            patch.object(settings, "ROLLUP_BUCKET_SECONDS", 300),
        ):
            self.assertEqual(
                await retention.roll_up(T0 + timedelta(minutes=10)), 1
            )
            removed = await retention.prune_raw(T0 + timedelta(days=3))

        self.assertEqual(removed, 1)

        async with AsyncSessionLocal() as db:
            raw = (await db.execute(select(Measurement))).scalars().all()
            summaries = (await db.execute(select(MeasurementRollup))).scalars().all()

        self.assertEqual(raw, [])
        self.assertEqual(len(summaries), 1)

    async def test_prune_raw_keeps_readings_inside_retention_window(self):
        recent = T0 - timedelta(hours=1)
        await self.add_measurement(recent, 3.0)

        with (
            patch.object(settings, "RAW_RETENTION_DAYS", 1),
            patch.object(settings, "ROLLUP_BUCKET_SECONDS", 300),
        ):
            await retention.roll_up(T0)
            removed = await retention.prune_raw(T0)

        self.assertEqual(removed, 0)

    async def test_prune_rollups_removes_only_expired_buckets(self):
        old_bucket = MeasurementRollup(
            device_id=self.device.id,
            bucket_start=T0 - timedelta(days=45),
            min_temp=1.0,
            avg_temp=2.0,
            max_temp=3.0,
            count=5,
        )
        recent_bucket = MeasurementRollup(
            device_id=self.device.id,
            bucket_start=T0 - timedelta(days=5),
            min_temp=1.0,
            avg_temp=2.0,
            max_temp=3.0,
            count=5,
        )
        await self.save(old_bucket, recent_bucket)

        with patch.object(settings, "ROLLUP_RETENTION_DAYS", 30):
            removed = await retention.prune_rollups(T0)

        self.assertEqual(removed, 1)

        async with AsyncSessionLocal() as db:
            rows = (await db.execute(select(MeasurementRollup))).scalars().all()

        self.assertEqual(
            [naive(row.bucket_start) for row in rows],
            [naive(T0 - timedelta(days=5))],
        )

    async def test_prune_rollups_disabled_when_retention_zero(self):
        old_bucket = MeasurementRollup(
            device_id=self.device.id,
            bucket_start=T0 - timedelta(days=3650),
            min_temp=1.0,
            avg_temp=2.0,
            max_temp=3.0,
            count=1,
        )
        await self.save(old_bucket)

        with patch.object(settings, "ROLLUP_RETENTION_DAYS", 0):
            self.assertEqual(await retention.prune_rollups(T0), 0)

    async def test_prune_deletes_in_chunks(self):
        buckets = [
            MeasurementRollup(
                device_id=self.device.id,
                bucket_start=T0 - timedelta(days=60, minutes=i),
                min_temp=1.0,
                avg_temp=2.0,
                max_temp=3.0,
                count=1,
            )
            for i in range(5)
        ]
        await self.save(*buckets)

        with (
            patch.object(settings, "ROLLUP_RETENTION_DAYS", 30),
            patch.object(settings, "PRUNE_CHUNK_ROWS", 2),
        ):
            removed = await retention.prune_rollups(T0)

        self.assertEqual(removed, 5)


if __name__ == "__main__":
    unittest.main()
