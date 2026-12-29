import re

from pydantic_settings import BaseSettings


class Settings(BaseSettings):

    APP_NAME: str = "Fridge Monitor"

    DATABASE_URL: str = (
        "sqlite+aiosqlite:///./fridge.db"
    )

    POLL_INTERVAL_SECONDS: int = 5

    DEFAULT_DEVICES_COUNT: int = 10

    # Demo history seeded when mock devices have no readings yet. 0 keeps
    # the old behaviour (only live mock readings). On Render the SQLite file
    # is ephemeral, so setting 7 gives a fresh deploy a full week of charts
    # right away; an existing database with mock readings is left alone.
    MOCK_HISTORY_DAYS: float = 0.0

    MOCK_HISTORY_INTERVAL_SECONDS: int = 30

    MOCK_HISTORY_SEED: int = 42

    # Password for deleting a device. The dashboard hides the delete
    # controls; deletion is available only through the admin shortcut
    # (Ctrl+Shift+Alt+D in an open device card) and this password.
    ADMIN_PASSWORD: str = "fridge-admin"

    # Where readings come from: "mock" (random numbers, for the demo) or
    # "modbus" (MV110 modules behind an MKON gateway).
    POLLER: str = "mock"

    MODBUS_HOST: str = "192.168.1.31"

    MODBUS_PORT: int = 502

    # Must be longer than the gateway's own wait for the RS-485 reply,
    # otherwise its "no answer" (exception 11) is cut off as a timeout.
    MODBUS_TIMEOUT_SECONDS: float = 2.0

    # Addresses to look for modules at: "2-16", "2,3,5" or "2-10,20".
    # Address 1 belongs to the MKON gateway itself.
    MODBUS_UNITS: str = "2-16"

    # Values the dashboard offers for the poll interval, in seconds. The
    # stored setting is checked against this list.
    POLL_INTERVAL_CHOICES: str = "1,5,10,30"

    # Readings are summarised into buckets of this length and the raw rows
    # are dropped once they are older than the window below. The bucket
    # matches the export's default step.
    ROLLUP_BUCKET_SECONDS: int = 300

    # How often the summarising job runs. Small and frequent on purpose:
    # SQLite takes one writer at a time, so a nightly batch would stall
    # polling for as long as it ran.
    ROLLUP_EVERY_SECONDS: int = 3600

    RAW_RETENTION_DAYS: int = 14

    # 0 keeps summaries forever, which is the point of making them.
    ROLLUP_RETENTION_DAYS: int = 0

    # Rows touched per transaction while pruning, so the write lock is
    # never held for long.
    PRUNE_CHUNK_ROWS: int = 5000

    # Limits given to a newly discovered sensor, in °C. Existing devices
    # keep whatever they have; both are set per device afterwards.
    DEFAULT_MIN_TEMP: float = 2.0

    DEFAULT_MAX_TEMP: float = 6.0

    # How far back inside the limits a temperature must come before the
    # alarm clears. Without it a reading sitting on the limit opens and
    # closes an event every poll.
    ALARM_HYSTERESIS_C: float = 0.3

    # Comma-separated list of allowed browser origins.
    CORS_ORIGINS: str = "http://localhost:5173"

    # Alerts by email through an external SMTP relay (Yandex for the
    # customer). Standard library smtplib, so the factory server needs no
    # extra package. Port 465 is implicit TLS; any other port tries
    # STARTTLS when the server offers it.
    SMTP_HOST: str = "smtp.yandex.ru"

    SMTP_PORT: int = 465

    # Full mailbox address used to log in, e.g. fridge-alerts@yandex.ru.
    # Yandex requires an application password here, not the account one.
    SMTP_USERNAME: str = ""

    SMTP_PASSWORD: str = ""

    # Sender address; empty means the login, which is what Yandex accepts
    # unless an alias was verified for the mailbox.
    SMTP_FROM: str = ""

    SMTP_FROM_NAME: str = "Fridge Monitor"

    # Comma-separated recipients: the shop floor, the manager, a group.
    SMTP_TO: str = ""

    SMTP_TIMEOUT_SECONDS: float = 15.0

    # How often the outbox is checked for unsent notifications.
    SMTP_POLL_SECONDS: float = 5.0

    # After this many failed attempts a notification is marked failed and
    # stays visible in GET /notifications with the last SMTP error.
    SMTP_MAX_ATTEMPTS: int = 5

    # Delay before the first retry; doubles on every further failure. A
    # dead relay should not hammer the mailbox once per poll cycle.
    SMTP_RETRY_BASE_SECONDS: int = 30

    # Send a second email when an alarm ends. Off if only alarms are
    # wanted; "recovery" is only sent for alarms the service mailed about.
    NOTIFY_ON_RECOVERY: bool = True

    # Timestamps in the email body are shown in this fixed UTC offset.
    # Moscow is UTC+3 all year; the dashboard itself uses the browser zone.
    ALERT_UTC_OFFSET_HOURS: float = 3.0

    @property
    def cors_origins_list(self) -> list[str]:

        return [
            origin.strip()
            for origin in self.CORS_ORIGINS.split(",")
            if origin.strip()
        ]

    @property
    def smtp_to_list(self) -> list[str]:

        # Commas, semicolons and whitespace all occur in hand-written lists.
        return [
            address.strip()
            for address in re.split(r"[,;\s]+", self.SMTP_TO)
            if address.strip()
        ]

    @property
    def smtp_sender(self) -> str:

        return (self.SMTP_FROM or self.SMTP_USERNAME).strip()

    @property
    def smtp_missing_fields(self) -> list[str]:
        """Variables that still need a value before mail can be sent."""

        missing = []

        if not self.SMTP_HOST:
            missing.append("SMTP_HOST")

        if not self.SMTP_USERNAME:
            missing.append("SMTP_USERNAME")

        if not self.SMTP_PASSWORD:
            missing.append("SMTP_PASSWORD")

        if not self.smtp_to_list:
            missing.append("SMTP_TO")

        return missing

    @property
    def notifications_enabled(self) -> bool:

        return not self.smtp_missing_fields


    @property
    def poll_interval_choices_list(self) -> list[int]:

        choices = []

        for part in self.POLL_INTERVAL_CHOICES.split(","):

            part = part.strip()

            if part.isdigit() and int(part) > 0:
                choices.append(int(part))

        return sorted(set(choices)) or [self.POLL_INTERVAL_SECONDS]


    @property
    def modbus_units_list(self) -> list[int]:

        units: set[int] = set()

        for part in self.MODBUS_UNITS.split(","):

            part = part.strip()

            if not part:
                continue

            if "-" in part:
                first, last = (int(x) for x in part.split("-", 1))
                units.update(range(first, last + 1))
            else:
                units.add(int(part))

        # 1 is the gateway, 248+ are reserved by Modbus.
        return sorted(u for u in units if 2 <= u <= 247)


    class Config:
        env_file = ".env"


settings = Settings()