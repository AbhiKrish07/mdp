"""Newline-delimited JSON protocol for a physical ESP32-S3 body. UNTESTED ON HARDWARE.

Frame: {"v":1,"seq":n,"type":...,"body":{...},"crc":crc32} with crc over the frame without "crc",
serialised with sorted keys and no spaces. The firmware independently re-validates every command."""
from __future__ import annotations
import json
import zlib

from ..robot import calibration, model
from .base import INTENTS


def encode(seq: int, type_: str, body: dict) -> bytes:
    frame = {"v": 1, "seq": seq, "type": type_, "body": body}
    frame["crc"] = zlib.crc32(_canonical(frame))
    return _canonical(frame) + b"\n"


def _canonical(frame: dict) -> bytes:
    return json.dumps(frame, sort_keys=True, separators=(",", ":")).encode()


def decode(line: bytes) -> dict:
    frame = json.loads(line)
    if not isinstance(frame, dict) or frame.pop("crc", None) != zlib.crc32(_canonical(frame)) or frame.get("v") != 1:
        raise ValueError("corrupt frame")
    return frame


class SerialAdapter:
    """`port` is anything with write(bytes), e.g. serial.Serial('/dev/ttyACM0', 115200, timeout=0.1)."""
    name = "serial"

    def __init__(self, port, calib: dict | None = None):
        self.port, self.seq, self.calibration = port, 0, calib or calibration.load()

    def _send(self, type_: str, body: dict) -> int:
        self.seq += 1
        self.port.write(encode(self.seq, type_, body))
        return self.seq

    def servo_angle(self, joint: str, angle: float) -> float:
        c = self.calibration[joint]
        return max(c["min"], min(c["max"], angle)) + c["offset_deg"]

    def send_intent(self, command_id, intent, issued_at=None, ttl_ms=1000):
        if intent not in INTENTS:
            raise ValueError(f"unknown intent '{intent}'")
        gesture, grips = INTENTS[intent]
        if intent == "STOP":
            self.stop()
        else:
            frames = model.GESTURES[gesture] if gesture else [
                ({j: model.JAW_OPEN_DEG if s == "open" else 0.0 for j, s in grips.items()}, 0.0)]
            keys = [{"hold_ms": int(hold * 1000), "servos": {j: round(self.servo_angle(j, a), 2) for j, a in t.items()}}
                    for t, hold in frames]
            self._send("motion", {"id": command_id, "intent": intent, "ttl_ms": ttl_ms, "keyframes": keys})
        return {"id": command_id, "intent": intent, "accepted": True}

    def heartbeat(self):
        self._send("heartbeat", {})

    def stop(self):
        self._send("stop", {})

    def estop(self):
        self._send("estop", {})

    def status(self):
        return {"adapter": self.name, "simulated": False, "sent": self.seq, "intents": list(INTENTS)}
