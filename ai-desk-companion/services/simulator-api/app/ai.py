"""AI layer, fully on-device: restricted tool registry, a trained command model, a local Ollama model for
conversation, and a rule-based mock.

No provider can set arbitrary joint angles: motion is limited to named gestures
and gripper open/close, all routed through the engine's command validation."""
from __future__ import annotations
import datetime as dt
import json
import re
import time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from simulation.brain import ollama
from simulation.brain.router import MODEL_PATH, Router
from simulation.engine.engine import CommandError
from simulation.robot.model import JAW_OPEN_DEG

from training.build_llm import SYSTEM

from . import db as m

DEFAULT_MODEL = "desk-companion"
DEFAULT_SETTINGS = {"provider": "local", "model": DEFAULT_MODEL, "vision_model": "gemma3:4b"}
CHAT_SYSTEM = SYSTEM
Gesture = Literal["neutral", "wave_left", "wave_right", "wave_both", "point", "point_left", "point_right", "reach", "nudge"]
Side = Literal["left", "right", "both"]


class Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoArgs(Args):
    pass


class CaptureArgs(Args):
    mode: Literal["identify", "read_document", "explain_diagram", "describe_scene"] = "describe_scene"
    object_id: str | None = None


class GestureArgs(Args):
    name: Gesture


class GripArgs(Args):
    side: Side = "both"


class TaskArgs(Args):
    title: str = Field(min_length=1, max_length=200)
    due_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class NoteArgs(Args):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(default="", max_length=8000)


class FocusArgs(Args):
    minutes: int = Field(default=25, ge=1, le=180)
    label: str = Field(default="Focus", max_length=120)


class ContextArgs(Args):
    text: str = Field(min_length=1, max_length=500)


def recent_context(rt, limit=5) -> list[str]:
    today = m.now()[:10]
    with rt.db.session() as s:
        rows = s.query(m.WorkContext).order_by(m.WorkContext.id.desc()).limit(limit).all()
    return [r.text for r in rows if r.created_at.startswith(today)]


class LocateArgs(Args):
    object_id: str = Field(max_length=30)


def router_path():
    return MODEL_PATH


