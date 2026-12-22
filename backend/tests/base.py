import unittest
from unittest.mock import patch

from app.core.config import settings
from app.core.database import AsyncSessionLocal, engine
from app.models import Base
from app.models import device, event, measurement, notification, rollup, setting  # noqa: F401


class DatabaseTestCase(unittest.IsolatedAsyncioTestCase):
    """Each test gets empty tables in the shared in-memory database."""

    async def asyncSetUp(self):
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)

    async def save(self, *objects):
        async with AsyncSessionLocal() as db:
            db.add_all(objects)
            await db.commit()

        return objects[0] if len(objects) == 1 else objects


def smtp_configured(**overrides):
    """Context manager that enables outgoing mail in a test."""

    values = {
        "SMTP_HOST": "smtp.test",
        "SMTP_PORT": 465,
        "SMTP_USERNAME": "monitor@test",
        "SMTP_PASSWORD": "secret",
        "SMTP_FROM": "",
        "SMTP_TO": "shop@test",
        "SMTP_FROM_NAME": "Fridge Monitor",
    }
    values.update(overrides)

    from contextlib import ExitStack

    stack = ExitStack()
    for name, value in values.items():
        stack.enter_context(patch.object(settings, name, value))
    return stack
