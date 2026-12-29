import secrets

from fastapi import APIRouter, Header, HTTPException

from app.core.config import settings

router = APIRouter(prefix="/admin", tags=["Admin"])


@router.post("/verify")
def verify_admin(
    password: str | None = Header(default=None, alias="X-Admin-Password"),
):
    """Checks the admin password before the secret admin page unlocks."""

    expected = settings.ADMIN_PASSWORD

    if not expected or not password or not secrets.compare_digest(password, expected):
        raise HTTPException(
            status_code=403, detail="Неверный пароль администратора"
        )

    return {"ok": True}