class Tools:
    def __init__(self, rt):
        self.rt = rt
        self.registry = {
            "capture_virtual_image": ("Capture an image with the virtual camera", CaptureArgs, self.capture),
            "analyze_virtual_scene": ("Analyse the virtual camera view", CaptureArgs, self.capture),
            "run_gesture": ("Run an approved arm gesture", GestureArgs, self.gesture),
            "open_gripper": ("Open gripper(s)", GripArgs, lambda a: self.grip(a, JAW_OPEN_DEG)),
            "close_gripper": ("Close gripper(s)", GripArgs, lambda a: self.grip(a, 0.0)),
            "create_task": ("Create a to-do task", TaskArgs, self.task),
            "save_note": ("Save a note", NoteArgs, self.note),
            "start_focus_session": ("Start a focus timer", FocusArgs, self.focus),
            "get_sensor_status": ("Read simulated sensors", NoArgs, self.sensor_status),
            "get_robot_status": ("Read virtual robot status", NoArgs, self.robot_status),
            "remember_context": ("Remember what the user is working on today", ContextArgs, self.remember),
            "recall_context": ("Recall what the user said they were working on today", NoArgs, self.recall),
            "get_desk_time": ("Time the user has been at the desk", NoArgs, self.desk_time),
            "pick_up_object": ("Pick up a small desk object (simulator only)", LocateArgs,
                               lambda a: self.rt.execute("grab", {"object_id": a.object_id}, source="ai")),
            "put_down_object": ("Put the held object down on a free desk spot", NoArgs,
                                lambda _: self.rt.execute("place", {}, source="ai")),
            "locate_object": ("Point at a desk object the camera has seen", LocateArgs, self.locate),
            "recap_day": ("Summarise today's work session", NoArgs, self.recap),
        }

    def schemas(self):
        return [{"type": "function", "function": {"name": n, "description": d, "parameters": a.model_json_schema()}}
                for n, (d, a, _) in self.registry.items()]

    def call(self, name: str, arguments: dict) -> dict:
        record = {"name": name, "arguments": arguments, "ok": False, "result": ""}
        if name not in self.registry:
            record["result"] = "Rejected: tool is not in the registry."
            return record
        _, schema, fn = self.registry[name]
        try:
            record["result"] = fn(schema.model_validate(arguments))
            record["ok"] = True
        except ValidationError as exc:
            record["result"] = "Rejected: invalid arguments (" + exc.errors()[0]["msg"] + ")"
        except CommandError as exc:
            record["result"] = f"Rejected: {exc}"
        self.rt.engine.log("ai.tool", f"AI tool {name}: {'ok' if record['ok'] else 'rejected'}",
                           "info" if record["ok"] else "warning")
        self.rt.flush_events()
        return record

    def capture(self, a: CaptureArgs):
        return self.rt.engine.capture(a.mode, a.object_id)["summary"]

    def gesture(self, a: GestureArgs):
        self.rt.execute("gesture", {"name": a.name}, source="ai")
        return f"Gesture '{a.name}' started."

    def grip(self, a: GripArgs, angle: float):
        sides = ("left", "right") if a.side == "both" else (a.side,)
        self.rt.execute("pose", {"targets": {f"{s}_gripper": angle for s in sides}, "label": "gripper"}, source="ai")
        return f"{'Opening' if angle else 'Closing'} {a.side} gripper."

    def _add(self, row, key):
        with self.rt.db.session.begin() as s:
            s.add(row)
        self.rt.changed(key)
        return row

    def task(self, a: TaskArgs):
        self._add(m.Task(title=a.title, due_date=a.due_date), "tasks")
        return f"Task created: {a.title}"

    def note(self, a: NoteArgs):
        self._add(m.Note(title=a.title, content=a.content), "notes")
        return f"Note saved: {a.title}"

    def focus(self, a: FocusArgs):
        self._add(m.FocusSession(minutes=a.minutes, label=a.label), "focus")
        return f"{a.minutes}-minute focus session started."

    def remember(self, a):
        if not self.rt.setting("preferences", {"memory": True})["memory"]:
            raise CommandError("conversation memory is turned off in Settings", "memory_off")
        self._add(m.WorkContext(text=a.text), "context")
        return f"Noted: you're working on {a.text}."

    def recall(self, _):
        items = recent_context(self.rt)
        return ("Earlier today you were working on: " + "; ".join(reversed(items)) + ".") if items else \
            "I don't have any work context from today."

    def desk_time(self, _):
        a = self.rt.engine.awareness.to_dict()
        return f"You've been at your desk for {a['desk_minutes']:.0f} minutes since your last break (virtual presence)."

    def locate(self, a):
        return self.rt.execute("locate", {"object_id": a.object_id}, source="ai")

    def recap(self, _=None):
        today = m.now()[:10]
        with self.rt.db.session() as s:
            done = [t.title for t in s.query(m.Task).filter(m.Task.completed.is_(True)) if t.created_at.startswith(today)]
            open_ = s.query(m.Task).filter(m.Task.completed.is_(False)).count()
            focus = [f for f in s.query(m.FocusSession).filter(m.FocusSession.completed.is_(True)) if f.started_at.startswith(today)]
        context = recent_context(self.rt, 8) if self.rt.setting("preferences", {"memory": True})["memory"] else []
        a = self.rt.engine.awareness
        return " ".join(filter(None, [
            f"You worked on: {'; '.join(reversed(context))}." if context else "No work topics were noted today.",
            f"{len(focus)} focus session(s), {sum(f.minutes for f in focus)} minutes.",
            f"Tasks finished: {', '.join(done[:5])}." if done else "No tasks finished yet.",
            f"{open_} still open.",
            f"{a.desk_s / 60:.0f} minutes at the desk since your last break."]))

    def sensor_status(self, _):
        e = self.rt.engine
        faulty = [c.label for c in e.sensors.values() if c.status in ("fault", "offline")]
        v = lambda k: e.sensors[k].value
        return (f"Simulated readings: front distance {v('proximity.front')} cm, Pi {v('temperature.pi')} °C, "
                f"head battery {v('battery.head.charge')} %. " +
                (f"Faults: {', '.join(faulty)}." if faulty else "No sensor faults."))

    def robot_status(self, _):
        r = self.rt.engine.snapshot()
        return (f"{r['robot']['activity']}; head {'docked' if r['robot']['docked'] else 'detached'}; head battery "
                f"{r['batteries']['head']['charge']:.0f}%, body {r['batteries']['body']['charge']:.0f}%.")


