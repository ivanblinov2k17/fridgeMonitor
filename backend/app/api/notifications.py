from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, field_validator
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.models.device import Device
from app.models.event import Event
from app.models.notification import Notification
from app.services import notifications

router = APIRouter(prefix="/notifications", tags=["Notifications"])


class NotificationResponse(BaseModel):
    id: int
    event_id: int
    kind: str
    status: str
    attempts: int
    created_at: datetime
    sent_at: datetime | None = None
    last_error: str | None = None
    device_name: str
    event_kind: str

    @field_validator("created_at", "sent_at")
    @classmethod
    def as_utc(cls, value: datetime | None) -> datetime | None:
        """SQLite keeps no offset; these were stored as UTC."""

        if value is None or value.tzinfo is not None:
            return value

        return value.replace(tzinfo=timezone.utc)


class TestEmailResponse(BaseModel):
    sent: bool
    recipients: list[str]


@router.get("", response_model=list[NotificationResponse])
async def get_notifications(
    status: str | None = None,
    limit: int = Query(default=100, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    """The email queue, newest first, with errors of those not sent."""

    query = (
        select(Notification, Event, Device)
        .join(Event, Event.id == Notification.event_id)
        .join(Device, Device.id == Event.device_id)
        .order_by(desc(Notification.id))
        .limit(limit)
    )

    if status is not None:
        query = query.where(Notification.status == status)

    rows = await db.execute(query)

    return [
        NotificationResponse(
            id=notification.id,
            event_id=notification.event_id,
            kind=notification.kind,
            status=notification.status,
            attempts=notification.attempts,
            created_at=notification.created_at,
            sent_at=notification.sent_at,
            last_error=notification.last_error,
            device_name=device.name,
            event_kind=event.kind,
        )
        for notification, event, device in rows
    ]


@router.post("/test", response_model=TestEmailResponse)
async def send_test_email():
    """Sends a test letter to SMTP_TO to check the Yandex settings."""

    if not notifications.enabled():
        missing = ", ".join(settings.smtp_missing_fields)

        raise HTTPException(
            status_code=400,
            detail=f"SMTP is not configured, missing: {missing}",
        )

    try:
        await notifications.send_test_email()
    except Exception as error:
        raise HTTPException(
            status_code=502,
            detail=f"SMTP send failed: {type(error).__name__}: {error}",
        )

    return TestEmailResponse(
        sent=True,
        recipients=settings.smtp_to_list,
    )
