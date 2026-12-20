from datetime import datetime, timezone

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class Notification(Base):
    """An email about an alarm, queued in the same transaction as the event.

    This is an outbox: writing the row together with the event means a crash
    or a restart between detecting an alarm and reaching the SMTP server
    loses neither. The worker picks pending rows up on the next start.

    The unique (event_id, kind) pair guarantees one "alarm" and one
    "recovery" email per event, so retries or repeated polls cannot mail
    the same alarm twice.
    """

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(
        Integer,
        primary_key=True,
        autoincrement=True,
    )

    event_id: Mapped[int] = mapped_column(
        ForeignKey("events.id"),
        nullable=False,
    )

    # "alarm" when the event opened, "recovery" when it closed.
    kind: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
    )

    # "pending", "sent" or "failed" (gave up after SMTP_MAX_ATTEMPTS).
    status: Mapped[str] = mapped_column(
        String(16),
        default="pending",
        server_default="pending",
        nullable=False,
    )

    # Delivery attempts made, successful or not.
    attempts: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default="0",
        nullable=False,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # When the worker may try again; starts equal to created_at.
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # The last SMTP error, kept for GET /notifications.
    last_error: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    __table_args__ = (
        UniqueConstraint("event_id", "kind", name="uq_notification_event_kind"),
        Index("idx_notification_pending", "status", "next_attempt_at"),
    )
