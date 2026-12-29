import smtplib
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

from sqlalchemy import select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.event import Event
from app.models.notification import Notification
from app.services import notifications
from tests.base import DatabaseTestCase, smtp_configured


T0 = datetime(2026, 1, 1, 10, 0, 0, tzinfo=timezone.utc)


def naive(value):
    return value.replace(tzinfo=None) if value.tzinfo else value


def due(**overrides):
    values = {
        "notification_id": 1,
        "event_id": 1,
        "kind": notifications.ALARM,
        "device_name": "ХК №1",
        "location": "Зал",
        "event_kind": "above_limit",
        "started_at": T0,
        "ended_at": None,
        "value": 7.25,
        "peak": 8.5,
        "min_temp": 2.0,
        "max_temp": 6.0,
    }
    values.update(overrides)
    return notifications._Due(**values)


class FormattingTests(unittest.TestCase):

    def setUp(self):
        self.enterContext(smtp_configured())

    def test_temperature_format_uses_comma_and_keeps_zero(self):
        self.assertEqual(notifications._fmt_temp(None), "—")
        self.assertEqual(notifications._fmt_temp(0), "0,0 °C")
        self.assertEqual(notifications._fmt_temp(-18.25), "-18,2 °C")

    def test_time_is_shown_in_configured_utc_offset(self):
        with patch.object(settings, "ALERT_UTC_OFFSET_HOURS", 3.0):
            self.assertEqual(
                notifications._fmt_time(T0),
                "01.01.2026 13:00:00 (UTC+03:00)",
            )

    def test_invalid_offset_falls_back_to_utc(self):
        with patch.object(settings, "ALERT_UTC_OFFSET_HOURS", 99.0):
            self.assertEqual(
                notifications._fmt_time(T0),
                "01.01.2026 10:00:00 (UTC+00:00)",
            )

    def test_duration_formatting(self):
        self.assertEqual(notifications._fmt_duration(T0, T0 + timedelta(seconds=59)), "59 с")
        self.assertEqual(notifications._fmt_duration(T0, T0 + timedelta(seconds=60)), "1 мин")
        self.assertEqual(notifications._fmt_duration(T0, T0 + timedelta(seconds=3661)), "1 ч 1 мин")
        self.assertEqual(
            notifications._fmt_duration(T0, T0 + timedelta(days=1, hours=2, minutes=3)),
            "1 д 2 ч 3 мин",
        )
        self.assertIsNone(notifications._fmt_duration(T0, None))
        self.assertEqual(
            notifications._fmt_duration(T0 + timedelta(seconds=5), T0),
            "0 с",
        )

    def test_single_alarm_subject_contains_temperature_and_threshold(self):
        item = due()
        message = notifications._build_message([item])
        body = message.get_content()

        self.assertEqual(
            message["Subject"], "[Fridge Monitor] ХК №1: температура выше нормы (7,2 °C)"
        )
        self.assertIn("ТРЕВОГА", body)
        self.assertIn("Камера: ХК №1", body)
        self.assertIn("Температура: 7,2 °C", body)
        self.assertIn("Верхний порог: 6,0 °C", body)
        self.assertIn("Пиковое значение: 8,5 °C", body)

    def test_single_recovery_shows_duration(self):
        item = due(
            kind=notifications.RECOVERY,
            ended_at=T0 + timedelta(minutes=5),
        )
        message = notifications._build_message([item])
        body = message.get_content()

        self.assertIn("тревога снята", message["Subject"])
        self.assertIn("ТРЕВОГА СНЯТА", body)
        self.assertIn("Длительность: 5 мин", body)

    def test_digest_groups_alarms_and_lists_many_devices(self):
        items = [
            due(notification_id=i, device_name=f"ХК №{i}", value=7.0 + i)
            for i in range(1, 6)
        ]
        message = notifications._build_message(items)
        body = message.get_content()

        self.assertIn("Тревоги (5): ХК №1, ХК №2, ХК №3 и ещё 2", message["Subject"])
        for i in range(1, 6):
            self.assertIn(f"Камера: ХК №{i}", body)

    def test_mixed_digest_uses_neutral_subject(self):
        items = [
            due(notification_id=1),
            due(
                notification_id=2,
                kind=notifications.RECOVERY,
                device_name="ХК №2",
                ended_at=T0 + timedelta(minutes=1),
            ),
        ]

        message = notifications._build_message(items)

        self.assertIn("События (2): ХК №1, ХК №2", message["Subject"])

    def test_missing_smtp_configuration_raises_clear_error(self):
        with patch.object(settings, "SMTP_TO", ""):
            with self.assertRaises(RuntimeError) as caught:
                notifications._make_message("s", "b")

        self.assertIn("SMTP_TO", str(caught.exception))


