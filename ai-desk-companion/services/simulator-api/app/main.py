"""FastAPI application: REST + WebSocket interface to the shared simulation."""
from __future__ import annotations
import asyncio
import csv
import io
import json
import os
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from simulation.engine.engine import DT, CommandError
from simulation.robot import calibration, model

from . import db as m
from .ai import Assistant, summarise
from .runtime import Runtime

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ORIGINS = ",".join(f"http://{h}:{p}" for h in ("localhost", "127.0.0.1") for p in (5280, 5281, 4280, 4281))


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Drive(In):
    linear: float = Field(0, ge=-1, le=1)
    angular: float = Field(0, ge=-1, le=1)


class JointIn(In):
    angle: float


class PoseIn(In):
    targets: dict[str, float]
    label: str = Field("custom", max_length=40)


class CustomPose(In):
    name: str = Field(min_length=1, max_length=40)
    targets: dict[str, float]


class HeadIn(In):
    yaw: float


class DropIn(In):
    height: float = 0.08


class ObjectIn(In):
    x: float
    z: float
    drop_height: float = 0.0


class Changes(In):
    changes: dict[str, float | bool | str]


class ResetIn(In):
    scenario: str = "default"


class PauseIn(In):
    paused: bool


class StepIn(In):
    steps: int = Field(1, ge=1, le=600)


class SensorIn(In):
    enabled: bool | None = None
    fault: str | None = None
    noise_scale: float | None = None
    rate_hz: float | None = None


class FaultIn(In):
    fault: str


class PresenceIn(In):
    present: bool | None = None
    bearing_deg: float | None = None
    distance_cm: float | None = None


class MinutesIn(In):
    minutes: float


class CheckinIn(In):
    action: str = "dismiss"


class OnIn(In):
    on: bool


class FaultFlag(In):
    fault: bool


class IntentIn(In):
    id: str = Field(min_length=1, max_length=64)
    intent: str = Field(max_length=40)
    issued_at: float | None = None
    ttl_ms: int = 1000


class ContextIn(In):
    text: str = Field(min_length=1, max_length=500)


class ImageIn(In):
    image: str = Field(pattern=r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$", max_length=1_400_000)
    prompt: str = Field("Describe what you see.", max_length=500)


class PlaceIn(In):
    x: float | None = Field(None, ge=-0.6, le=0.6)
    z: float | None = Field(None, ge=-0.4, le=0.4)


class DeviceIn(In):
    docked: bool | None = None
    head_charging: bool | None = None
    body_charging: bool | None = None
    head_charge: float | None = None
    body_charge: float | None = None
    expression: str | None = None


class UtteranceIn(In):
    text: str = Field(min_length=1, max_length=300)
    reply: bool = False


class CaptureIn(In):
    mode: str = "describe_scene"
    object_id: str | None = None


class AIConfigIn(In):
    provider: Literal["local", "mock"] | None = None
    model: str | None = Field(None, pattern=r"^[\w./:-]{1,80}$")
    vision_model: str | None = Field(None, pattern=r"^[\w./:-]{1,80}$")


class ChatIn(In):
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: int | None = None


class TextIn(In):
    text: str = Field(min_length=1, max_length=20000)


class TelemetryIn(In):
    interval: float = Field(ge=0.2, le=60)


class Prefs(In):
    values: dict[str, bool | str | float]


class ProjectIn(In):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field("", max_length=2000)


class TaskIn(In):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=4000)
    due_date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    completed: bool = False
    project_id: int | None = None


class NoteIn(In):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field("", max_length=20000)
    kind: Literal["note", "document", "study", "summary"] = "note"
    project_id: int | None = None


class ReminderIn(In):
    title: str = Field(min_length=1, max_length=200)
    at: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    done: bool = False


class FocusIn(In):
    label: str = Field("Focus", max_length=120)
    minutes: int = Field(25, ge=1, le=180)


class FocusEnd(In):
    completed: bool = True


