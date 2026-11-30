from collections.abc import Generator
from contextlib import contextmanager

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings


class Base(DeclarativeBase):
    pass


engine = create_engine(settings.database_url, pool_pre_ping=True)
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