class OutboxTests(DatabaseTestCase):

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

    async def add_notification(self, *, status=notifications.PENDING, kind=notifications.ALARM):
        event = Event(
            device_id=self.device.id,
            kind="above_limit",
            started_at=T0,
            value=7.0,
            peak=7.0,
        )
        await self.save(event)

        notification = Notification(
            event_id=event.id,
            kind=kind,
            status=status,
            created_at=T0,
            next_attempt_at=T0,
        )
        await self.save(notification)
        return event, notification

    async def load_notification(self, notification_id):
        async with AsyncSessionLocal() as db:
            return await db.get(Notification, notification_id)

    async def test_process_due_sends_and_marks_sent(self):
        event, notification = await self.add_notification()
        send = AsyncMock()

        with smtp_configured(), patch.object(notifications, "_send_async", send):
            sent = await notifications.process_due(T0)

        self.assertEqual(sent, 1)
        send.assert_awaited_once()

        message = send.await_args.args[0]
        self.assertIn("ХК №1", message["Subject"])
        self.assertEqual(message["To"], "shop@test")

        row = await self.load_notification(notification.id)
        self.assertEqual(row.status, notifications.SENT)
        self.assertEqual(row.attempts, 1)
        self.assertIsNone(row.last_error)
        self.assertIsNotNone(row.sent_at)

    async def test_transient_failure_backs_off_then_fails_after_max_attempts(self):
        event, notification = await self.add_notification()
        send = AsyncMock(side_effect=TimeoutError("relay timeout"))

        with (
            smtp_configured(),
            patch.object(notifications, "_send_async", send),
            patch.object(settings, "SMTP_MAX_ATTEMPTS", 2),
            patch.object(settings, "SMTP_RETRY_BASE_SECONDS", 30),
        ):
            self.assertEqual(await notifications.process_due(T0), 0)

            row = await self.load_notification(notification.id)
            self.assertEqual(row.status, notifications.PENDING)
            self.assertEqual(row.attempts, 1)
            self.assertIn("TimeoutError: relay timeout", row.last_error)
            self.assertEqual(
                naive(row.next_attempt_at), naive(T0 + timedelta(seconds=30))
            )

            # Not due yet: the worker leaves it alone.
            self.assertEqual(
                await notifications.process_due(T0 + timedelta(seconds=29)), 0
            )
            self.assertEqual(send.await_count, 1)

            self.assertEqual(
                await notifications.process_due(T0 + timedelta(seconds=30)), 0
            )

            row = await self.load_notification(notification.id)
            self.assertEqual(row.status, notifications.FAILED)
            self.assertEqual(row.attempts, 2)

    async def test_permanent_smtp_error_fails_immediately(self):
        event, notification = await self.add_notification()
        send = AsyncMock(
            side_effect=smtplib.SMTPAuthenticationError(535, b"bad credentials")
        )

        with (
            smtp_configured(),
            patch.object(notifications, "_send_async", send),
            patch.object(settings, "SMTP_MAX_ATTEMPTS", 5),
        ):
            self.assertEqual(await notifications.process_due(T0), 0)

        row = await self.load_notification(notification.id)
        self.assertEqual(row.status, notifications.FAILED)
        self.assertEqual(row.attempts, 1)

    async def test_process_due_does_nothing_when_disabled(self):
        await self.add_notification()
        send = AsyncMock()

        with patch.object(notifications, "_send_async", send):
            self.assertEqual(await notifications.process_due(T0), 0)

        send.assert_not_awaited()

    async def test_recovery_skipped_for_event_without_alarm_notification(self):
        event = Event(
            device_id=self.device.id,
            kind="above_limit",
            started_at=T0,
            ended_at=T0 + timedelta(minutes=1),
            value=7.0,
            peak=7.0,
        )
        await self.save(event)

        with smtp_configured():
            async with AsyncSessionLocal() as db:
                await notifications.enqueue_recovery(db, event, T0 + timedelta(minutes=1))
                await db.commit()

        async with AsyncSessionLocal() as db:
            rows = (await db.execute(select(Notification))).scalars().all()

        self.assertEqual(rows, [])

    async def test_recovery_skipped_when_alarm_email_failed_but_sent_when_pending_or_sent(self):
        event = Event(
            device_id=self.device.id,
            kind="above_limit",
            started_at=T0,
            ended_at=T0 + timedelta(minutes=1),
            value=7.0,
            peak=7.0,
        )
        await self.save(event)

        alarm = Notification(
            event_id=event.id,
            kind=notifications.ALARM,
            status=notifications.FAILED,
            created_at=T0,
            next_attempt_at=T0,
        )
        await self.save(alarm)

        with smtp_configured():
            async with AsyncSessionLocal() as db:
                await notifications.enqueue_recovery(db, event, T0 + timedelta(minutes=1))
                await db.commit()

            async with AsyncSessionLocal() as db:
                rows = (
                    await db.execute(select(Notification))
                ).scalars().all()
                self.assertEqual([row.kind for row in rows], [notifications.ALARM])

            async with AsyncSessionLocal() as db:
                row = await db.get(Notification, alarm.id)
                row.status = notifications.PENDING
                await db.commit()

            async with AsyncSessionLocal() as db:
                await notifications.enqueue_recovery(db, event, T0 + timedelta(minutes=2))
                await db.commit()

        async with AsyncSessionLocal() as db:
            rows = (
                await db.execute(
                    select(Notification).order_by(Notification.id)
                )
            ).scalars().all()

        self.assertEqual(
            [row.kind for row in rows],
            [notifications.ALARM, notifications.RECOVERY],
        )

    async def test_test_email_uses_configured_recipients(self):
        send = AsyncMock()

        with smtp_configured(), patch.object(notifications, "_send_async", send):
            await notifications.send_test_email()

        send.assert_awaited_once()
        message = send.await_args.args[0]
        self.assertEqual(message["To"], "shop@test")
        self.assertIn("Тестовое письмо", message["Subject"])
        self.assertIn("smtp.test:465", message.get_content())


if __name__ == "__main__":
    unittest.main()
