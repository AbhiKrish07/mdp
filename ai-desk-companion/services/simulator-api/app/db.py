"""SQLite persistence (SQLAlchemy) with a minimal versioned migration runner."""
from __future__ import annotations
import datetime as dt
from sqlalchemy import JSON, Boolean, Float, ForeignKey, Integer, String, Text, create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


class Base(DeclarativeBase):
    def to_dict(self) -> dict:
        return {c.name: getattr(self, c.name) for c in self.__table__.columns}


class Robot(Base):
    __tablename__ = "robot"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    model: Mapped[str] = mapped_column(String(80))
    state: Mapped[str] = mapped_column(String(20), default="ready")
    position: Mapped[dict] = mapped_column(JSON, default=dict)
    orientation: Mapped[float] = mapped_column(Float, default=0)
    active_mode: Mapped[str] = mapped_column(String(20), default="virtual")


class JointRow(Base):
    __tablename__ = "joint"
    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    current_angle: Mapped[float] = mapped_column(Float)
    target_angle: Mapped[float] = mapped_column(Float)
    min_angle: Mapped[float] = mapped_column(Float)
    max_angle: Mapped[float] = mapped_column(Float)
    velocity: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(12))


class SensorRow(Base):
    __tablename__ = "sensor"
    id: Mapped[str] = mapped_column(String(50), primary_key=True)
    type: Mapped[str] = mapped_column(String(20))
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(12))
    timestamp: Mapped[str] = mapped_column(String(32))


class BatteryRow(Base):
    __tablename__ = "battery"
    id: Mapped[str] = mapped_column(String(10), primary_key=True)
    charge: Mapped[float] = mapped_column(Float)
    voltage: Mapped[float] = mapped_column(Float)
    current: Mapped[float] = mapped_column(Float)
    temperature: Mapped[float] = mapped_column(Float)
    estimated_runtime: Mapped[float] = mapped_column(Float)


class SimulationRow(Base):
    __tablename__ = "simulation"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    mode: Mapped[str] = mapped_column(String(20))
    timestep: Mapped[float] = mapped_column(Float)
    speed: Mapped[float] = mapped_column(Float)
    physics_enabled: Mapped[bool] = mapped_column(Boolean)
    started_at: Mapped[str] = mapped_column(String(32), default=now)


class EventRow(Base):
    __tablename__ = "event"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    type: Mapped[str] = mapped_column(String(30))
    message: Mapped[str] = mapped_column(Text)
    timestamp: Mapped[str] = mapped_column(String(32), default=now)
    severity: Mapped[str] = mapped_column(String(10))
    sim_time: Mapped[float] = mapped_column(Float, default=0)


class Conversation(Base):
    __tablename__ = "conversation"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[str] = mapped_column(String(32), default=now)


class Message(Base):
    __tablename__ = "message"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("conversation.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(12))
    content: Mapped[str] = mapped_column(Text)
    tools: Mapped[list] = mapped_column(JSON, default=list)
    timestamp: Mapped[str] = mapped_column(String(32), default=now)


class Project(Base):
    __tablename__ = "project"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[str] = mapped_column(String(32), default=now)


class Task(Base):
    __tablename__ = "task"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    due_date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    completed: Mapped[bool] = mapped_column(Boolean, default=False)
    project_id: Mapped[int | None] = mapped_column(ForeignKey("project.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=now)


class Note(Base):
    __tablename__ = "note"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(12), default="note")  # note | document | study | summary
    project_id: Mapped[int | None] = mapped_column(ForeignKey("project.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=now)


class Reminder(Base):
    __tablename__ = "reminder"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    at: Mapped[str] = mapped_column(String(16))     # local YYYY-MM-DDTHH:MM
    done: Mapped[bool] = mapped_column(Boolean, default=False)


class FocusSession(Base):
    __tablename__ = "focus_session"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    label: Mapped[str] = mapped_column(String(120), default="Focus")
    minutes: Mapped[int] = mapped_column(Integer)
    started_at: Mapped[str] = mapped_column(String(32), default=now)
    ended_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    completed: Mapped[bool] = mapped_column(Boolean, default=False)


class WorkContext(Base):
    __tablename__ = "work_context"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    text: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[str] = mapped_column(String(32), default=now)


class Setting(Base):
    __tablename__ = "setting"
    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON)


class TelemetrySample(Base):
    __tablename__ = "telemetry"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    timestamp: Mapped[str] = mapped_column(String(32), default=now)
    sim_time: Mapped[float] = mapped_column(Float)
    data: Mapped[dict] = mapped_column(JSON)


class AIRequest(Base):
    __tablename__ = "ai_request"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    timestamp: Mapped[str] = mapped_column(String(32), default=now)
    provider: Mapped[str] = mapped_column(String(10))
    model: Mapped[str] = mapped_column(String(80))
    prompt: Mapped[str] = mapped_column(Text)
    response: Mapped[str] = mapped_column(Text, default="")
    tools: Mapped[list] = mapped_column(JSON, default=list)
    latency_ms: Mapped[float] = mapped_column(Float, default=0)
    tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)


# Append new (version, [SQL]) entries here; never edit an applied one.
MIGRATIONS: list[tuple[int, list[str]]] = [
    (1, []),  # baseline: tables created from the models
    (2, ["CREATE INDEX IF NOT EXISTS ix_message_conversation ON message (conversation_id)",
         "CREATE INDEX IF NOT EXISTS ix_task_due ON task (due_date)"]),
    (3, []),  # work_context table
]


class Database:
    def __init__(self, path: str):
        self.engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})

        @event.listens_for(self.engine, "connect")
        def _fk(conn, _):
            conn.execute("PRAGMA foreign_keys=ON")

        self.session = sessionmaker(self.engine, expire_on_commit=False)
        self.migrate()

    def migrate(self):
        Base.metadata.create_all(self.engine)
        with self.engine.begin() as c:
            c.execute(text("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)"))
            done = {r[0] for r in c.execute(text("SELECT version FROM schema_version"))}
            for version, statements in MIGRATIONS:
                if version not in done:
                    for sql in statements:
                        c.execute(text(sql))
                    c.execute(text("INSERT INTO schema_version VALUES (:v)"), {"v": version})
