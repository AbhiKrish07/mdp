"""On-device command model: softmax regression over hashed word and character n-grams.

Trained by training/train_router.py. It only chooses among whitelisted intents; anything it is unsure
about is treated as conversation, and motion still passes the engine's validator."""
from __future__ import annotations
import re
import zlib
from pathlib import Path

import numpy as np

DIM = 8192
THRESHOLD = 0.5
MODEL_PATH = Path(__file__).resolve().parents[2] / "data" / "brain" / "router.npz"
OBJECTS = {"laptop": "laptop", "notebook": "notebook", "textbook": "book", "book": "book", "mug": "mug", "cup": "mug",
           "pen": "pen", "cube": "cube", "block": "cube", "ball": "ball", "battery": "battery", "eraser": "eraser",
           "rubber": "eraser"}


def features(text: str) -> np.ndarray:
    words = re.findall(r"[a-z0-9']+", text.lower())
    grams = [f"w:{w}" for w in words] + [f"b:{a} {b}" for a, b in zip(words, words[1:], strict=False)]
    if words:
        grams.append(f"first:{words[0]}")
    for w in words:
        padded = f"^{w}$"
        grams += [f"c:{padded[i:i + 3]}" for i in range(len(padded) - 2)]
    x = np.zeros(DIM, dtype=np.float32)
    for g in grams:
        x[zlib.crc32(g.encode()) % DIM] += 1
    norm = np.linalg.norm(x)
    return x / norm if norm else x


class Router:
    def __init__(self, path: Path = MODEL_PATH):
        self.ready = path.exists()
        if self.ready:
            data = np.load(path, allow_pickle=False)
            self.w, self.b, self.labels = data["w"], data["b"], [str(v) for v in data["labels"]]

    def predict(self, text: str) -> tuple[str, float]:
        if not self.ready:
            return "chat", 0.0
        z = features(text) @ self.w + self.b
        p = np.exp(z - z.max())
        p /= p.sum()
        i = int(p.argmax())
        return self.labels[i], float(p[i])

    def plan(self, text: str) -> tuple[list[tuple[str, dict]] | None, str, float]:
        """(tool calls or None for conversation, intent, confidence)."""
        intent, confidence = self.predict(text)
        if confidence < THRESHOLD or intent == "chat" or re.search(r"\b(don't|do not|never|stop asking)\b", text.lower()):
            return None, intent, confidence
        return to_calls(intent, text), intent, confidence


def to_calls(intent: str, text: str) -> list[tuple[str, dict]] | None:
    low = text.lower()
    target = next((v for k, v in OBJECTS.items() if re.search(rf"\b{k}\b", low)), None)
    if intent.startswith(("wave_", "point_")) or intent in ("nudge", "reach", "neutral"):
        return [("run_gesture", {"name": "point" if intent == "point_both" else intent})]
    if intent.startswith(("open_", "close_")):
        action, side = intent.split("_")
        # The spoken verb wins over the model: open and close must never be swapped.
        if re.search(r"\b(close|shut|pinch)\b", low):
            action = "close"
        elif re.search(r"\b(open|release|let go)\b", low):
            action = "open"
        return [(f"{action}_gripper", {"side": side})]
    if intent in ("describe_scene", "read_document", "explain_diagram"):
        return [("analyze_virtual_scene", {"mode": intent})]
    if intent == "identify":
        return [("analyze_virtual_scene", {"mode": "identify", **({"object_id": target} if target else {})})]
    if intent == "grab_object":
        return [("pick_up_object", {"object_id": target})] if target else None
    if intent == "put_down":
        return [("put_down_object", {})]
    if intent == "locate_object":
        return [("locate_object", {"object_id": target})] if target else None
    simple = {"sensor_status": "get_sensor_status", "robot_status": "get_robot_status", "desk_time": "get_desk_time",
              "recall_context": "recall_context", "day_recap": "recap_day"}
    if intent in simple:
        return [(simple[intent], {})]
    if intent == "focus":
        m = re.search(r"(\d+)", low)
        return [("start_focus_session", {"minutes": max(1, min(180, int(m.group(1)))) if m else 25})]
    patterns = {"remember_context": r"(?:working on|busy with|focusing on|remember that)\s+(.+)",
                "create_task": r"(?:task(?: to)?:?|remind me to|to-?do(?: list)?:?)\s+(.+)",
                "save_note": r"(?:note(?: that| down)?:?|write down|jot down)\s+(.+)"}
    m = re.search(patterns[intent], text, re.I | re.S) if intent in patterns else None
    if not m:
        return None
    body = m.group(1).strip().rstrip(".")
    if intent == "remember_context":
        return [("remember_context", {"text": body[:500]})]
    if intent == "create_task":
        return [("create_task", {"title": body[:200]})]
    return [("save_note", {"title": body[:60], "content": body[:8000]})]
