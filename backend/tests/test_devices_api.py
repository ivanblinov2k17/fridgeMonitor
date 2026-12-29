import unittest

from fastapi import HTTPException
from sqlalchemy import select

from app.api.devices import (
    create_device,
    delete_device,
    get_device,
    get_devices,
    update_device,
)
from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.event import Event
from app.models.measurement import Measurement
from app.schemas.device import DeviceCreate, DeviceUpdate
from tests.base import DatabaseTestCase


class DeviceApiTests(DatabaseTestCase):

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.device = await self.save(
            Device(
                name="Sensor 2.1",
                address=201,
                location="MV110 #2",
                unit=2,
                channel=1,
                min_temp=2.0,
                max_temp=6.0,
            )
        )

    async def test_update_against_stored_other_limit_is_validated(self):
        async with AsyncSessionLocal() as db:
            with self.assertRaises(HTTPException) as caught:
                await update_device(
                    self.device.id,
                    DeviceUpdate(max_temp=1.0),
                    db=db,
                )

        self.assertEqual(caught.exception.status_code, 422)

        async with AsyncSessionLocal() as db:
            unchanged = await db.get(Device, self.device.id)
            self.assertEqual((unchanged.min_temp, unchanged.max_temp), (2.0, 6.0))

    async def test_update_can_clear_one_limit_and_keep_other(self):
        async with AsyncSessionLocal() as db:
            response = await update_device(
                self.device.id,
                DeviceUpdate(max_temp=None),
                db=db,
            )

        self.assertEqual(response.min_temp, 2.0)
        self.assertIsNone(response.max_temp)

    async def test_update_name_and_location_ignore_nulls(self):
        async with AsyncSessionLocal() as db:
            response = await update_device(
                self.device.id,
                DeviceUpdate(name="ХК №3", location=None),
                db=db,
            )

        self.assertEqual(response.name, "ХК №3")
        self.assertEqual(response.location, "MV110 #2")

        async with AsyncSessionLocal() as db:
            stored = await db.get(Device, self.device.id)
            self.assertEqual(stored.name, "ХК №3")
            self.assertEqual(stored.location, "MV110 #2")

    async def test_response_includes_open_alarm_only(self):
        from datetime import datetime, timezone

        now = datetime.now(timezone.utc)
        await self.save(
            Event(
                device_id=self.device.id,
                kind="above_limit",
                started_at=now,
                value=7.0,
                peak=8.0,
            ),
            Event(
                device_id=self.device.id,
                kind="below_limit",
                started_at=now,
                ended_at=now,
                value=1.0,
                peak=1.0,
            ),
        )

        async with AsyncSessionLocal() as db:
            response = await get_device(self.device.id, db=db)
            listed = await get_devices(db=db)

        self.assertEqual(response.alarm, "above_limit")
        self.assertEqual([item.alarm for item in listed], ["above_limit"])

    async def test_missing_device_is_404(self):
        async with AsyncSessionLocal() as db:
            with self.assertRaises(HTTPException) as caught:
                await get_device(9999, db=db)

        self.assertEqual(caught.exception.status_code, 404)

    async def test_create_mock_device_gets_next_free_address(self):
        async with AsyncSessionLocal() as db:
            created = await create_device(
                DeviceCreate(
                    name="  ХК №20 ",
                    location=" Цех ",
                    min_temp=2.0,
                    max_temp=6.0,
                ),
                db=db,
            )

        self.assertEqual(created.name, "ХК №20")
        self.assertEqual(created.location, "Цех")
        self.assertEqual(created.unit, None)
        self.assertEqual(created.address, 1)
        self.assertEqual((created.min_temp, created.max_temp), (2.0, 6.0))

    async def test_delete_device_removes_its_history(self):
        now = self.device  # keeps the fixture used for the FK rows below
        await self.save(
            Measurement(device_id=now.id, temperature=5.0),
            Event(device_id=now.id, kind="above_limit", value=7.0),
        )

        from app.core.config import settings

        async with AsyncSessionLocal() as db:
            with self.assertRaises(HTTPException) as caught:
                await delete_device(now.id, password="wrong", db=db)

        self.assertEqual(caught.exception.status_code, 403)

        async with AsyncSessionLocal() as db:
            await delete_device(
                now.id, password=settings.ADMIN_PASSWORD, db=db
            )

        async with AsyncSessionLocal() as db:
            self.assertIsNone(await db.get(Device, now.id))
            measurements = (await db.execute(select(Measurement))).scalars().all()
            events = (await db.execute(select(Event))).scalars().all()

        self.assertEqual(measurements, [])
        self.assertEqual(events, [])


if __name__ == "__main__":
    unittest.main()
