import unittest
from datetime import datetime, timezone

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.event import Event
from app.models.measurement import Measurement
from app.models.notification import Notification
from app.models.rollup import MeasurementRollup
from app.startup import drop_mock_devices
from tests.base import DatabaseTestCase


class DropMockDevicesTests(DatabaseTestCase):

    async def test_removes_mock_devices_and_their_history_only(self):
        mock_device = Device(name="Fridge #1", address=1, location="Room 1")
        real_device = Device(
            name="ХК №1",
            address=201,
            location="MV110 #2",
            unit=2,
            channel=1,
        )
        mock_device, real_device = await self.save(mock_device, real_device)

        now = datetime(2026, 1, 1, tzinfo=timezone.utc)

        mock_event = Event(
            device_id=mock_device.id, kind="above_limit", started_at=now, value=7.0
        )
        real_event = Event(
            device_id=real_device.id, kind="above_limit", started_at=now, value=7.0
        )
        mock_event, real_event = await self.save(mock_event, real_event)

        await self.save(
            Measurement(device_id=mock_device.id, temperature=7.0, created_at=now),
            Measurement(device_id=real_device.id, temperature=4.0, created_at=now),
            MeasurementRollup(
                device_id=mock_device.id,
                bucket_start=now,
                min_temp=7.0,
                avg_temp=7.0,
                max_temp=7.0,
                count=1,
            ),
            MeasurementRollup(
                device_id=real_device.id,
                bucket_start=now,
                min_temp=4.0,
                avg_temp=4.0,
                max_temp=4.0,
                count=1,
            ),
            Notification(
                event_id=mock_event.id,
                kind="alarm",
                created_at=now,
                next_attempt_at=now,
            ),
            Notification(
                event_id=real_event.id,
                kind="alarm",
                created_at=now,
                next_attempt_at=now,
            ),
        )

        async with AsyncSessionLocal() as db:
            await drop_mock_devices(db)

        async with AsyncSessionLocal() as db:
            devices = (await db.execute(select(Device))).scalars().all()
            measurements = (await db.execute(select(Measurement))).scalars().all()
            rollups = (await db.execute(select(MeasurementRollup))).scalars().all()
            events = (await db.execute(select(Event))).scalars().all()
            notifications = (
                await db.execute(select(Notification))
            ).scalars().all()

        self.assertEqual([device.id for device in devices], [real_device.id])
        self.assertEqual([row.device_id for row in measurements], [real_device.id])
        self.assertEqual([row.device_id for row in rollups], [real_device.id])
        self.assertEqual([row.device_id for row in events], [real_device.id])
        self.assertEqual([row.event_id for row in notifications], [real_event.id])


if __name__ == "__main__":
    unittest.main()
