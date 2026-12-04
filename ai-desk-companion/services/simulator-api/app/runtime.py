"""Shared runtime: owns the engine, the fixed-step loop, WebSocket fan-out and persistence."""
from __future__ import annotations
import asyncio
import json
import time
import traceback
from collections import deque

from sqlalchemy.exc import SQLAlchemyError

from simulation.engine.engine import DT, CommandError, Engine

from simulation.adapters.simulation import SimulationAdapter

from . import db as m

TELEMETRY_KEEP = 3600
EVENT_KEEP = 5000


class RateLimiter:
    def __init__(self):
        self.hits: dict[str, deque] = {}

    def allow(self, key: str, limit: int, window: float) -> bool:
        q = self.hits.setdefault(key, deque())
        t = time.monotonic()
        while q and t - q[0] > window:
            q.popleft()
        if len(q) >= limit:
            return False
        q.append(t)
        return True


class Runtime:
    def __init__(self, database: m.Database):
        self.db = database
        saved = self.setting("simulation_config", {})
        try:
            self.engine = Engine()
            if saved:
                self.engine.execute("config", {"changes": saved})
                self.engine.reset()
        except CommandError:
            self.engine = Engine()
        self.clients: set[asyncio.Queue] = set()
        self.limiter = RateLimiter()
        self.telemetry_interval = float(self.setting("telemetry", {"interval": 1.0})["interval"])
        self.history: deque = deque(maxlen=600)      # robot/joint/power history for charts
        self._next_history = 0.0
        self.recordings: dict[int, dict] = {}
        self.adapter = SimulationAdapter(self.execute, lambda: self.engine)
        self.on_speech = None                       # set by the app: starts the voice loop
        self.engine.privacy_switch = bool(self.setting("privacy_switch", {"on": False})["on"])
        with self.db.session.begin() as s:
            if not s.get(m.Robot, 1):
                s.add(m.Robot(id=1, name="Companion", model="AI Desk Companion R1 (virtual)"))
            s.merge(m.SimulationRow(id=1, mode="virtual", timestep=DT, speed=self.engine.config["speed"],
                                    physics_enabled=True, started_at=m.now()))

    # settings --------------------------------------------------------------
    def setting(self, key: str, default):
        with self.db.session() as s:
            row = s.get(m.Setting, key)
            return {**default, **row.value} if row else default

    def save_setting(self, key: str, value: dict):
        with self.db.session.begin() as s:
            s.merge(m.Setting(key=key, value=value))

    # commands --------------------------------------------------------------
    def execute(self, name: str, params: dict | None = None, source: str = "user"):
        result = self.engine.execute(name, params, source=source)
        if name == "privacy_switch":
            self.save_setting("privacy_switch", {"on": self.engine.privacy_switch})
        if name == "config":
            keys = (params or {}).get("changes", {})
            saved = self.setting("simulation_config", {})
            saved.update({k: self.engine.config[k] for k in keys})
            self.save_setting("simulation_config", saved)
        self.flush_events()
        self.broadcast("state", self.engine.snapshot())
        return result

    # fan-out ----------------------------------------------------------------
    def broadcast(self, type_: str, data):
        if not self.clients:
            return
        msg = json.dumps({"v": 1, "type": type_, "ts": time.time(), "data": data})
        for q in list(self.clients):
            if q.full():                      # slow client: drop the oldest frame
                q.get_nowait()
            q.put_nowait(msg)

    def changed(self, *keys: str):
        self.broadcast("data.changed", {"keys": list(keys)})

    def flush_events(self):
        pending, self.engine.outbox[:] = list(self.engine.outbox), []
        if not pending:
            return
        with self.db.session.begin() as s:
            rows = [m.EventRow(type=e["type"], message=e["message"], severity=e["severity"],
                               sim_time=e["sim_time"]) for e in pending]
            s.add_all(rows)
        for e, row in zip(pending, rows, strict=False):
            self.broadcast("event", row.to_dict())
            if e["type"] == "speech":
                self.broadcast("speech", e["data"])
                if e["data"].get("wake") and self.on_speech:
                    self.on_speech(e["data"]["transcript"])

    def persist_snapshot(self):
        snap = self.engine.snapshot()
        stamp = m.now()
        with self.db.session.begin() as s:
            robot = s.get(m.Robot, 1)
            robot.state, robot.position = snap["robot"]["state"], snap["robot"]["position"]
            robot.orientation = snap["robot"]["orientation"]
            for j in snap["joints"]:
                s.merge(m.JointRow(id=j["id"], name=j["name"], current_angle=j["current"], target_angle=j["target"],
                                   min_angle=j["min"], max_angle=j["max"], velocity=j["velocity"], status=j["status"]))
            for c in self.engine.sensors.values():
                s.merge(m.SensorRow(id=c.id, type=c.group, value=c.value, unit=c.unit, status=c.status, timestamp=stamp))
            for key, b in snap["batteries"].items():
                s.merge(m.BatteryRow(id=key, charge=b["charge"], voltage=b["voltage"], current=b["current"],
                                     temperature=b["temperature"], estimated_runtime=b["runtime_min"]))
            row = m.TelemetrySample(sim_time=snap["simulation"]["time"], data={
                "robot": {**snap["robot"]["position"], "yaw": snap["robot"]["orientation"]},
                "joints": {j["id"]: j["current"] for j in snap["joints"]},
                "sensors": {c.id: c.value for c in self.engine.sensors.values()}})
            s.add(row)
            s.flush()
            s.query(m.TelemetrySample).filter(m.TelemetrySample.id <= row.id - TELEMETRY_KEEP).delete()
            s.query(m.EventRow).filter(m.EventRow.id <= s.query(m.EventRow).count() - EVENT_KEEP).delete()

    def record_history(self):
        s = self.engine
        self.history.append({
            "t": round(s.time, 1), "x": round(s.body.x, 3), "z": round(s.body.z, 3),
            "joints": {n: round(j.current, 1) for n, j in s.joints.items()},
            "head_charge": round(s.batteries["head"]["charge"], 2), "body_charge": round(s.batteries["body"]["charge"], 2),
            "head_current": round(s.batteries["head"]["current"], 3), "body_current": round(s.batteries["body"]["current"], 3),
            "cpu": round(s.cpu, 1), "pi_temp": round(s.temps["pi"], 1), "sim_rate": s.host["sim_rate"]})

    # loop -------------------------------------------------------------------
    async def run(self):
        last = time.monotonic()
        accumulator, frame, steps_window, window_start = 0.0, 0, 0, last
        next_persist = last
        while True:
            await asyncio.sleep(DT)
            t = time.monotonic()
            elapsed, last = min(t - last, 0.25), t
            e = self.engine
            if not e.paused:
                accumulator += elapsed * e.config["speed"]
                n = int(accumulator / DT)
                accumulator -= n * DT
                try:
                    e.step(n)
                except Exception as exc:            # a fault must never freeze the whole simulator
                    traceback.print_exc()
                    e.task, e.gesture, e.replay, e.posture_goal = None, None, None, (0.0, 0.0)
                    e.drive = {"linear": 0.0, "angular": 0.0, "until": 0}
                    e.log("fault", f"Simulation step failed and was recovered ({type(exc).__name__})", "error")
                steps_window += n
            if t - window_start >= 1:
                e.host["sim_rate"] = round(steps_window / (t - window_start), 1)
                steps_window, window_start = 0, t
            frame += 1
            try:
                self.flush_events()
            except SQLAlchemyError:
                traceback.print_exc()
            if frame % 3 == 0:
                self.broadcast("state", e.snapshot())
            if frame % 12 == 0:
                self.broadcast("sensors", e.sensor_list())
            if frame % 4 == 0 and e.audio["mic_enabled"]:
                self.broadcast("audio", e.audio_frame)
            if t >= self._next_history:
                self.record_history()
                self._next_history = t + 0.5
            if t >= next_persist and not e.paused:
                try:
                    self.persist_snapshot()
                except SQLAlchemyError:
                    traceback.print_exc()
                next_persist = t + self.telemetry_interval
