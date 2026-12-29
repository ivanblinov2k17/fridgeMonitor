"""Email alerts about alarms, delivered through a database outbox.

An alarm is recorded by alarms.sync(); this module writes a notification row
in the same transaction and a background worker sends it over SMTP. That
order matters:

- polling never waits for the mail server: a slow or unreachable SMTP host
  cannot stop temperature readings;
- a restart between "alarm detected" and "email sent" does not lose the
  email, because the pending row is still in SQLite;
- one row per event and kind means a retry or the next poll cycle cannot
  duplicate an email.

The worker collects all due rows in one pass and sends them as one letter.
A gateway that goes silent opens "no_link" on every sensor of a module at
once, and a single summary is far easier to read than ten identical emails.

The transport is standard library smtplib run in a thread, so the factory
image needs no extra dependency. Yandex's external SMTP expects implicit
TLS on port 465 and an application password in SMTP_PASSWORD.
"""

import asyncio
import logging
import smtplib
import ssl
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.event import Event
from app.models.notification import Notification


log = logging.getLogger("notifications")


ALARM = "alarm"
RECOVERY = "recovery"

PENDING = "pending"
SENT = "sent"
FAILED = "failed"

# How many due rows go into one email; a bound so a long outage cannot
# produce a message too large for the mail server.
BATCH_SIZE = 50

# Retry delay never grows past this.
MAX_RETRY_SECONDS = 900

# Human wording for alarm kinds. Keys match modbus.STATUS_KEYS and
# alarms.ABOVE_LIMIT / BELOW_LIMIT; kept here so this module does not
# import alarms and create a cycle.
KIND_LABELS = {
    "above_limit": "температура выше верхнего порога",
    "below_limit": "температура ниже нижнего порога",
    "open_circuit": "обрыв датчика",
    "short_circuit": "короткое замыкание датчика",
    "no_link": "нет связи с модулем",
    "invalid": "недостоверные показания датчика",
    "too_high": "показание выше диапазона измерения",
    "too_low": "показание ниже диапазона измерения",
    "cold_junction": "ошибка компенсации холодного спая",
    "adc_failure": "неисправность АЦП",
    "calibration": "ошибка калибровки",
    "unknown": "неизвестная неисправность датчика",
}

SHORT_LABELS = {
    "above_limit": "температура выше нормы",
    "below_limit": "температура ниже нормы",
}


def enabled() -> bool:
    return settings.notifications_enabled


# ---- Outbox writes, called by alarms.sync() --------------------------------


async def enqueue_alarm(db: AsyncSession, event: Event, now: datetime) -> None:
    """Queues an alarm email; the caller commits together with the event."""

    if not enabled():
        return

    db.add(
        Notification(
            event_id=event.id,
            kind=ALARM,
            created_at=now,
            next_attempt_at=now,
        )
    )


async def enqueue_recovery(db: AsyncSession, event: Event, now: datetime) -> None:

    if not enabled() or not settings.NOTIFY_ON_RECOVERY:
        return

    # Only for alarms the recipients will actually be told about: an event
    # opened before mail was configured has no alarm email, and one whose
    # alarm email failed for good has none either. A "cleared" letter on
    # its own would only confuse.
    told = (
        await db.execute(
            select(Notification.id)
            .where(
                Notification.event_id == event.id,
                Notification.kind == ALARM,
                Notification.status != FAILED,
            )
            .limit(1)
        )
    ).scalar_one_or_none()

    if told is None:
        return

    db.add(
        Notification(
            event_id=event.id,
            kind=RECOVERY,
            created_at=now,
            next_attempt_at=now,
        )
    )


# ---- Message formatting ----------------------------------------------------


@dataclass
class _Due:
    notification_id: int
    event_id: int
    kind: str
    device_name: str
    location: str
    event_kind: str
    started_at: datetime | None
    ended_at: datetime | None
    value: float | None
    peak: float | None
    min_temp: float | None
    max_temp: float | None


def _label(kind: str) -> str:

    return KIND_LABELS.get(kind, kind)


def _short(kind: str) -> str:

    return SHORT_LABELS.get(kind, KIND_LABELS.get(kind, kind))


def _fmt_temp(value: float | None) -> str:

    if value is None:
        return "—"

    # Russian typography: decimal comma and a space before the unit.
    return f"{value:.1f}".replace(".", ",") + " °C"


def _local_offset() -> timezone:
    try:
        return timezone(timedelta(hours=settings.ALERT_UTC_OFFSET_HOURS))
    except (ValueError, OverflowError):
        log.warning(
            "Invalid ALERT_UTC_OFFSET_HOURS %r, showing times in UTC",
            settings.ALERT_UTC_OFFSET_HOURS,
        )
        return timezone.utc