def summarise(text: str, sentences: int = 3) -> str:
    """Offline extractive summary: highest scoring sentences, original order."""
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+|\n+", text) if p.strip()]
    if len(parts) <= sentences:
        return " ".join(parts)
    freq: dict[str, int] = {}
    for w in re.findall(r"[a-z]{4,}", text.lower()):
        freq[w] = freq.get(w, 0) + 1
    score = lambda p: sum(freq[w] for w in re.findall(r"[a-z]{4,}", p.lower())) / (len(p.split()) + 4)
    keep = sorted(sorted(range(len(parts)), key=lambda i: -score(parts[i]))[:sentences])
    return " ".join(parts[i] for i in keep)


def mock_plan(prompt: str, objects) -> tuple[list[tuple[str, dict]], str | None]:
    """Deterministic intent matching. Returns (tool calls, fixed reply or None)."""
    p = prompt.lower().strip()
    if m_ := re.match(r"(?:please )?(?:create|add|new)(?: a)? task:?\s+(.+)|remind me to\s+(.+)", p):
        title = prompt.strip()[m_.start(m_.lastindex):].strip().rstrip(".")
        args = {"title": title[:200]}
        if title.lower().endswith(" tomorrow"):
            args = {"title": title[:-9][:200], "due_date": str(dt.date.today() + dt.timedelta(days=1))}
        return [("create_task", args)], None
    if m_ := re.match(r"(?:please )?(?:save|take|make|add)(?: a)? note:?\s+(.+)", p, re.S):
        body = prompt.strip()[m_.start(1):]
        return [("save_note", {"title": body.split(".")[0][:60], "content": body})], None
    if "focus" in p or "pomodoro" in p:
        mins = re.search(r"(\d+)\s*(?:min|m\b)", p)
        return [("start_focus_session", {"minutes": min(180, max(1, int(mins.group(1)))) if mins else 25})], None
    if m_ := re.match(r"(?:i'm|i am) (?:now )?working on\s+(.+)", p):
        return [("remember_context", {"text": prompt.strip()[m_.start(1):].rstrip(".")[:500]})], None
    if re.search(r"what (was|am) i (working on|doing)", p):
        return [("recall_context", {})], None
    if re.search(r"how long .*(desk|sitting|working)", p):
        return [("get_desk_time", {})], None
    if re.search(r"\bput\b.*\bdown\b", p):
        return [("put_down_object", {})], None
    if re.search(r"\b(pick up|grab|fetch)\b", p):
        found = next((o.id for o in objects if o.id in p or o.name.lower() in p), None)
        if found:
            return [("pick_up_object", {"object_id": found})], None
    if re.search(r"recap|summari[sz]e my day|daily summary", p):
        return [("recap_day", {})], None
    if (where := re.search(r"where(?:'s| is| did i leave)|\bfind\b", p)) and where:
        found = next((o.id for o in objects if o.id in p or o.name.lower() in p), None)
        if found:
            return [("locate_object", {"object_id": found})], None
    side = "left" if "left" in p else "right" if "right" in p else "both"
    if "point" in p and side != "both":
        return [("run_gesture", {"name": f"point_{side}"})], None
    if re.search(r"\b(open|close)\b.*\b(grip|gripper|grippers|hand|hands)\b", p):
        return [("open_gripper" if "open" in p else "close_gripper", {"side": side})], None
    if "wave" in p:
        return [("run_gesture", {"name": f"wave_{side}"})], None
    for word in ("point", "nudge", "reach", "neutral"):
        if re.search(rf"\b{word}\b", p):
            return [("run_gesture", {"name": word})], None
    target = next((o.id for o in objects if o.id in p or o.name.lower() in p), None)
    if re.search(r"\bread\b", p):
        return [("analyze_virtual_scene", {"mode": "read_document", **({"object_id": target} if target else {})})], None
    if "diagram" in p or "figure" in p:
        return [("analyze_virtual_scene", {"mode": "explain_diagram"})], None
    if re.search(r"what (is|do you see)|identify|look at|describe|see", p):
        return [("analyze_virtual_scene", {"mode": "identify" if target else "describe_scene",
                                           **({"object_id": target} if target else {})})], None
    if "sensor" in p or "temperature" in p or "distance" in p:
        return [("get_sensor_status", {})], None
    if "battery" in p or "status" in p or "how are you" in p:
        return [("get_robot_status", {})], None
    if re.match(r"(hi|hello|hey)\b", p):
        return [], "Hello. I'm your desk companion, running in offline mock mode. Ask me to wave, look at the desk, or add a task."
    if "time" in p:
        return [], f"It is {dt.datetime.now():%H:%M}."
    if "date" in p or "today" in p:
        return [], f"Today is {dt.date.today():%A, %d %B %Y}."
    if "who are you" in p or "what can you do" in p or "help" in p:
        return [], ("I can wave, point, nudge, open or close my grippers, describe the virtual desk, read the sample "
                    "notebook, create tasks and notes, and start focus sessions.")
    if p.startswith("summarise") or p.startswith("summarize"):
        return [], summarise(prompt.split(":", 1)[-1])
    return [], ("Offline mock mode only handles simple requests. Try \"what do you see?\", \"wave\", "
                "\"add task: review notes\" or \"start a 25 minute focus session\". Switch to the local model for open questions.")


