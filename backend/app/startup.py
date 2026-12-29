import asyncio
import logging

from sqlalchemy import delete, select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.device import Device
from app.models.event import Event
from app.models.measurement import Measurement
from app.models.notification import Notification
from app.models.rollup import MeasurementRollup
from app.services.seed import seed_devices


log = logging.getLogger("startup")


async def startup():

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    if settings.POLLER == "modbus":

        from app.services.poller_modbus import run

        async with AsyncSessionLocal() as db:
            await drop_mock_devices(db)

    else:

        from app.services.poller_mock import run

        async with AsyncSessionLocal() as db:
            await seed_devices(db)

        if settings.MOCK_HISTORY_DAYS > 0:

            from app.services.mock_history import ensure_mock_history

            try:
                seeded = await asyncio.to_thread(
                    ensure_mock_history,
                    database_url=settings.DATABASE_URL,
                    days=settings.MOCK_HISTORY_DAYS,
                    interval=settings.MOCK_HISTORY_INTERVAL_SECONDS,
                    seed=settings.MOCK_HISTORY_SEED,
                    logger=log.info,
                )
                if seeded:
                    log.info(
                        "Seeded %s day(s) of mock history",
                        settings.MOCK_HISTORY_DAYS,
                    )
            except Exception:
                log.exception("Could not seed mock history on startup")

    asyncio.create_task(run())

    from app.services.retention import run as run_retention

    asyncio.create_task(run_retention())

    from app.services.notifications import run as run_notifications

    asyncio.create_task(run_notifications())


async def drop_mock_devices(db):
    """Removes the random demo devices once real sensors are polled.

    Mock devices have no module address. Their history is random numbers,
    so nothing of value is lost; switching back to POLLER=mock seeds them
    again.
    """

    mock_ids = select(Device.id).where(Device.unit.is_(None))

    removed = (
        await db.execute(delete(Measurement).where(Measurement.device_id.in_(mock_ids)))
    ).rowcount

    # A bulk delete goes round the ORM, so the cascade on the relationship
    # does not fire and these would be left pointing at devices that are
    # gone.
    await db.execute(
        delete(MeasurementRollup).where(MeasurementRollup.device_id.in_(mock_ids))
    )

    # Queued emails point at these events, so they go first.
    event_ids = select(Event.id).where(Event.device_id.in_(mock_ids))

    await db.execute(delete(Notification).where(Notification.event_id.in_(event_ids)))

    await db.execute(delete(Event).where(Event.device_id.in_(mock_ids)))

    devices = (await db.execute(delete(Device).where(Device.unit.is_(None)))).rowcount

    await db.commit()

    if devices:
        log.info("Removed %s mock devices and %s mock measurements", devices, removed)
