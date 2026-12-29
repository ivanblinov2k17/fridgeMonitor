"""Backend test package.

The test process gets its own in-memory database and deterministic settings
before app.core.config/database are imported, so running the suite never
touches fridge.db or the values from a developer's .env file.
"""

import os
import sys
from pathlib import Path


BACKEND_ROOT = Path(__file__).resolve().parent.parent

if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"

# Keep the suite independent from the root .env (SMTP credentials etc.).
os.environ["POLLER"] = "mock"
os.environ["POLL_INTERVAL_SECONDS"] = "5"
os.environ["POLL_INTERVAL_CHOICES"] = "1,5,10,30"
os.environ["DEFAULT_DEVICES_COUNT"] = "2"
os.environ["DEFAULT_MIN_TEMP"] = "2.0"
os.environ["DEFAULT_MAX_TEMP"] = "6.0"
os.environ["ALARM_HYSTERESIS_C"] = "0.3"
os.environ["ROLLUP_BUCKET_SECONDS"] = "300"
os.environ["RAW_RETENTION_DAYS"] = "14"
os.environ["ROLLUP_RETENTION_DAYS"] = "0"
os.environ["PRUNE_CHUNK_ROWS"] = "5000"
os.environ["SMTP_HOST"] = "smtp.yandex.ru"
os.environ["SMTP_PORT"] = "465"
os.environ["SMTP_USERNAME"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["SMTP_FROM"] = ""
os.environ["SMTP_FROM_NAME"] = "Fridge Monitor"
os.environ["SMTP_TO"] = ""
os.environ["SMTP_MAX_ATTEMPTS"] = "5"
os.environ["SMTP_RETRY_BASE_SECONDS"] = "30"
os.environ["NOTIFY_ON_RECOVERY"] = "true"
os.environ["ALERT_UTC_OFFSET_HOURS"] = "3.0"