class Assistant:
    def __init__(self, rt):
        self.rt, self.tools, self.router = rt, Tools(rt), Router()

    def settings(self) -> dict:
        saved = self.rt.setting("ai", DEFAULT_SETTINGS)
        if saved["provider"] not in ("local", "mock"):      # settings saved by an older version
            saved = dict(DEFAULT_SETTINGS)
        return saved

    async def status(self) -> dict:
        available = await ollama.models()
        metrics = router_path().parent / "metrics.json"
        return {**self.settings(), "available_models": available, "router_ready": self.router.ready,
                "router_metrics": json.loads(metrics.read_text()) if metrics.exists() else None,
                "cloud_requests": 0}

    def configure(self, provider=None, model=None, vision_model=None):
        current = self.settings()
        for key, value in (("provider", provider), ("model", model), ("vision_model", vision_model)):
            if value:
                if key != "provider" and "cloud" in value:
                    raise CommandError("cloud-hosted models are not allowed", "cloud_model")
                current[key] = value
        self.rt.save_setting("ai", current)
        return current

    async def _pick(self, wanted: str) -> str | None:
        available = await ollama.models()
        for name in (wanted, f"{wanted}:latest", "gemma3:4b", "llama3.2:1b", "qwen2.5:0.5b"):
            if name in available:
                return name
        return None

    async def reply(self, prompt: str, history: list[dict], on_text=None) -> dict:
        cfg = self.settings()
        started, calls, tokens, error, text, used = time.perf_counter(), [], None, None, "", "rules"
        intent, confidence, streamed = None, None, False
        plan = None
        if cfg["provider"] == "local":
            plan, intent, confidence = self.router.plan(prompt)
        if plan is not None:
            used = "command-model"
            calls = [self.tools.call(n, a) for n, a in plan]
            text = " ".join(c["result"] for c in calls)
        elif cfg["provider"] == "local":
            model = await self._pick(cfg["model"])
            try:
                if not model:
                    raise ollama.LocalModelError("no local model found; is Ollama running?")
                context = recent_context(self.rt) if self.rt.setting("preferences", {"memory": True})["memory"] else []
                system = CHAT_SYSTEM + (" What the user said they are working on today: " + "; ".join(context) if context else "")
                text, tokens = await ollama.chat(model, [{"role": "system", "content": system}, *history[-8:],
                                                         {"role": "user", "content": prompt}], on_text)
                used, streamed = model, bool(on_text)
            except ollama.LocalModelError as exc:
                error = str(exc)
                self.rt.engine.log("ai", error, "error")
        if not text:                       # mock provider, or the local model failed
            fallback, fixed = mock_plan(prompt, self.rt.engine.objects)
            calls = [self.tools.call(n, a) for n, a in fallback]
            text = fixed or " ".join(c["result"] for c in calls)
        return {"text": text, "tools": calls, "provider": cfg["provider"], "model": used, "intent": intent,
                "confidence": None if confidence is None else round(confidence, 2), "streamed": streamed,
                "latency_ms": round((time.perf_counter() - started) * 1000, 1), "tokens": tokens, "error": error}

    async def describe_image(self, image: str, prompt: str) -> dict:
        model = await self._pick(self.settings()["vision_model"])
        if not model or not model.startswith(("gemma3:4b", "llava", "llama3.2-vision", "desk-companion")):
            raise CommandError("no local vision model is available (gemma3:4b is needed)", "no_vision_model")
        try:
            text, _ = await ollama.chat(model, [{"role": "user", "content": prompt, "images": [image.split(",", 1)[1]]}])
        except ollama.LocalModelError as exc:
            raise CommandError(str(exc), "local_model") from exc
        self.rt.engine.log("vision", f"A computer camera frame was analysed on this computer by {model}")
        self.rt.flush_events()
        return {"summary": text, "model": model}
