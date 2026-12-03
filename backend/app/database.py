from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import Settings, settings


class Base(DeclarativeBase):
    pass


def build_engine_kwargs(
    database_url: str,
    cfg: Settings | None = None,
) -> dict[str, Any]:
    """Build SQLAlchemy create_engine kwargs safely for PostgreSQL vs. SQLite.

    QueuePool parameters (pool_size, max_overflow, pool_timeout, pool_recycle)
    are applied only to non-SQLite engines so SQLite test engines remain
    compatible with StaticPool / NullPool.
    """
    active = settings if cfg is None else cfg
    kwargs: dict[str, Any] = {
        "pool_pre_ping": active.db_pool_pre_ping,
    }
    if not database_url.strip().lower().startswith("sqlite"):
        kwargs.update(
            {
                "pool_size": active.db_pool_size,
                "max_overflow": active.db_max_overflow,
                "pool_timeout": active.db_pool_timeout_seconds,
                "pool_recycle": active.db_pool_recycle_seconds,
            }
        )
    return kwargs


def create_database_engine(
    database_url: str | None = None,
    cfg: Settings | None = None,
) -> Engine:
    active = settings if cfg is None else cfg
    target_url = active.database_url if database_url is None else database_url
    return create_engine(target_url, **build_engine_kwargs(target_url, active))


engine = create_database_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def isolated_session(db: Session) -> Generator[Session, None, None]:
    """Open a short-lived independent Session bound to the same engine as ``db``.

    On multi-connection engines (PostgreSQL QueuePool, file-backed SQLite),
    this checks out a separate pooled connection so commits and rollbacks
    never affect the caller's transaction or row locks.

    Note: In-memory SQLite engines configured with ``StaticPool`` multiplex all
    sessions onto a single DBAPI connection, so tests verifying true
    cross-session isolation must use a multi-connection engine (e.g., file-backed
    SQLite or PostgreSQL).
    """
    bind = db.get_bind()
    target_engine = getattr(bind, "engine", bind)
    session = Session(bind=target_engine, autocommit=False, autoflush=False)
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def database_is_available() -> bool:
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception:
        return False
