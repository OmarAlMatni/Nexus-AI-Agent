from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.agents import llm, runtime
from app.api import ai, auth, dashboard, monitoring, notifications, projects, tasks, workspaces
from app.core.config import settings
from app.core.errors import register_error_handlers
from app.core.logging import setup_logging
from app.database.session import SessionLocal

logger = logging.getLogger("nexus.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.ensure_secure()
    setup_logging(settings.log_level)
    logger.info("Starting Nexus API (environment=%s)", settings.environment)
    scheduler = None
    try:
        runtime.init_runtime()
    except Exception:
        logger.exception("Agent runtime failed to initialize at startup")
    if settings.monitor_enabled and not settings.is_test:
        try:
            from app.services.monitoring import create_scheduler

            scheduler = create_scheduler()
            scheduler.start()
            logger.info("Daily project monitoring scheduled for %02d:00 UTC", settings.monitor_hour_utc)
        except Exception:
            logger.exception("Could not start the monitoring scheduler")
    yield
    if scheduler is not None:
        scheduler.shutdown(wait=False)


app = FastAPI(
    title="Nexus API",
    description="Nexus — AI project intelligence and management platform. See docs/ARCHITECTURE.md for contracts.",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    redoc_url="/api/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
register_error_handlers(app)


@app.middleware("http")
async def eval_cassette_scenario(request, call_next):
    """Let the eval harness choose the cassette scenario per request (X-Eval-Scenario).

    The key stays set until the next request that carries the header (the eval harness
    runs scenarios one at a time), because the chat worker thread calls the model after
    this middleware returns the streaming response.
    """
    scenario = request.headers.get("x-eval-scenario")
    if scenario and llm.cassette_mode() != "off":
        llm.set_eval_scenario(scenario)
    return await call_next(request)

app.include_router(auth.router, prefix="/api")
app.include_router(workspaces.router, prefix="/api")
app.include_router(projects.router, prefix="/api")
app.include_router(tasks.router, prefix="/api")
app.include_router(dashboard.router, prefix="/api")
app.include_router(monitoring.router, prefix="/api")
app.include_router(ai.router, prefix="/api")
app.include_router(notifications.router, prefix="/api")


@app.get("/api/health", tags=["system"])
def health():
    db_ok = True
    try:
        db = SessionLocal()
        try:
            db.execute(text("select 1"))
        finally:
            db.close()
    except Exception:
        db_ok = False
    enabled = llm.llm_enabled()
    return {
        "status": "ok" if db_ok else "degraded",
        "database": "ok" if db_ok else "unavailable",
        "agent": {"llm_enabled": enabled, "model": settings.gemini_model if enabled else None},
        "version": app.version,
    }