def create_app(db_path: str | None = None, run_loop: bool = True) -> FastAPI:
    path = db_path or os.getenv("SIM_DB_PATH") or str(ROOT / "data" / "companion.sqlite3")
    origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",") if o.strip()]

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = asyncio.create_task(app.state.rt.run()) if run_loop else None
        if task:
            task.add_done_callback(lambda t: t.cancelled() or print("simulation loop stopped:", t.exception()))
        yield
        if task:
            task.cancel()

    app = FastAPI(title="AI Desk Companion Simulator API", version="1.0.0", lifespan=lifespan)
    rt = Runtime(m.Database(path))
    assistant = Assistant(rt)
    app.state.rt, app.state.assistant = rt, assistant
    generating: dict[int, asyncio.Task] = {}
    voice_log: deque = deque(maxlen=50)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD", "OPTIONS") and origin and origin not in origins:
            return JSONResponse({"detail": "origin not allowed", "code": "forbidden_origin"}, 403)
        limit_bytes = 1_500_000 if request.url.path == "/api/camera/analyze-image" else 256_000
        if int(request.headers.get("content-length") or 0) > limit_bytes:
            return JSONResponse({"detail": "request too large", "code": "too_large"}, 413)
        started = time.perf_counter()
        response = await call_next(request)
        ms = (time.perf_counter() - started) * 1000
        rt.engine.host["api_latency"] = round(rt.engine.host["api_latency"] * 0.8 + ms * 0.2, 2)
        return response

    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["content-type"])
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])

    @app.exception_handler(CommandError)
    async def command_error(_, exc: CommandError):
        status = {"not_found": 404, "estop_active": 409, "body_undocked": 409, "replay_active": 409,
                  "camera_blocked": 409, "mic_disabled": 409, "collision": 409, "body_disconnected": 409,
                  "privacy_switch": 409, "stale_command": 409, "duplicate_command": 409,
                  "not_seen": 409, "mobility_disabled": 409, "hand_full": 409, "too_big": 409, "unreachable": 409,
                  "empty_hand": 409, "no_space": 409, "no_vision_model": 409, "local_model": 502}.get(exc.code, 422)
        rt.engine.log("rejected", f"Command rejected: {exc}", "warning")
        rt.flush_events()
        return JSONResponse({"detail": str(exc), "code": exc.code}, status)

    def limit(key: str, count: int, window: float = 1.0):
        if not rt.limiter.allow(key, count, window):
            raise HTTPException(429, "rate limit exceeded")

    def run(name: str, params: dict | None = None, bucket: str = "motion"):
        limit(bucket, 40)
        rt.execute(name, params)
        return rt.engine.snapshot()

    api = APIRouter(prefix="/api")

    @api.get("/health")
    async def health():
        return {"status": "ok", "simulated": True, "timestep": DT, "clients": len(rt.clients)}

    @api.get("/state")
    async def state():
        return rt.engine.snapshot()

    @api.get("/robot/model")
    async def robot_model():
        return {"joints": {n: {"min": lo, "max": hi, "neutral": d} for n, (lo, hi, d) in model.JOINT_SPECS.items()},
                "gestures": list(model.GESTURES), "upper_link_mm": model.UPPER_LEN, "forearm_link_mm": model.FOREARM_LEN,
                "gripper_gap_mm": [model.GAP_CLOSED, model.GAP_OPEN]}

    # control ----------------------------------------------------------------
    @api.post("/control/drive")
    async def drive(b: Drive):
        return run("drive", b.model_dump(), "drive")

    @api.post("/control/stop")
    async def stop():
        rt.execute("stop")
        return rt.engine.snapshot()

    @api.post("/control/estop")
    async def estop():                        # never rate limited
        rt.execute("estop")
        for t in generating.values():
            t.cancel()
        return rt.engine.snapshot()

    @api.post("/control/estop/release")
    async def release():
        return run("release_estop", bucket="release")

    @api.post("/control/reset-position")
    async def reset_position():
        return run("reset_position")

    @api.post("/control/drop")
    async def drop(b: DropIn):
        return run("drop", b.model_dump())

    @api.post("/control/head")
    async def head(b: HeadIn):
        return run("head", b.model_dump())

    @api.post("/joints/{name}")
    async def joint(name: str, b: JointIn):
        return run("set_joint", {"joint": name, "angle": b.angle})

    @api.post("/joints/{name}/fault")
    async def joint_fault(name: str, b: FaultIn):
        return run("joint_fault", {"joint": name, "fault": b.fault}, "config")

    @api.get("/joints/{name}/history")
    async def joint_history(name: str):
        if name not in rt.engine.joints:
            raise HTTPException(404, "unknown joint")
        return list(rt.engine.joints[name].history)

    @api.post("/pose")
    async def pose(b: PoseIn):
        return run("pose", b.model_dump())

    @api.post("/gestures/{name}")
    async def gesture(name: str):
        return run("gesture", {"name": name})

    @api.get("/poses")
    async def poses():
        return rt.setting("custom_poses", {})

    @api.post("/poses")
    async def save_pose(b: CustomPose):
        for n, a in b.targets.items():
            rt.engine._check_joint(n, a)
        saved = rt.setting("custom_poses", {})
        if b.name not in saved and len(saved) >= 30:
            raise HTTPException(422, "pose library is full (30)")
        saved[b.name] = b.targets
        rt.save_setting("custom_poses", saved)
        rt.changed("poses")
        return saved

    @api.delete("/poses/{name}")
    async def delete_pose(name: str):
        saved = rt.setting("custom_poses", {})
        saved.pop(name, None)
        with rt.db.session.begin() as s:
            s.merge(m.Setting(key="custom_poses", value=saved))
        rt.changed("poses")
        return saved

    @api.post("/objects/{oid}")
    async def move_object(oid: str, b: ObjectIn):
        return run("move_object", {"id": oid, **b.model_dump()}, "config")

    # simulation ---------------------------------------------------------------
    @api.post("/simulation/config")
    async def config(b: Changes):
        return run("config", {"changes": b.changes}, "config")

    @api.post("/simulation/pause")
    async def pause(b: PauseIn):
        return run("pause", b.model_dump(), "config")

    @api.post("/simulation/step")
    async def step(b: StepIn):
        if not rt.engine.paused:
            raise HTTPException(409, "pause the simulation before single-stepping")
        rt.engine.step(b.steps)
        rt.flush_events()
        rt.broadcast("state", rt.engine.snapshot())
        rt.broadcast("sensors", rt.engine.sensor_list())
        return rt.engine.snapshot()

    @api.post("/simulation/reset")
    async def reset(b: ResetIn):
        limit("config", 40)
        rt.engine.recording = rt.engine.replay = None
        rt.engine.reset(b.scenario)
        rt.history.clear()
        rt.flush_events()
        rt.broadcast("state", rt.engine.snapshot())
        return rt.engine.snapshot()

    @api.post("/simulation/record/start")
    async def record_start():
        rt.engine.start_recording()
        rt.flush_events()
        return {"recording": True}

    @api.post("/simulation/record/stop")
    async def record_stop():
        rec = rt.engine.stop_recording()
        rid = max(rt.recordings, default=0) + 1
        rt.recordings[rid] = rec
        for old in sorted(rt.recordings)[:-10]:
            del rt.recordings[old]
        rt.flush_events()
        rt.changed("recordings")
        return {"id": rid}

    @api.get("/simulation/recordings")
    async def recordings():
        return [{"id": i, "duration": round((r["end_step"] - r["start_step"]) * DT, 2),
                 "commands": len(r["commands"])} for i, r in rt.recordings.items()]

    @api.post("/simulation/replay/{rid}")
    async def replay(rid: int):
        if rid not in rt.recordings:
            raise HTTPException(404, "unknown recording")
        rt.engine.start_replay(rt.recordings[rid])
        rt.flush_events()
        return {"replaying": True}

    @api.post("/simulation/replay-stop")
    async def replay_stop():
        return run("stop_replay", bucket="config")

    # sensors / telemetry ------------------------------------------------------
    @api.get("/sensors")
    async def sensors():
        return rt.engine.sensor_list()

    @api.get("/sensors/{sid}/history")
    async def sensor_history(sid: str):
        if sid not in rt.engine.sensors:
            raise HTTPException(404, "unknown sensor")
        return [{"t": t, "value": v} for t, v in rt.engine.sensors[sid].history]

    @api.post("/sensors/{sid}")
    async def sensor_config(sid: str, b: SensorIn):
        run("sensor", {"id": sid, **b.model_dump(exclude_none=True)}, "config")
        return rt.engine.sensors[sid].to_dict()

    @api.post("/sensors/{sid}/calibrate")
    async def calibrate(sid: str):
        run("calibrate", {"id": sid}, "config")
        return rt.engine.sensors[sid].to_dict()

    @api.get("/telemetry/history")
    async def history():
        return list(rt.history)

    @api.get("/telemetry/settings")
    async def telemetry_settings():
        return {"interval": rt.telemetry_interval}

    @api.post("/telemetry/settings")
    async def telemetry_configure(b: TelemetryIn):
        rt.telemetry_interval = b.interval
        rt.save_setting("telemetry", b.model_dump())
        return b

    @api.get("/telemetry/export")
    async def export(format: Literal["json", "csv"] = "json"):
        rt.persist_snapshot()
        with rt.db.session() as s:
            rows = [r.to_dict() for r in s.query(m.TelemetrySample).order_by(m.TelemetrySample.id)]
        headers = {"Content-Disposition": f"attachment; filename=telemetry.{format}"}
        if format == "json":
            return JSONResponse({"simulated": True, "samples": rows}, headers=headers)
        flat = [{"timestamp": r["timestamp"], "sim_time": r["sim_time"], "simulated": True,
                 **{f"robot.{k}": v for k, v in r["data"]["robot"].items()},
                 **{f"joint.{k}": v for k, v in r["data"]["joints"].items()},
                 **{f"sensor.{k}": v for k, v in r["data"]["sensors"].items()}} for r in rows]
        out = io.StringIO()
        writer = csv.DictWriter(out, fieldnames=list(dict.fromkeys(k for r in flat for k in r)))
        writer.writeheader()
        writer.writerows(flat)
        return Response(out.getvalue(), media_type="text/csv", headers=headers)

    @api.get("/events")
    async def events(limit_: int = 200, severity: str | None = None, type: str | None = None):
        with rt.db.session() as s:
            q = s.query(m.EventRow)
            if severity:
                q = q.filter(m.EventRow.severity == severity)
            if type:
                q = q.filter(m.EventRow.type == type)
            return [r.to_dict() for r in q.order_by(m.EventRow.id.desc()).limit(max(1, min(limit_, 1000)))]

    @api.get("/events/export")
    async def events_export():
        with rt.db.session() as s:
            lines = [f"{r.timestamp} [{r.severity.upper()}] {r.type}: {r.message}"
                     for r in s.query(m.EventRow).order_by(m.EventRow.id)]
        return Response("\n".join(lines) + "\n", media_type="text/plain",
                        headers={"Content-Disposition": "attachment; filename=simulator.log"})

    # device / audio / camera --------------------------------------------------
    @api.post("/device")
    async def device(b: DeviceIn):
        return run("device", b.model_dump(exclude_none=True), "config")

    @api.get("/device")
    async def device_info():
        return {"simulated": True,
                "head": {"compute": "Raspberry Pi 5, 8 GB (virtual)", "camera": "Camera Module 3 (virtual)",
                         "microphone": "Mic array (virtual)", "firmware": "head-sim 1.0.0", "battery_wh": 18.5},
                "body": {"controller": "ESP32-S3 (virtual)", "actuators": "6 x servo (virtual)",
                         "firmware": "body-sim 1.0.0", "battery_wh": 9.6, "link": "Dock connector (virtual)"}}

    @api.post("/audio/config")
    async def audio(b: Changes):
        return run("audio", {"changes": b.changes}, "config")

    @api.post("/audio/utterance")
    async def utterance(b: UtteranceIn):
        return run("utterance", {"text": b.text}, "config")

    @api.post("/camera/config")
    async def camera(b: Changes):
        return run("camera", {"changes": b.changes}, "config")

    @api.post("/camera/capture")
    async def capture(b: CaptureIn):
        limit("capture", 10)
        result = rt.engine.capture(b.mode, b.object_id)
        rt.flush_events()
        return result

    # awareness / safety ----------------------------------------------------
    @api.post("/presence")
    async def presence(b: PresenceIn):
        return run("presence", b.model_dump(exclude_none=True), "presence")

    @api.post("/awareness/advance")
    async def advance(b: MinutesIn):
        return run("advance_time", b.model_dump(), "config")

    @api.post("/awareness/checkins/{cid}")
    async def checkin(cid: int, b: CheckinIn):
        return run("checkin", {"id": cid, "action": b.action}, "config")

    @api.post("/hardware/privacy-switch")
    async def privacy_switch(b: OnIn):
        return run("privacy_switch", b.model_dump(), "config")

    @api.post("/link")
    async def link(b: FaultFlag):
        return run("link", b.model_dump(), "config")

    @api.get("/body/status")
    async def body_status():
        return rt.adapter.status()

    @api.post("/body/command")
    async def body_command(b: IntentIn):
        limit("motion", 40)
        return rt.adapter.send_intent(b.id, b.intent, b.issued_at, b.ttl_ms)

    @api.get("/calibration")
    async def calibration_info():
        return rt.engine.calibration

    @api.post("/calibration/reload")
    async def calibration_reload():
        limit("config", 40)
        try:
            rt.engine.calibration = calibration.load()
        except calibration.CalibrationError as exc:
            raise HTTPException(422, str(exc)) from exc
        rt.engine.recording = rt.engine.replay = None
        rt.engine.reset(rt.engine.scenario)
        rt.flush_events()
        return rt.engine.calibration

    @api.get("/voice/latency")
    async def voice_latency():
        return list(voice_log)

    @api.post("/camera/analyze-image")
    async def analyze_image(b: ImageIn):
        """A real webcam frame, analysed by a vision model on this computer."""
        limit("vision", 6, 60)
        if rt.engine.privacy_switch:
            raise CommandError("the physical privacy switch is on", "privacy_switch")
        return await assistant.describe_image(b.image, b.prompt)

    @api.post("/objects/{oid}/grab")
    async def grab(oid: str):
        limit("motion", 40)
        return {"summary": rt.execute("grab", {"object_id": oid})}

    @api.post("/manipulation/place")
    async def place(b: PlaceIn):
        limit("motion", 40)
        return {"summary": rt.execute("place", b.model_dump(exclude_none=True))}

    @api.post("/objects/{oid}/locate")
    async def locate(oid: str):
        limit("motion", 40)
        return {"summary": rt.execute("locate", {"object_id": oid})}

    @api.get("/recap")
    async def recap():
        return {"summary": assistant.tools.recap()}

    # AI -------------------------------------------------------------------
    @api.get("/ai/settings")
    async def ai_settings():
        return await assistant.status()

    @api.post("/ai/settings")
    async def ai_configure(b: AIConfigIn):
        limit("ai-config", 10, 60)
        assistant.configure(**b.model_dump())
        rt.changed("ai")
        return await assistant.status()

    @api.get("/ai/tools")
    async def ai_tools():
        return assistant.tools.schemas()

    @api.get("/ai/requests")
    async def ai_requests():
        with rt.db.session() as s:
            return [r.to_dict() for r in s.query(m.AIRequest).order_by(m.AIRequest.id.desc()).limit(50)]

    @api.post("/ai/chat")
    async def chat(b: ChatIn):
        limit("ai", 20, 60)
        memory = rt.setting("preferences", {"memory": True})["memory"]
        with rt.db.session.begin() as s:
            conv = s.get(m.Conversation, b.conversation_id) if b.conversation_id else None
            if b.conversation_id and not conv:
                raise HTTPException(404, "unknown conversation")
            if not conv:
                conv = m.Conversation(title=b.message[:60])
                s.add(conv)
                s.flush()
            history = [{"role": r.role, "content": r.content} for r in s.query(m.Message)
                       .filter_by(conversation_id=conv.id).order_by(m.Message.id)] if memory else []
            s.add(m.Message(conversation_id=conv.id, role="user", content=b.message))
        cid = conv.id
        if cid in generating:
            raise HTTPException(409, "a reply is already being generated")
        rt.changed("conversations")

        async def generate():
            def voice(value):
                rt.engine.audio["assistant_state"] = value
            try:
                voice("thinking")
                def stream(piece: str):
                    voice("speaking")
                    rt.broadcast("ai.delta", {"conversation_id": cid, "text": piece})

                result = await assistant.reply(b.message, history, stream)
                if not result["streamed"]:
                    voice("speaking")
                    words = result["text"].split(" ")
                    for i in range(0, len(words), 3):   # tool replies are delivered in chunks
                        rt.broadcast("ai.delta", {"conversation_id": cid, "text": " ".join(words[i:i + 3]) + " "})
                        await asyncio.sleep(0.03)
                return result
            finally:
                voice("idle")

        task = asyncio.create_task(generate())
        generating[cid] = task
        try:
            result = await task
        except asyncio.CancelledError:
            rt.broadcast("ai.done", {"conversation_id": cid, "cancelled": True})
            return {"conversation_id": cid, "cancelled": True, "text": "", "tools": []}
        finally:
            generating.pop(cid, None)
        with rt.db.session.begin() as s:
            s.add(m.Message(conversation_id=cid, role="assistant", content=result["text"], tools=result["tools"]))
            s.add(m.AIRequest(provider=result["provider"], model=result["model"], prompt=b.message,
                              response=result["text"], tools=result["tools"], latency_ms=result["latency_ms"],
                              tokens=result["tokens"], error=result["error"]))
        rt.flush_events()
        rt.broadcast("ai.done", {"conversation_id": cid, "cancelled": False})
        rt.changed("conversations", "ai-requests")
        return {"conversation_id": cid, "cancelled": False, **result}

    @api.post("/ai/cancel/{cid}")
    async def cancel(cid: int):
        task = generating.get(cid)
        if task:
            task.cancel()
        return {"cancelled": bool(task)}

    @api.post("/ai/summarize")
    async def summarize(b: TextIn):
        return {"summary": summarise(b.text), "provider": "mock (extractive)"}

    @api.get("/conversations")
    async def conversations():
        with rt.db.session() as s:
            return [r.to_dict() for r in s.query(m.Conversation).order_by(m.Conversation.id.desc())]

    @api.get("/conversations/{cid}/messages")
    async def messages(cid: int):
        with rt.db.session() as s:
            if not s.get(m.Conversation, cid):
                raise HTTPException(404, "unknown conversation")
            return [r.to_dict() for r in s.query(m.Message).filter_by(conversation_id=cid).order_by(m.Message.id)]

    @api.delete("/conversations/{cid}", status_code=204)
    async def delete_conversation(cid: int):
        with rt.db.session.begin() as s:
            s.query(m.Message).filter_by(conversation_id=cid).delete()
            s.query(m.Conversation).filter_by(id=cid).delete()
        rt.changed("conversations")

    # CRUD ---------------------------------------------------------------------
    def crud(path: str, table, schema: type[BaseModel]):
        def get(s, rid):
            row = s.get(table, rid)
            if not row:
                raise HTTPException(404, "not found")
            return row

        def check_refs(s, data):
            if data.get("project_id") and not s.get(m.Project, data["project_id"]):
                raise HTTPException(422, "unknown project")

        async def list_():
            with rt.db.session() as s:
                return [r.to_dict() for r in s.query(table).order_by(table.id.desc())]

        async def create(body: schema):
            with rt.db.session.begin() as s:
                check_refs(s, body.model_dump())
                row = table(**body.model_dump())
                s.add(row)
            rt.changed(path)
            return row.to_dict()

        async def update(rid: int, body: schema):
            with rt.db.session.begin() as s:
                row = get(s, rid)
                data = body.model_dump(exclude_unset=True)
                check_refs(s, data)
                for k, v in data.items():
                    setattr(row, k, v)
            rt.changed(path)
            return row.to_dict()

        async def delete(rid: int):
            with rt.db.session.begin() as s:
                s.delete(get(s, rid))
            rt.changed(path)

        # Postponed annotations cannot see the local `schema`, so bind the model explicitly.
        create.__annotations__["body"] = update.__annotations__["body"] = schema
        api.add_api_route(f"/{path}", list_, methods=["GET"], name=f"list_{path}")
        api.add_api_route(f"/{path}", create, methods=["POST"], status_code=201, name=f"create_{path}")
        api.add_api_route(f"/{path}/{{rid}}", update, methods=["PUT"], name=f"update_{path}")
        api.add_api_route(f"/{path}/{{rid}}", delete, methods=["DELETE"], status_code=204, name=f"delete_{path}")

    crud("context", m.WorkContext, ContextIn)
    crud("projects", m.Project, ProjectIn)
    crud("tasks", m.Task, TaskIn)
    crud("notes", m.Note, NoteIn)
    crud("reminders", m.Reminder, ReminderIn)

    @api.get("/focus")
    async def focus_list():
        with rt.db.session() as s:
            return [r.to_dict() for r in s.query(m.FocusSession).order_by(m.FocusSession.id.desc()).limit(50)]

    @api.post("/focus", status_code=201)
    async def focus_start(b: FocusIn):
        with rt.db.session.begin() as s:
            row = m.FocusSession(**b.model_dump())
            s.add(row)
        rt.changed("focus")
        return row.to_dict()

    @api.post("/focus/{rid}/end")
    async def focus_end(rid: int, b: FocusEnd):
        with rt.db.session.begin() as s:
            row = s.get(m.FocusSession, rid)
            if not row:
                raise HTTPException(404, "not found")
            row.ended_at, row.completed = m.now(), b.completed
        rt.changed("focus")
        return row.to_dict()

    default_prefs = {"paired": False, "device_name": "My Companion", "user_name": "", "memory": True, "notifications": True,
                     "voice_replies": False, "speech_recognition": False}

    @api.get("/preferences")
    async def preferences():
        return rt.setting("preferences", default_prefs)

    @api.post("/preferences")
    async def set_preferences(b: Prefs):
        for k, v in b.values.items():
            if k not in default_prefs or type(v) is not type(default_prefs[k]):
                raise HTTPException(422, f"invalid preference '{k}'")
        value = {**rt.setting("preferences", default_prefs), **b.values}
        rt.save_setting("preferences", value)
        rt.changed("preferences")
        return value

    @api.get("/data/export")
    async def data_export():
        tables = (m.WorkContext, m.Project, m.Task, m.Note, m.Reminder, m.FocusSession, m.Conversation, m.Message)
        with rt.db.session() as s:
            data = {t.__tablename__: [r.to_dict() for r in s.query(t)] for t in tables}
        return JSONResponse(data, headers={"Content-Disposition": "attachment; filename=companion-data.json"})

    @api.delete("/data/conversations", status_code=204)
    async def clear_memory():
        with rt.db.session.begin() as s:
            s.query(m.Message).delete()
            s.query(m.Conversation).delete()
            s.query(m.WorkContext).delete()
        rt.changed("conversations")

    voice_tasks: set[asyncio.Task] = set()

    async def voice_turn(text: str):
        started = time.perf_counter()
        try:
            with rt.db.session() as s:
                row = s.query(m.Conversation).filter_by(title="Voice session").order_by(m.Conversation.id.desc()).first()
            result = await chat(ChatIn(message=text, conversation_id=row.id if row else None))
            if not row:
                with rt.db.session.begin() as s:
                    s.get(m.Conversation, result["conversation_id"]).title = "Voice session"
                rt.changed("conversations")
            voice_log.append({"sim_time": round(rt.engine.time, 1), "transcript": text,
                              "ai_ms": result.get("latency_ms"), "total_ms": round((time.perf_counter() - started) * 1000)})
            rt.changed("voice")
        except (HTTPException, CommandError) as exc:
            rt.engine.log("wake", f"Voice request dropped: {getattr(exc, 'detail', exc)}", "warning")

    def start_voice(text: str):
        task = asyncio.get_running_loop().create_task(voice_turn(text))
        voice_tasks.add(task)
        task.add_done_callback(voice_tasks.discard)

    rt.on_speech = start_voice
    app.include_router(api)

    @app.websocket("/ws")
    async def ws(socket: WebSocket):
        origin = socket.headers.get("origin")
        if origin and origin not in origins:
            await socket.close(code=4403)
            return
        await socket.accept()
        queue: asyncio.Queue = asyncio.Queue(maxsize=120)

        def send(type_, data):
            queue.put_nowait(json.dumps({"v": 1, "type": type_, "ts": time.time(), "data": data}))

        send("hello", {"timestep": DT, "simulated": True})
        send("state", rt.engine.snapshot())
        send("sensors", rt.engine.sensor_list())
        rt.clients.add(queue)
        rt.engine.log("connection", f"Client connected ({len(rt.clients)} active)")

        async def writer():
            while True:
                await socket.send_text(await queue.get())

        writing = asyncio.create_task(writer())
        drove = False
        try:
            while True:
                raw = await socket.receive_text()
                try:
                    msg = json.loads(raw[:2000])
                    if msg.get("type") == "ping":
                        rt.broadcast("pong", {"id": msg.get("id")})
                    elif msg.get("type") == "drive" and rt.limiter.allow(f"ws-drive-{id(socket)}", 40, 1):
                        d = Drive.model_validate(msg.get("data", {}))
                        rt.engine.execute("drive", d.model_dump())
                        drove = bool(d.linear or d.angular)
                except CommandError as exc:
                    rt.broadcast("error", {"detail": str(exc), "code": exc.code})
                except (ValueError, AttributeError):
                    rt.broadcast("error", {"detail": "invalid message", "code": "bad_message"})
        except WebSocketDisconnect as exc:
            if exc.code not in (1000, 1001, 1005):
                rt.engine.log("connection", f"Client connection lost (code {exc.code})", "warning")
        finally:
            rt.clients.discard(queue)
            writing.cancel()
            if drove and not rt.engine.replay:
                rt.engine.execute("drive", {})

    mesh = ROOT / "data" / "robot-mesh"
    if mesh.exists():
        app.mount("/assets/robot", StaticFiles(directory=mesh), name="robot-mesh")
    return app