def _fmt_time(moment: datetime | None) -> str:

    if moment is None:
        return "—"

    # SQLite drops the offset; what is stored is UTC.
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)

    local = moment.astimezone(_local_offset())
    offset_minutes = int((local.utcoffset() or timedelta(0)).total_seconds() // 60)
    sign = "+" if offset_minutes >= 0 else "-"
    hours, minutes = divmod(abs(offset_minutes), 60)

    return (
        f"{local:%d.%m.%Y %H:%M:%S} "
        f"(UTC{sign}{hours:02d}:{minutes:02d})"
    )


def _fmt_duration(started: datetime | None, ended: datetime | None) -> str | None:

    if started is None or ended is None:
        return None

    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)

    if ended.tzinfo is None:
        ended = ended.replace(tzinfo=timezone.utc)

    seconds = max(0, int((ended - started).total_seconds()))

    if seconds < 60:
        return f"{seconds} с"

    minutes = seconds // 60

    if minutes < 60:
        return f"{minutes} мин"

    hours, minutes = divmod(minutes, 60)

    if hours < 24:
        return f"{hours} ч {minutes} мин"

    days, hours = divmod(hours, 24)

    return f"{days} д {hours} ч {minutes} мин"


def _item_subject(item: _Due) -> str:

    short = _short(item.event_kind)

    # The number is what a person looks at first in an inbox, so put it
    # into the subject for limit alarms.
    if item.event_kind in ("above_limit", "below_limit") and item.value is not None:
        short = f"{short} ({_fmt_temp(item.value)})"

    if item.kind == RECOVERY:
        return f"{item.device_name}: тревога снята — {short}"

    return f"{item.device_name}: {short}"


def _item_block(item: _Due) -> str:

    lines = [
        "ТРЕВОГА СНЯТА" if item.kind == RECOVERY else "ТРЕВОГА",
        "",
        f"Камера: {item.device_name}",
    ]

    if item.location:
        lines.append(f"Расположение: {item.location}")

    lines.append(f"Событие: {_label(item.event_kind)}")

    if item.kind == RECOVERY:
        lines.append(f"Начало: {_fmt_time(item.started_at)}")
        lines.append(f"Конец: {_fmt_time(item.ended_at)}")

        duration = _fmt_duration(item.started_at, item.ended_at)

        if duration is not None:
            lines.append(f"Длительность: {duration}")
    else:
        lines.append(f"Время: {_fmt_time(item.started_at)}")

        if item.value is not None:
            lines.append(f"Температура: {_fmt_temp(item.value)}")

    if item.event_kind == "below_limit" and item.min_temp is not None:
        lines.append(f"Нижний порог: {_fmt_temp(item.min_temp)}")

    if item.event_kind == "above_limit" and item.max_temp is not None:
        lines.append(f"Верхний порог: {_fmt_temp(item.max_temp)}")

    if item.peak is not None:
        lines.append(f"Пиковое значение: {_fmt_temp(item.peak)}")

    return "\n".join(lines)


def _device_names(items: list[_Due], limit: int = 3) -> str:

    unique = list(dict.fromkeys(item.device_name for item in items))
    shown = ", ".join(unique[:limit])

    if len(unique) > limit:
        shown += f" и ещё {len(unique) - limit}"

    return shown


def _addresses() -> tuple[str, list[str]]:

    sender = settings.smtp_sender
    recipients = settings.smtp_to_list

    if not sender or not recipients:
        missing = ", ".join(settings.smtp_missing_fields) or "SMTP settings"

        raise RuntimeError(f"Email alerts are not configured: {missing}")

    return sender, recipients


def _make_message(subject: str, body: str) -> EmailMessage:

    sender, recipients = _addresses()

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr((settings.SMTP_FROM_NAME, sender))
    message["To"] = ", ".join(recipients)
    message["Date"] = formatdate(localtime=False)

    domain = sender.partition("@")[2] or "fridge-monitor.local"
    message["Message-ID"] = make_msgid(domain=domain)

    message.set_content(body, charset="utf-8")

    return message


def _build_message(items: list[_Due]) -> EmailMessage:

    prefix = f"[{settings.SMTP_FROM_NAME}]"

    if len(items) == 1:
        subject = f"{prefix} {_item_subject(items[0])}"
    else:
        names = _device_names(items)

        if all(item.kind == ALARM for item in items):
            heading = f"Тревоги ({len(items)}): {names}"
        elif all(item.kind == RECOVERY for item in items):
            heading = f"Тревоги сняты ({len(items)}): {names}"
        else:
            heading = f"События ({len(items)}): {names}"

        subject = f"{prefix} {heading}"

    blocks = [_item_block(item) for item in items]

    body = (
        "Мониторинг холодильных камер\n\n"
        + ("\n\n" + "-" * 48 + "\n\n").join(blocks)
        + "\n\n—\n"
        "Письмо отправлено автоматически системой мониторинга холодильных камер."
    )

    return _make_message(subject, body)


# ---- SMTP transport --------------------------------------------------------


def _send_message(message: EmailMessage) -> None:
    """Blocking send; run in a thread so the event loop stays free."""

    host = settings.SMTP_HOST
    port = settings.SMTP_PORT
    timeout = settings.SMTP_TIMEOUT_SECONDS
    context = ssl.create_default_context()

    if port == 465:
        server: smtplib.SMTP = smtplib.SMTP_SSL(
            host, port, timeout=timeout, context=context
        )
    else:
        server = smtplib.SMTP(host, port, timeout=timeout)

    try:
        if port != 465:
            server.ehlo()

            if server.has_extn("starttls"):
                server.starttls(context=context)
                server.ehlo()

        server.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
        server.send_message(message)
    finally:
        try:
            server.quit()
        except (smtplib.SMTPException, OSError):
            pass


