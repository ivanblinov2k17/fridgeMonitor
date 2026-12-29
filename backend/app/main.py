from fastapi import FastAPI

from app.api.admin import router as admin_router
from app.api.devices import router as device_router
from app.api.events import router as events_router
from app.api.export import router as export_router
from app.api.notifications import router as notifications_router
from app.api.settings import router as settings_router
from app.api.temperatures import router as temperature_router
from app.api.websocket import router as websocket_router
from app.core.config import settings
from app.core.database import init_db
from fastapi.middleware.cors import CORSMiddleware

from app.startup import startup

app = FastAPI(
    title="Fridge Monitor API"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
@app.on_event("startup")
async def on_startup():

    await init_db()

    await startup()


app.include_router(admin_router)
app.include_router(device_router)
app.include_router(events_router)
app.include_router(export_router)
app.include_router(notifications_router)
app.include_router(settings_router)
app.include_router(temperature_router)
app.include_router(
    websocket_router
)


@app.get("/")
async def root():

    return {
        "status": "running"
    }