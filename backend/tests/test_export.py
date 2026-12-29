import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi import HTTPException

from app.api.export import export_temperatures
from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.measurement import Measurement
from app.models.rollup import MeasurementRollup
from tests.base import DatabaseTestCase


T0 = datetime(2026, 1, 1, 10, 0, 0, tzinfo=timezone.utc)


class ExportTests(DatabaseTestCase):

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.device = await self.save(
            Device(
                name='ХК №1; "мороз"',
                address=101,
                location="Зал",
                min_temp=2.0,
                max_temp=6.0,
            )
        )

    async def test_csv_has_bom_header_quote_and_decimal_comma(self):
        await self.save(
            Measurement(
                device_id=self.device.id,
                temperature=2.3,
                created_at=T0 + timedelta(minutes=1, seconds=5),
            ),
            Measurement(
                device_id=self.device.id,
                temperature=2.5,
                created_at=T0 + timedelta(minutes=1, seconds=20),
            ),
        )

        async with AsyncSessionLocal() as db:
            response = await export_temperatures(
                start=T0,
                end=T0 + timedelta(minutes=2),
                step=60,
                device_id=None,
                tz_offset=180,
                db=db,
            )

        text = response.body.decode("utf-8")

        self.assertTrue(text.startswith("\ufeff"))
        self.assertEqual(response.media_type, "text/csv; charset=utf-8")
        self.assertIn(
            'attachment; filename="temperatures_2026-01-01_1300_2026-01-01_1302.csv"',
            response.headers["content-disposition"],
        )

        lines = text.lstrip("\ufeff").split("\r\n")
        self.assertEqual(lines[0], 'Time;"ХК №1; ""мороз"" (Зал)"')
        self.assertEqual(lines[1], "01.01.2026 13:01:00;2,40")
        self.assertEqual(lines[2], "")

    async def test_raw_and_summary_boundary_are_not_double_counted(self):
        # The summary of the 10:05 bucket exists, while the oldest surviving
        # raw rows are a few seconds into that same bucket. Only raw rows may
        # be used for it; counting the summary as well would blend the old
        # pre-prune readings into the average.
        await self.save(
            MeasurementRollup(
                device_id=self.device.id,
                bucket_start=T0,
                min_temp=0.0,
                avg_temp=0.0,
                max_temp=0.0,
                count=10,
            ),
            MeasurementRollup(
                device_id=self.device.id,
                bucket_start=T0 + timedelta(minutes=5),
                min_temp=20.0,
                avg_temp=20.0,
                max_temp=20.0,
                count=2,
            ),
            Measurement(
                device_id=self.device.id,
                temperature=10.0,
                created_at=T0 + timedelta(minutes=5, seconds=10),
            ),
            Measurement(
                device_id=self.device.id,
                temperature=10.0,
                created_at=T0 + timedelta(minutes=5, seconds=20),
            ),
        )

        with patch.object(settings, "ROLLUP_BUCKET_SECONDS", 300):
            async with AsyncSessionLocal() as db:
                response = await export_temperatures(
                    start=T0,
                    end=T0 + timedelta(minutes=10),
                    step=300,
                    device_id=None,
                    tz_offset=0,
                    db=db,
                )

        lines = response.body.decode("utf-8").lstrip("\ufeff").split("\r\n")

        self.assertIn("01.01.2026 10:00:00;0,00", lines)
        self.assertIn("01.01.2026 10:05:00;10,00", lines)
        self.assertNotIn("01.01.2026 10:05:00;15,00", lines)

    async def test_export_single_device_filters_others(self):
        other = await self.save(
            Device(name="ХК №2", address=102, location="Зал", min_temp=2.0, max_temp=6.0)
        )
        await self.save(
            Measurement(device_id=self.device.id, temperature=3.0, created_at=T0),
            Measurement(device_id=other.id, temperature=5.0, created_at=T0),
        )

        async with AsyncSessionLocal() as db:
            response = await export_temperatures(
                start=T0,
                end=T0 + timedelta(minutes=1),
                step=0,
                device_id=self.device.id,
                tz_offset=0,
                db=db,
            )

        text = response.body.decode("utf-8")
        self.assertNotIn("ХК №2", text)
        self.assertIn(";3,00", text)

    async def test_out_of_range_timezone_offset_is_rejected(self):
        with self.assertRaises(HTTPException) as caught:
            await export_temperatures(
                start=T0,
                end=T0 + timedelta(minutes=1),
                step=60,
                device_id=None,
                tz_offset=100000,
                db=None,
            )

        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn("tz_offset", caught.exception.detail)

    async def test_invalid_step_and_period_are_rejected(self):
        with self.assertRaises(HTTPException) as caught:
            await export_temperatures(
                start=T0,
                end=T0 + timedelta(minutes=1),
                step=7,
                device_id=None,
                tz_offset=0,
                db=None,
            )
        self.assertEqual(caught.exception.status_code, 400)

        with self.assertRaises(HTTPException) as caught:
            await export_temperatures(
                start=T0,
                end=T0,
                step=60,
                device_id=None,
                tz_offset=0,
                db=None,
            )
        self.assertEqual(caught.exception.status_code, 400)

    async def test_missing_device_returns_404(self):
        async with AsyncSessionLocal() as db:
            with self.assertRaises(HTTPException) as caught:
                await export_temperatures(
                    start=T0,
                    end=T0 + timedelta(minutes=1),
                    step=60,
                    device_id=9999,
                    tz_offset=0,
                    db=db,
                )

        self.assertEqual(caught.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