async def _send_async(message: EmailMessage) -> None:

    await asyncio.to_thread(_send_message, message)


async def send_test_email() -> None:
    """Sends one short letter to prove the SMTP settings work."""

    body = (
        "Мониторинг холодильных камер\n\n"
        "Это тестовое письмо. Настройки SMTP работают: аварийные\n"
        "уведомления будут приходить на этот адрес.\n\n"
        f"Время отправки: {_fmt_time(datetime.now(timezone.utc))}\n"
        f"SMTP-сервер: {settings.SMTP_HOST}:{settings.SMTP_PORT}\n"
    )

    await _send_async(_make_message(f"[{settings.SMTP_FROM_NAME}] Тестовое письмо", body))


# ---- Worker ----------------------------------------------------------------


def _permanent_failure(error: Exception) -> bool:
    """Errors retrying cannot fix: wrong password, refused recipient."""

    return isinstance(
        error,
        (smtplib.SMTPAuthenticationError, smtplib.SMTPRecipientsRefused),
    )


async def _record_failure(ids: list[int], error: Exception, now: datetime) -> None:

    permanent = _permanent_failure(error)
    error_text = f"{type(error).__name__}: {error}"[:1000]

    async with AsyncSessionLocal() as db:

        rows = (
            await db.execute(
                select(Notification).where(
                    Notification.id.in_(ids),
                    Notification.status == PENDING,
                )
            )
        ).scalars().all()

        for row in rows:

            row.attempts += 1
            row.last_error = error_text

            if permanent or row.attempts >= settings.SMTP_MAX_ATTEMPTS:
                row.status = FAILED
                log.error(
                    "Notification %s failed after %s attempt(s): %s",
                    row.id, row.attempts, error_text,
                )
                continue

            delay = min(
                MAX_RETRY_SECONDS,
                settings.SMTP_RETRY_BASE_SECONDS * (2 ** (row.attempts - 1)),
            )
            row.next_attempt_at = now + timedelta(seconds=delay)
            log.warning(
                "Notification %s will be retried in %s s: %s",
                row.id, delay, error_text,
            )

        await db.commit()


async def process_due(now: datetime | None = None) -> int:
    """Sends one batch of pending notifications; returns how many went out."""

    if not enabled():
        return 0

    now = now or datetime.now(timezone.utc)

    async with AsyncSessionLocal() as db:

        rows = (
            await db.execute(
                select(Notification, Event, Device)
                .join(Event, Event.id == Notification.event_id)
                .join(Device, Device.id == Event.device_id)
                .where(
                    Notification.status == PENDING,
                    Notification.next_attempt_at <= now,
                )
                .order_by(Notification.id)
                .limit(BATCH_SIZE)
            )
        ).all()

    if not rows:
        return 0

    items = [
        _Due(
            notification_id=notification.id,
            event_id=event.id,
            kind=notification.kind,
            device_name=device.name,
            location=device.location or "",
            event_kind=event.kind,
            started_at=event.started_at,
            ended_at=event.ended_at,
            value=event.value,
            peak=event.peak,
            min_temp=device.min_temp,
            max_temp=device.max_temp,
        )
        for notification, event, device in rows
    ]

    ids = [item.notification_id for item in items]
    message = _build_message(items)

    try:
        await _send_async(message)
    except Exception as error:
        log.warning("Could not send %s notification(s): %s", len(ids), error)
        await _record_failure(ids, error, now)
        return 0

    sent_at = datetime.now(timezone.utc)

    async with AsyncSessionLocal() as db:

        pending = (
            await db.execute(
                select(Notification).where(
                    Notification.id.in_(ids),
                    Notification.status == PENDING,
                )
            )
        ).scalars().all()

        for row in pending:
            row.attempts += 1
            row.status = SENT
            row.sent_at = sent_at
            row.last_error = None

        await db.commit()

    log.info(
        "Sent %s notification(s) to %s: %s",
        len(pending),
        ", ".join(settings.smtp_to_list),
        message["Subject"],
    )

    return len(pending)


async def run() -> None:

    missing = settings.smtp_missing_fields

    if missing:
        log.warning(
            "Email alerts are disabled: missing %s",
            ", ".join(missing),
        )
        return

    log.info(
        "Email alerts: %s via %s:%s -> %s",
        settings.smtp_sender,
        settings.SMTP_HOST,
        settings.SMTP_PORT,
        ", ".join(settings.smtp_to_list),
    )

    while True:

        try:
            await process_due()
        except Exception:
            # A bad template or a locked database must not kill the worker;
            # pending rows are still there for the next pass.
            log.exception("Notification cycle failed")

        await asyncio.sleep(settings.SMTP_POLL_SECONDS)
