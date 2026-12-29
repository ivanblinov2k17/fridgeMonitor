import unittest
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.event import Event
from app.models.notification import Notification
from app.services import alarms, notifications
from tests.base import DatabaseTestCase, smtp_configured


T0 = datetime(2026, 1, 1, 10, 0, 0, tzinfo=timezone.utc)


def naive(value):
    return value.replace(tzinfo=None) if value.tzinfo else value


def make_device(min_temp=2.0, max_temp=6.0):
    return Device(
        name="ХК №1",
        address=101,
        location="Зал",
        min_temp=min_temp,
        max_temp=max_temp,
    )


class CurrentKindTests(unittest.TestCase):

    def test_limits_open_only_when_crossed(self):
        device = make_device()

        self.assertEqual(alarms.current_kind(device, "ok", 2.0, None), None)
        self.assertEqual(alarms.current_kind(device, "ok", 6.0, None), None)
        self.assertEqual(
            alarms.current_kind(device, "ok", 6.1, None), alarms.ABOVE_LIMIT
        )
        self.assertEqual(
            alarms.current_kind(device, "ok", 1.9, None), alarms.BELOW_LIMIT
        )

    def test_fault_outranks_temperature(self):
        device = make_device()

        self.assertEqual(
            alarms.current_kind(device, "open_circuit", 50.0, None), "open_circuit"
        )
        self.assertIsNone(alarms.current_kind(device, "not_ready", 50.0, None))
        self.assertIsNone(alarms.current_kind(device, "disabled", 50.0, None))

    def test_hysteresis_keeps_open_alarm_until_it_moves_inside(self):
        device = make_device()

        self.assertEqual(
            alarms.current_kind(device, "ok", 5.8, alarms.ABOVE_LIMIT),
            alarms.ABOVE_LIMIT,
        )
        self.assertIsNone(alarms.current_kind(device, "ok", 5.7, alarms.ABOVE_LIMIT))

        self.assertEqual(
            alarms.current_kind(device, "ok", 2.2, alarms.BELOW_LIMIT),
            alarms.BELOW_LIMIT,
        )
        self.assertIsNone(alarms.current_kind(device, "ok", 2.3, alarms.BELOW_LIMIT))

    def test_disabled_limits_are_not_checked(self):
        device = make_device(min_temp=None, max_temp=None)

        self.assertIsNone(alarms.current_kind(device, "ok", 100.0, None))
        self.assertIsNone(alarms.current_kind(device, "ok", -100.0, None))


class AlarmSyncTests(DatabaseTestCase):

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.device = await self.save(make_device())

    async def sync(self, at, temperature, status="ok"):
        async with AsyncSessionLocal() as db:
            device = (
                await db.execute(select(Device).where(Device.id == self.device.id))
            ).scalar_one()
            result = await alarms.sync(db, [(device, status, temperature)], at)
            await db.commit()

        return result

    async def events(self):
        async with AsyncSessionLocal() as db:
            return (
                await db.execute(
                    select(Event)
                    .where(Event.device_id == self.device.id)
                    .order_by(Event.id)
                )
            ).scalars().all()

    async def test_alarm_keeps_peak_and_closes_after_hysteresis(self):
        self.assertEqual(
            await self.sync(T0, 7.0), {self.device.id: alarms.ABOVE_LIMIT}
        )
        self.assertEqual(
            await self.sync(T0 + timedelta(seconds=5), 8.5),
            {self.device.id: alarms.ABOVE_LIMIT},
        )
        # Still inside the hysteresis band: the same event stays open.
        self.assertEqual(
            await self.sync(T0 + timedelta(seconds=10), 5.8),
            {self.device.id: alarms.ABOVE_LIMIT},
        )
        self.assertEqual(
            await self.sync(T0 + timedelta(seconds=15), 5.7),
            {self.device.id: None},
        )

        events = await self.events()

        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].kind, alarms.ABOVE_LIMIT)
        self.assertEqual(naive(events[0].started_at), naive(T0))
        self.assertEqual(
            naive(events[0].ended_at), naive(T0 + timedelta(seconds=15))
        )
        self.assertEqual(events[0].value, 7.0)
        self.assertEqual(events[0].peak, 8.5)

    async def test_below_limit_tracks_lowest_peak(self):
        await self.sync(T0, 1.0)
        await self.sync(T0 + timedelta(seconds=5), 0.5)
        await self.sync(T0 + timedelta(seconds=10), 2.3)

        events = await self.events()

        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].kind, alarms.BELOW_LIMIT)
        self.assertEqual(events[0].value, 1.0)
        self.assertEqual(events[0].peak, 0.5)
        self.assertIsNotNone(events[0].ended_at)

    async def test_changed_kind_closes_old_event_silently(self):
        await self.sync(T0, 7.0)
        await self.sync(T0 + timedelta(seconds=5), None, status="open_circuit")
        await self.sync(T0 + timedelta(seconds=10), 7.0)

        events = await self.events()

        self.assertEqual(
            [event.kind for event in events],
            [alarms.ABOVE_LIMIT, "open_circuit", alarms.ABOVE_LIMIT],
        )
        self.assertEqual(
            naive(events[0].ended_at), naive(T0 + timedelta(seconds=5))
        )
        self.assertEqual(
            naive(events[1].ended_at), naive(T0 + timedelta(seconds=10))
        )
        self.assertIsNone(events[2].ended_at)
        self.assertIsNone(events[1].value)
        self.assertIsNone(events[1].peak)

    async def test_open_event_not_duplicated_by_repeated_polls(self):
        for offset in range(4):
            await self.sync(T0 + timedelta(seconds=5 * offset), 7.0 + offset)

        self.assertEqual(len(await self.events()), 1)

    async def test_alarm_and_recovery_are_queued_once(self):
        with smtp_configured():
            await self.sync(T0, 7.0)
            await self.sync(T0 + timedelta(seconds=5), 8.0)
            await self.sync(T0 + timedelta(seconds=10), 5.5)
            await self.sync(T0 + timedelta(seconds=15), 5.5)

        events = await self.events()
        self.assertEqual(len(events), 1)

        async with AsyncSessionLocal() as db:
            rows = (
                await db.execute(
                    select(Notification)
                    .where(Notification.event_id == events[0].id)
                    .order_by(Notification.id)
                )
            ).scalars().all()

        self.assertEqual([row.kind for row in rows], [notifications.ALARM, notifications.RECOVERY])
        self.assertEqual([row.status for row in rows], [notifications.PENDING, notifications.PENDING])
        self.assertEqual(naive(rows[0].created_at), naive(T0))
        self.assertEqual(
            naive(rows[1].created_at), naive(T0 + timedelta(seconds=10))
        )


if __name__ == "__main__":
    unittest.main()
